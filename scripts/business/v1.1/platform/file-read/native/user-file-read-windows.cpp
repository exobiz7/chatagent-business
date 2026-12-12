// Bounded, read-only Windows helper. Uses the current process token and normal
// OS file access checks; never changes ACLs or token privileges. Directory
// BACKUP_SEMANTICS is required to obtain a handle, not to enable a privilege.
// Held handles and post-read checks are not a whole-path atomicity guarantee.
// The parent must discard all stdout unless this process exits successfully.
#ifndef _WIN32_WINNT
#define _WIN32_WINNT 0x0602
#endif
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif

#include <windows.h>
#include <io.h>
#include <fcntl.h>
#include <algorithm>
#include <array>
#include <climits>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <cwchar>
#include <string>
#include <utility>
#include <vector>

namespace {
constexpr std::uint64_t kMaxSafeInteger = 9007199254740991ULL;
constexpr std::uint64_t kMaxReadBytes = 65536;
constexpr std::uint64_t kMaxHashBytes = 64ULL * 1024ULL * 1024ULL;
constexpr std::size_t kMaxEntries = 4096;
constexpr std::size_t kMaxPathCharacters = 4096;
// Documented WinNT attribute values; older SDKs may omit the recall names.
constexpr DWORD kRecallOnOpen = 0x00040000;
constexpr DWORD kRecallOnDataAccess = 0x00400000;
constexpr DWORD kUnsupportedAttributes = FILE_ATTRIBUTE_REPARSE_POINT |
    FILE_ATTRIBUTE_OFFLINE | FILE_ATTRIBUTE_DEVICE | kRecallOnOpen |
    kRecallOnDataAccess;

struct Failure { const char* code; };
[[noreturn]] void fail(const char* code) { throw Failure{code}; }

[[noreturn]] void openFailure() {
    const DWORD error = GetLastError();
    if (error == ERROR_FILE_NOT_FOUND || error == ERROR_PATH_NOT_FOUND)
        fail("BUSINESS_PATH_NOT_FOUND");
    if (error == ERROR_ACCESS_DENIED || error == ERROR_SHARING_VIOLATION)
        fail("BUSINESS_FILE_ACCESS_DENIED");
    if (error == ERROR_DIRECTORY) fail("BUSINESS_NOT_DIRECTORY");
    fail("BUSINESS_FILE_READ_FAILED");
}

class Handle {
public:
    explicit Handle(HANDLE value = INVALID_HANDLE_VALUE) noexcept : value_(value) {}
    ~Handle() { if (value_ != INVALID_HANDLE_VALUE) CloseHandle(value_); }
    Handle(const Handle&) = delete;
    Handle& operator=(const Handle&) = delete;
    Handle(Handle&& other) noexcept : value_(other.value_) { other.value_ = INVALID_HANDLE_VALUE; }
    Handle& operator=(Handle&& other) noexcept {
        if (this != &other) {
            if (value_ != INVALID_HANDLE_VALUE) CloseHandle(value_);
            value_ = other.value_;
            other.value_ = INVALID_HANDLE_VALUE;
        }
        return *this;
    }
    HANDLE get() const noexcept { return value_; }
private:
    HANDLE value_;
};

struct Snapshot {
    FILE_ID_INFO id{};
    FILE_STANDARD_INFO standard{};
    FILE_BASIC_INFO basic{};
};

struct HeldPath {
    Handle handle;
    Snapshot before;
    std::wstring path;
};

bool equalPath(const std::wstring& left, const std::wstring& right) {
    if (left.size() > static_cast<std::size_t>(INT_MAX) || right.size() > static_cast<std::size_t>(INT_MAX))
        return false;
    return CompareStringOrdinal(left.c_str(), static_cast<int>(left.size()),
        right.c_str(), static_cast<int>(right.size()), TRUE) == CSTR_EQUAL;
}

std::wstring upperAscii(std::wstring value) {
    for (wchar_t& character : value)
        if (character >= L'a' && character <= L'z') character = static_cast<wchar_t>(character - L'a' + L'A');
    return value;
}

void validateComponent(const std::wstring& value, bool relative) {
    if (value.empty() || value.size() > 255 || value == L"." || value == L".." ||
        value.back() == L'.' || value.back() == L' ')
        fail("BUSINESS_FILE_READ_INPUT_INVALID");
    for (wchar_t character : value)
        if (character < 0x20 || character == 0x7f || std::wcschr(L"<>:\"/\\|?*", character) != nullptr)
            fail("BUSINESS_FILE_READ_INPUT_INVALID");
    const std::wstring upper = upperAscii(value);
    if (relative && upper == L".GIT") fail("BUSINESS_GIT_PATH_DENIED");
    const std::wstring stem = upper.substr(0, upper.find(L'.'));
    if (stem == L"CON" || stem == L"PRN" || stem == L"AUX" || stem == L"NUL" ||
        stem == L"CONIN$" || stem == L"CONOUT$" || stem == L"CLOCK$")
        fail("BUSINESS_FILE_READ_INPUT_INVALID");
    if (stem.size() == 4 && (stem.compare(0, 3, L"COM") == 0 || stem.compare(0, 3, L"LPT") == 0)) {
        const wchar_t last = stem[3];
        if ((last >= L'1' && last <= L'9') || last == L'\u00b9' || last == L'\u00b2' || last == L'\u00b3')
            fail("BUSINESS_FILE_READ_INPUT_INVALID");
    }
    // Reject invalid UTF-16, including unpaired surrogates, before opening it.
    if (WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, value.data(),
        static_cast<int>(value.size()), nullptr, 0, nullptr, nullptr) == 0)
        fail("BUSINESS_FILE_READ_INPUT_INVALID");
}

