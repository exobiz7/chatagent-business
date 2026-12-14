// Read-only evidence for one fixed existing Windows product directory.
#ifndef _WIN32_WINNT
#define _WIN32_WINNT 0x0601
#endif
#include "private-storage-security-windows.h"
#include <cwchar>
#include <string>
#include <utility>
#include <vector>

namespace {
using namespace private_storage;
constexpr DWORD unsupported=FILE_ATTRIBUTE_REPARSE_POINT|FILE_ATTRIBUTE_OFFLINE|
    FILE_ATTRIBUTE_DEVICE|0x00040000u|0x00400000u;
bool validComponent(const std::wstring& name) {
    if(name.empty()||name.size()>255||name==L"."||name==L".."||
        name.back()==L'.'||name.back()==L' ') return false;
    for(wchar_t c:name)
        if(c<0x20||c==0x7f||std::wcschr(L"<>:\"/\\|?*",c)) return false;
    return WideCharToMultiByte(CP_UTF8,WC_ERR_INVALID_CHARS,name.data(),
        static_cast<int>(name.size()),nullptr,0,nullptr,nullptr)>0;
}
bool samePath(HANDLE h,const std::wstring& path) {
    FILE_ATTRIBUTE_TAG_INFO tag{};
    FILE_STANDARD_INFO standard{};
    if(GetFileType(h)!=FILE_TYPE_DISK||
        !GetFileInformationByHandleEx(h,FileAttributeTagInfo,&tag,static_cast<DWORD>(sizeof(tag)))||
        !GetFileInformationByHandleEx(h,FileStandardInfo,&standard,static_cast<DWORD>(sizeof(standard)))||
        (tag.FileAttributes&unsupported)||!(tag.FileAttributes&FILE_ATTRIBUTE_DIRECTORY)||
        !standard.Directory||standard.DeletePending) return false;
    std::array<wchar_t,4112> final{};
    const DWORD n=GetFinalPathNameByHandleW(h,final.data(),static_cast<DWORD>(final.size()),
        FILE_NAME_NORMALIZED|VOLUME_NAME_DOS);
    return n>0&&n<final.size()&&std::wstring(final.data(),n)==L"\\\\?\\"+path;
}
bool aclVolume(HANDLE h) {
    DWORD flags=0; std::array<wchar_t,MAX_PATH+1> fs{};
    return GetVolumeInformationByHandleW(h,nullptr,0,nullptr,nullptr,&flags,fs.data(),
        static_cast<DWORD>(fs.size()))&&(flags&FILE_PERSISTENT_ACLS)&&std::wcscmp(fs.data(),L"NTFS")==0;
}
}

private_storage::Evidence inspectPrivateStorage(const wchar_t* folder) {
    Evidence result;
    UserContext user;
    if(!ordinaryUser(user)) return result;
    result.user=true;
    if(!folder) return result;
    const std::wstring base(folder);
    if(base.size()<4||base.size()>4000||base[1]!=L':'||base[2]!=L'\\'||
        !((base[0]>=L'A'&&base[0]<=L'Z')||(base[0]>=L'a'&&base[0]<=L'z'))) return result;
    const std::wstring target=base+L"\\chatagent-business";
    std::wstring current=base.substr(0,3);
    if(GetDriveTypeW(current.c_str())!=DRIVE_FIXED) return result;
    std::vector<Handle> held;
    std::vector<std::wstring> paths;
    auto open=[&](const std::wstring& path,bool security) {
        Handle h(CreateFileW((L"\\\\?\\"+path).c_str(),FILE_READ_ATTRIBUTES|(security?READ_CONTROL:0u),
            FILE_SHARE_READ|FILE_SHARE_WRITE,nullptr,OPEN_EXISTING,
            FILE_FLAG_BACKUP_SEMANTICS|FILE_FLAG_OPEN_REPARSE_POINT|FILE_FLAG_OPEN_NO_RECALL,nullptr));
        if(h.value==INVALID_HANDLE_VALUE||!samePath(h.value,path)) return false;
        paths.push_back(path); held.push_back(std::move(h)); return true;
    };
    if(!open(current,false)) return result;
    std::size_t at=3;
    while(at<target.size()) {
        const auto end=target.find(L'\\',at);
        const auto part=target.substr(at,end==std::wstring::npos?end:end-at);
        if(!validComponent(part)||paths.size()>=64) return result;
        current+=(current.back()==L'\\'?L"":L"\\")+part;
        if(!open(current,current==base||current==target)) return result;
        if(end==std::wstring::npos) break;
        at=end+1;
    }
    if(current!=target||held.size()<3||paths[paths.size()-2]!=base||
        !aclVolume(held[held.size()-2].value)||!aclVolume(held.back().value)) return result;
    result.path=true;
    const auto a=inspectSecurity(held[held.size()-2].value,user.sid);
    const auto b=inspectSecurity(held.back().value,user.sid);
    if(!a.owner||!b.owner) return result;
    result.owner=true;
    if(!a.dacl||!b.dacl) return result;
    // Held ancestors and repeated checks narrow races but do not establish
    // atomic namespace or ACL stability, or trust in the native executable.
    for(std::size_t i=0;i<paths.size();++i)
        if(!samePath(held[i].value,paths[i])) return Evidence{true,false,false,false};
    const auto againA=inspectSecurity(held[held.size()-2].value,user.sid);
    const auto againB=inspectSecurity(held.back().value,user.sid);
    result.owner=againA.owner&&againB.owner;
    result.dacl=result.owner&&againA.dacl&&againB.dacl;
    return result;
}
