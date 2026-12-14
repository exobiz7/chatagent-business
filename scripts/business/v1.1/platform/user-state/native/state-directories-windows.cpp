// Default path discovery plus explicit read-only private storage inspection.
// https://learn.microsoft.com/en-us/windows/win32/api/shlobj_core/nf-shlobj_core-shgetknownfolderpath
#ifndef _WIN32_WINNT
#define _WIN32_WINNT 0x0601
#endif
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif

#include <windows.h>
#include <shlobj.h>
#include <knownfolders.h>
#include <objbase.h>
#include <io.h>
#include <fcntl.h>
#include <cstdio>
#include <cwchar>
#include <string>
#include "private-storage-policy.h"
private_storage::Evidence inspectPrivateStorage(const wchar_t* folder);

namespace {
struct KnownPath {
    PWSTR value = nullptr;
    ~KnownPath() { CoTaskMemFree(value); }
};

std::string jsonString(const std::string& value) {
    constexpr char hex[] = "0123456789abcdef";
    std::string result = "\"";
    for (const char raw : value) {
        const unsigned char byte = static_cast<unsigned char>(raw);
        if (byte == '"' || byte == '\\') { result.push_back('\\'); result.push_back(raw); }
        else if (byte < 0x20 || byte == 0x7f) {
            result += "\\u00"; result.push_back(hex[byte >> 4]); result.push_back(hex[byte & 0x0f]);
        } else result.push_back(raw);
    }
    result.push_back('"');
    return result;
}

bool query(bool inspect) {
    KnownPath path;
    // No CREATE, INIT, DEFAULT_PATH or redirection override flags. A null token
    // selects the current user; DONT_VERIFY avoids checking folder existence.
    if (FAILED(SHGetKnownFolderPath(FOLDERID_LocalAppData, KF_FLAG_DONT_VERIFY, nullptr, &path.value)) ||
        path.value == nullptr) return false;
    const std::size_t length = std::wcslen(path.value);
    if (length == 0 || length > 4096) return false;
    if (inspect) {
        const auto result = private_storage::outcome(inspectPrivateStorage(path.value));
        const std::string output = "{\"schemaVersion\":1,\"scope\":\"WINDOWS_PRIVATE_STORAGE_SNAPSHOT\",\"status\":\"" +
            std::string(result) + "\",\"stateInitialized\":false,\"productStateWrites\":false,\"ready\":false,\"productRuntimeReady\":false}\n";
        return std::fwrite(output.data(), 1, output.size(), stdout) == output.size() && std::fflush(stdout) == 0;
    }
    const int count = WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, path.value,
        static_cast<int>(length), nullptr, 0, nullptr, nullptr);
    if (count <= 0) return false;
    std::string encoded(static_cast<std::size_t>(count), '\0');
    if (WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, path.value, static_cast<int>(length),
        encoded.data(), count, nullptr, nullptr) != count) return false;
    const std::string output = "{\"localAppData\":" + jsonString(encoded) + "}\n";
    return std::fwrite(output.data(), 1, output.size(), stdout) == output.size() && std::fflush(stdout) == 0;
}
} // namespace

int wmain(int argc, wchar_t** argv) {
    try {
        const bool inspect = argc == 2 && std::wcscmp(argv[1], L"--inspect-private-storage") == 0;
        if ((argc == 1 || inspect) && _setmode(_fileno(stdout), _O_BINARY) != -1 && query(inspect)) return 0;
    } catch (...) {}
    std::fputs("BUSINESS_STATE_LOCATION_LOOKUP_FAILED\n", stderr);
    return 1;
}