std::vector<std::wstring> splitPath(const std::wstring& value, wchar_t separator, bool relative) {
    std::vector<std::wstring> parts;
    if (value.empty()) return parts;
    std::size_t at = 0;
    for (;;) {
        const std::size_t next = value.find(separator, at);
        const std::wstring part = value.substr(at, next == std::wstring::npos ? next : next - at);
        validateComponent(part, relative);
        parts.push_back(part);
        if (next == std::wstring::npos) return parts;
        at = next + 1;
    }
}

std::uint64_t decimal(const wchar_t* value) {
    if (value == nullptr || *value == L'\0') fail("BUSINESS_FILE_READ_INPUT_INVALID");
    std::uint64_t result = 0;
    for (const wchar_t* at = value; *at != L'\0'; ++at) {
        if (*at < L'0' || *at > L'9') fail("BUSINESS_FILE_READ_INPUT_INVALID");
        const std::uint64_t digit = static_cast<std::uint64_t>(*at - L'0');
        if (result > (kMaxSafeInteger - digit) / 10) fail("BUSINESS_FILE_READ_INPUT_INVALID");
        result = result * 10 + digit;
    }
    return result;
}

std::wstring finalPath(HANDLE handle) {
    const DWORD needed = GetFinalPathNameByHandleW(handle, nullptr, 0, FILE_NAME_NORMALIZED | VOLUME_NAME_DOS);
    if (needed == 0 || needed > static_cast<DWORD>(kMaxPathCharacters + 8))
        fail("BUSINESS_FILE_READ_UNSUPPORTED");
    std::vector<wchar_t> buffer(static_cast<std::size_t>(needed) + 1);
    const DWORD length = GetFinalPathNameByHandleW(handle, buffer.data(), static_cast<DWORD>(buffer.size()),
        FILE_NAME_NORMALIZED | VOLUME_NAME_DOS);
    if (length == 0 || static_cast<std::size_t>(length) >= buffer.size())
        fail("BUSINESS_FILE_READ_UNSUPPORTED");
    const std::wstring result(buffer.data(), static_cast<std::size_t>(length));
    if (result.size() < 7 || result.compare(0, 4, L"\\\\?\\") != 0 || result[5] != L':' || result[6] != L'\\')
        fail("BUSINESS_FILE_READ_UNSUPPORTED");
    return result.substr(4);
}

Snapshot snapshot(HANDLE handle) {
    if (GetFileType(handle) != FILE_TYPE_DISK) fail("BUSINESS_FILE_READ_UNSUPPORTED");
    FILE_ATTRIBUTE_TAG_INFO tag{};
    Snapshot result;
    if (!GetFileInformationByHandleEx(handle, FileAttributeTagInfo, &tag, static_cast<DWORD>(sizeof(tag))) ||
        !GetFileInformationByHandleEx(handle, FileIdInfo, &result.id, static_cast<DWORD>(sizeof(result.id))) ||
        !GetFileInformationByHandleEx(handle, FileStandardInfo, &result.standard, static_cast<DWORD>(sizeof(result.standard))) ||
        !GetFileInformationByHandleEx(handle, FileBasicInfo, &result.basic, static_cast<DWORD>(sizeof(result.basic))))
        fail("BUSINESS_FILE_READ_UNSUPPORTED");
    if ((tag.FileAttributes & kUnsupportedAttributes) != 0 ||
        (result.basic.FileAttributes & kUnsupportedAttributes) != 0 || result.standard.DeletePending)
        fail("BUSINESS_FILE_READ_UNSUPPORTED");
    const bool directory = result.standard.Directory != FALSE;
    if (directory != ((tag.FileAttributes & FILE_ATTRIBUTE_DIRECTORY) != 0) ||
        directory != ((result.basic.FileAttributes & FILE_ATTRIBUTE_DIRECTORY) != 0) ||
        result.standard.EndOfFile.QuadPart < 0 ||
        static_cast<std::uint64_t>(result.standard.EndOfFile.QuadPart) > kMaxSafeInteger ||
        result.basic.LastWriteTime.QuadPart < 0)
        fail("BUSINESS_FILE_READ_UNSUPPORTED");
    if (!directory && result.standard.NumberOfLinks != 1) fail("BUSINESS_FILE_READ_UNSUPPORTED");
    return result;
}

bool sameIdentity(const Snapshot& left, const Snapshot& right) {
    return left.id.VolumeSerialNumber == right.id.VolumeSerialNumber &&
        std::memcmp(left.id.FileId.Identifier, right.id.FileId.Identifier, sizeof(left.id.FileId.Identifier)) == 0 &&
        left.standard.Directory == right.standard.Directory;
}

bool stable(const Snapshot& left, const Snapshot& right) {
    return sameIdentity(left, right) && left.standard.EndOfFile.QuadPart == right.standard.EndOfFile.QuadPart &&
        left.standard.NumberOfLinks == right.standard.NumberOfLinks &&
        left.basic.LastWriteTime.QuadPart == right.basic.LastWriteTime.QuadPart &&
        left.basic.ChangeTime.QuadPart == right.basic.ChangeTime.QuadPart &&
        left.basic.CreationTime.QuadPart == right.basic.CreationTime.QuadPart &&
        left.basic.FileAttributes == right.basic.FileAttributes;
}

Handle openHandle(const std::wstring& path, DWORD access, DWORD share) {
    const std::wstring extended = L"\\\\?\\" + path;
    HANDLE raw = CreateFileW(extended.c_str(), access | SYNCHRONIZE, share, nullptr, OPEN_EXISTING,
        FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_NO_RECALL, nullptr);
    if (raw == INVALID_HANDLE_VALUE) openFailure();
    return Handle(raw);
}

HeldPath openDirectory(const std::wstring& path, bool enumerate) {
    Handle handle = openHandle(path, FILE_READ_ATTRIBUTES | (enumerate ? FILE_LIST_DIRECTORY : 0),
        FILE_SHARE_READ | FILE_SHARE_WRITE);
    const Snapshot before = snapshot(handle.get());
    if (!before.standard.Directory) fail("BUSINESS_NOT_DIRECTORY");
    if (!equalPath(finalPath(handle.get()), path)) fail("BUSINESS_FILE_READ_UNSUPPORTED");
    return {std::move(handle), before, path};
}

HeldPath openTarget(const std::wstring& path, bool requireFile, bool readData) {
    Handle handle = openHandle(path, FILE_READ_ATTRIBUTES | (readData ? FILE_READ_DATA : 0),
        requireFile ? FILE_SHARE_READ : FILE_SHARE_READ | FILE_SHARE_WRITE);
    Snapshot before = snapshot(handle.get());
    if (requireFile && before.standard.Directory) fail("BUSINESS_NOT_REGULAR_FILE");
    if (!requireFile && !before.standard.Directory) {
        // A stat target may be a directory. Reopen ordinary files without write
        // sharing while retaining the first no-delete handle until identity is checked.
        Handle fixed = openHandle(path, FILE_READ_ATTRIBUTES, FILE_SHARE_READ);
        const Snapshot next = snapshot(fixed.get());
        if (!stable(before, next)) fail("BUSINESS_FILE_CHANGED");
        handle = std::move(fixed);
        before = next;
    }
    if (!equalPath(finalPath(handle.get()), path)) fail("BUSINESS_FILE_READ_UNSUPPORTED");
    return {std::move(handle), before, path};
}

std::wstring appendPath(const std::wstring& parent, const std::wstring& part) {
    const std::wstring result = parent + (parent.back() == L'\\' ? L"" : L"\\") + part;
    if (result.size() > kMaxPathCharacters) fail("BUSINESS_FILE_READ_INPUT_INVALID");
    return result;
}

void verifyPaths(const std::vector<HeldPath>& paths, bool checkTargetStability) {
    for (std::size_t index = 0; index < paths.size(); ++index) {
        const HeldPath& held = paths[index];
        const Snapshot after = snapshot(held.handle.get());
        if (!sameIdentity(held.before, after) || !equalPath(finalPath(held.handle.get()), held.path) ||
            (checkTargetStability && index + 1 == paths.size() && !stable(held.before, after)))
            fail("BUSINESS_FILE_CHANGED");
    }
}

std::string utf8(const std::wstring& value) {
    if (value.empty()) return {};
    const int length = WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, value.data(),
        static_cast<int>(value.size()), nullptr, 0, nullptr, nullptr);
    if (length <= 0) fail("BUSINESS_FILE_READ_UNSUPPORTED");
    std::string result(static_cast<std::size_t>(length), '\0');
    if (WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, value.data(), static_cast<int>(value.size()),
        result.data(), length, nullptr, nullptr) != length) fail("BUSINESS_FILE_READ_UNSUPPORTED");
    return result;
}

std::string quoted(const std::wstring& value) {
    const std::string encoded = utf8(value);
    constexpr char hex[] = "0123456789abcdef";
    std::string out = "\"";
    for (const char raw : encoded) {
        const unsigned char byte = static_cast<unsigned char>(raw);
        if (byte == '"' || byte == '\\') { out.push_back('\\'); out.push_back(raw); }
        else if (byte < 0x20 || byte == 0x7f) {
            out += "\\u00"; out.push_back(hex[byte >> 4]); out.push_back(hex[byte & 0x0f]);
        } else out.push_back(raw);
    }
    out.push_back('"');
    return out;
}

void output(const void* data, std::size_t size) {
    if (size != 0 && std::fwrite(data, 1, size, stdout) != size) fail("BUSINESS_FILE_READ_FAILED");
}
void output(const std::string& value) { output(value.data(), value.size()); }

std::string metadata(const char* operation, const Snapshot& value, const std::uint64_t* bytes = nullptr) {
    const long long milliseconds = value.basic.LastWriteTime.QuadPart / 10000LL - 11644473600000LL;
    std::string result = std::string("{\"version\":1,\"operation\":\"") + operation + "\",\"kind\":\"" +
        (value.standard.Directory ? "directory" : "file") + "\",\"size\":" +
        std::to_string(value.standard.EndOfFile.QuadPart) + ",\"modifiedAtMs\":" +
        std::to_string(milliseconds) + ",\"mode\":null";
    if (bytes != nullptr) result += ",\"bytes\":" + std::to_string(*bytes);
    return result + "}\n";
}

std::string listDirectory(HANDLE handle) {
    constexpr std::size_t bufferSize = 65536;
    alignas(FILE_ID_BOTH_DIR_INFO) std::array<unsigned char, bufferSize> buffer{};
    std::vector<std::pair<std::wstring, std::string>> entries;
    for (;;) {
        if (!GetFileInformationByHandleEx(handle, FileIdBothDirectoryInfo, buffer.data(), static_cast<DWORD>(buffer.size()))) {
            if (GetLastError() == ERROR_NO_MORE_FILES) break;
            fail("BUSINESS_FILE_READ_FAILED");
        }
        std::size_t offset = 0;
        for (;;) {
            constexpr std::size_t header = offsetof(FILE_ID_BOTH_DIR_INFO, FileName);
            if (offset > buffer.size() - header) fail("BUSINESS_FILE_READ_FAILED");
            const auto* info = reinterpret_cast<const FILE_ID_BOTH_DIR_INFO*>(buffer.data() + offset);
            const std::size_t nameBytes = static_cast<std::size_t>(info->FileNameLength);
            if (nameBytes == 0 || nameBytes % sizeof(wchar_t) != 0 || nameBytes > 255 * sizeof(wchar_t) ||
                nameBytes > buffer.size() - offset - header) fail("BUSINESS_FILE_READ_UNSUPPORTED");
            const std::wstring name(info->FileName, nameBytes / sizeof(wchar_t));
            if (name != L"." && name != L"..") {
                if (entries.size() >= kMaxEntries) fail("BUSINESS_DIRECTORY_LIMIT");
                if (name.find(L'\0') != std::wstring::npos) fail("BUSINESS_FILE_READ_UNSUPPORTED");
                // Reparse entries are opaque: no per-entry opens, traversal,
                // cloud hydration or claim that every reparse point is a symlink.
                const bool unsupported = (info->FileAttributes & kUnsupportedAttributes) != 0;
                const std::string type = unsupported ? "other" :
                    (info->FileAttributes & FILE_ATTRIBUTE_DIRECTORY) != 0 ? "directory" : "file";
                entries.emplace_back(name, type);
            }
            if (info->NextEntryOffset == 0) break;
            const std::size_t next = static_cast<std::size_t>(info->NextEntryOffset);
            if (next < header + nameBytes || next % alignof(FILE_ID_BOTH_DIR_INFO) != 0 || next > buffer.size() - offset)
                fail("BUSINESS_FILE_READ_FAILED");
            offset += next;
        }
    }
    std::sort(entries.begin(), entries.end(), [](const auto& left, const auto& right) { return left.first < right.first; });
    std::string result = "{\"version\":1,\"operation\":\"list\",\"entries\":[";
    bool first = true;
    for (const auto& entry : entries) {
        if (!first) result.push_back(',');
        first = false;
        result += "{\"name\":" + quoted(entry.first) + ",\"type\":\"" + entry.second + "\"}";
    }
    return result + "]}\n";
}

void streamFile(HANDLE handle, std::uint64_t offset, std::uint64_t bytes) {
    LARGE_INTEGER position{};
    position.QuadPart = static_cast<LONGLONG>(offset);
    if (!SetFilePointerEx(handle, position, nullptr, FILE_BEGIN)) fail("BUSINESS_FILE_READ_FAILED");
    std::array<unsigned char, 65536> buffer{};
    std::uint64_t remaining = bytes;
    while (remaining != 0) {
        const DWORD requested = static_cast<DWORD>(std::min<std::uint64_t>(remaining, buffer.size()));
        DWORD received = 0;
        if (!ReadFile(handle, buffer.data(), requested, &received, nullptr)) fail("BUSINESS_FILE_READ_FAILED");
        if (received == 0 || received > requested) fail("BUSINESS_FILE_CHANGED");
        output(buffer.data(), static_cast<std::size_t>(received));
        remaining -= received;
    }
}

int run(int argc, wchar_t** argv) {
    if (argc != 6) fail("BUSINESS_FILE_READ_INPUT_INVALID");
    const std::wstring operation(argv[1]);
    const bool listing = operation == L"list", stating = operation == L"stat";
    const bool reading = operation == L"read", hashing = operation == L"hash";
    if (!listing && !stating && !reading && !hashing) fail("BUSINESS_FILE_READ_INPUT_INVALID");
    std::wstring root(argv[2]);
    const std::wstring relative(argv[3]);
    if (root.size() < 4 || root.size() > kMaxPathCharacters || relative.size() > kMaxPathCharacters ||
        !((root[0] >= L'A' && root[0] <= L'Z') || (root[0] >= L'a' && root[0] <= L'z')) ||
        root[1] != L':' || (root[2] != L'\\' && root[2] != L'/') || relative.find(L'\\') != std::wstring::npos)
        fail("BUSINESS_FILE_READ_INPUT_INVALID");
    std::replace(root.begin(), root.end(), L'/', L'\\');
    const auto rootParts = splitPath(root.substr(3), L'\\', false);
    const auto relativeParts = splitPath(relative, L'/', true);
    if (!listing && relativeParts.empty()) fail("BUSINESS_FILE_READ_INPUT_INVALID");
    const std::uint64_t offset = decimal(argv[4]), limit = decimal(argv[5]);
    if ((reading && (limit == 0 || limit > kMaxReadBytes)) || (!reading && (offset != 0 || limit != 0)))
        fail("BUSINESS_FILE_READ_INPUT_INVALID");

    std::wstring current = root.substr(0, 3);
    if (GetDriveTypeW(current.c_str()) != DRIVE_FIXED) fail("BUSINESS_FILE_READ_UNSUPPORTED");
    std::vector<HeldPath> paths;
    paths.reserve(rootParts.size() + relativeParts.size() + 1);
    paths.push_back(openDirectory(current, false));
    wchar_t filesystem[32]{};
    if (!GetVolumeInformationByHandleW(paths.front().handle.get(), nullptr, 0, nullptr, nullptr, nullptr,
        filesystem, static_cast<DWORD>(sizeof(filesystem) / sizeof(filesystem[0]))) ||
        std::wcscmp(filesystem, L"NTFS") != 0) fail("BUSINESS_FILE_READ_UNSUPPORTED");
    const ULONGLONG volume = paths.front().before.id.VolumeSerialNumber;
    for (std::size_t index = 0; index < rootParts.size(); ++index) {
        current = appendPath(current, rootParts[index]);
        const bool finalRoot = index + 1 == rootParts.size();
        paths.push_back(openDirectory(current, listing && finalRoot && relativeParts.empty()));
        if (paths.back().before.id.VolumeSerialNumber != volume) fail("BUSINESS_FILE_READ_UNSUPPORTED");
    }
    for (std::size_t index = 0; index < relativeParts.size(); ++index) {
        current = appendPath(current, relativeParts[index]);
        const bool final = index + 1 == relativeParts.size();
        if (!final || listing) paths.push_back(openDirectory(current, final && listing));
        else paths.push_back(openTarget(current, reading || hashing, reading || hashing));
        if (paths.back().before.id.VolumeSerialNumber != volume) fail("BUSINESS_FILE_READ_UNSUPPORTED");
    }
    HeldPath& target = paths.back();
    verifyPaths(paths, true);
    if (listing) {
        const std::string result = listDirectory(target.handle.get());
        verifyPaths(paths, true);
        output(result);
    } else if (stating) {
        verifyPaths(paths, true);
        output(metadata("stat", target.before));
    } else {
        if (target.before.standard.Directory) fail("BUSINESS_NOT_REGULAR_FILE");
        const std::uint64_t size = static_cast<std::uint64_t>(target.before.standard.EndOfFile.QuadPart);
        if (hashing && size > kMaxHashBytes) fail("BUSINESS_FILE_SIZE_LIMIT");
        const std::uint64_t bytes = hashing ? size : offset >= size ? 0 : std::min(limit, size - offset);
        output(metadata(hashing ? "hash" : "read", target.before, &bytes));
        streamFile(target.handle.get(), offset, bytes);
        verifyPaths(paths, true);
    }
    if (std::fflush(stdout) != 0) fail("BUSINESS_FILE_READ_FAILED");
    return 0;
}
} // namespace

int wmain(int argc, wchar_t** argv) {
    try {
        if (_setmode(_fileno(stdout), _O_BINARY) == -1) fail("BUSINESS_FILE_READ_FAILED");
        return run(argc, argv);
    } catch (const Failure& error) {
        std::fprintf(stderr, "%s\n", error.code);
    } catch (...) {
        std::fputs("BUSINESS_FILE_READ_FAILED\n", stderr);
    }
    return 1;
}
