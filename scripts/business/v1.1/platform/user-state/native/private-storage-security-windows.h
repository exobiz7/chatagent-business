#pragma once
#include <windows.h>
#include <aclapi.h>
#include <array>
#include <cstddef>
#include "private-storage-policy.h"

namespace private_storage {
struct Handle {
    HANDLE value;
    explicit Handle(HANDLE h) : value(h) {}
    ~Handle() { if (value != INVALID_HANDLE_VALUE && value != nullptr) CloseHandle(value); }
    Handle(const Handle&) = delete;
    Handle& operator=(const Handle&) = delete;
    Handle(Handle&& h) noexcept : value(h.value) { h.value = INVALID_HANDLE_VALUE; }
};
struct Descriptor {
    PSECURITY_DESCRIPTOR value = nullptr;
    ~Descriptor() { if (value) LocalFree(value); }
};
struct UserContext {
    alignas(TOKEN_USER) std::array<unsigned char, sizeof(TOKEN_USER)+SECURITY_MAX_SID_SIZE> bytes{};
    PSID sid = nullptr;
};
inline bool ordinaryUser(UserContext& user) {
    HANDLE raw = nullptr;
    if (OpenThreadToken(GetCurrentThread(), TOKEN_QUERY, TRUE, &raw)) {
        CloseHandle(raw); return false;
    }
    if (GetLastError() != ERROR_NO_TOKEN ||
        !OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &raw)) return false;
    Handle token(raw);
    DWORD size = 0;
    TOKEN_ELEVATION elevation{};
    if (!GetTokenInformation(token.value, TokenElevation, &elevation,
        static_cast<DWORD>(sizeof(elevation)), &size) || elevation.TokenIsElevated) return false;
    alignas(TOKEN_PRIVILEGES) std::array<unsigned char,16384> privileges{};
    if (!GetTokenInformation(token.value, TokenPrivileges, privileges.data(),
        static_cast<DWORD>(privileges.size()), &size) ||
        size < offsetof(TOKEN_PRIVILEGES,Privileges) || size > privileges.size()) return false;
    const auto* p = reinterpret_cast<const TOKEN_PRIVILEGES*>(privileges.data());
    if (p->PrivilegeCount > (size - offsetof(TOKEN_PRIVILEGES,Privileges))/sizeof(LUID_AND_ATTRIBUTES)) return false;
    const wchar_t* names[] = {SE_BACKUP_NAME, SE_RESTORE_NAME, SE_TAKE_OWNERSHIP_NAME, SE_SECURITY_NAME};
    for (const auto name : names) {
        LUID id{};
        if (!LookupPrivilegeValueW(nullptr,name,&id)) return false;
        for (DWORD i=0; i<p->PrivilegeCount; ++i) {
            const auto& v=p->Privileges[i];
            if ((v.Attributes & SE_PRIVILEGE_ENABLED) && v.Luid.LowPart==id.LowPart &&
                v.Luid.HighPart==id.HighPart) return false;
        }
    }
    if (!GetTokenInformation(token.value,TokenUser,user.bytes.data(),
        static_cast<DWORD>(user.bytes.size()),&size) || size<sizeof(TOKEN_USER) ||
        size>user.bytes.size()) return false;
    user.sid=reinterpret_cast<TOKEN_USER*>(user.bytes.data())->User.Sid;
    return user.sid && IsValidSid(user.sid) && !IsWellKnownSid(user.sid,WinLocalSystemSid) &&
        !IsWellKnownSid(user.sid,WinLocalServiceSid) && !IsWellKnownSid(user.sid,WinNetworkServiceSid);
}
// Conservative allowlist: no general effective-access inference.
inline bool restrictedDacl(PACL acl,PSID user) {
    ACL_SIZE_INFORMATION info{};
    if (!acl || !IsValidAcl(acl) ||
        !GetAclInformation(acl,&info,static_cast<DWORD>(sizeof(info)),AclSizeInformation) ||
        !info.AceCount || info.AceCount>256) return false;
    constexpr BYTE flags=OBJECT_INHERIT_ACE|CONTAINER_INHERIT_ACE|
        NO_PROPAGATE_INHERIT_ACE|INHERIT_ONLY_ACE|INHERITED_ACE;
    bool userRead=false;
    for(DWORD i=0;i<info.AceCount;++i) {
        void* raw=nullptr;
        if(!GetAce(acl,i,&raw)||!raw) return false;
        const auto* h=static_cast<const ACE_HEADER*>(raw);
        if(h->AceType!=ACCESS_ALLOWED_ACE_TYPE ||
            h->AceSize<offsetof(ACCESS_ALLOWED_ACE,SidStart)+8) return false;
        auto* a=static_cast<ACCESS_ALLOWED_ACE*>(raw);
        PSID sid=&a->SidStart;
        const auto available=static_cast<std::size_t>(h->AceSize)-offsetof(ACCESS_ALLOWED_ACE,SidStart);
        if(8u+4u*static_cast<const SID*>(sid)->SubAuthorityCount>available ||
            !IsValidSid(sid)||GetLengthSid(sid)>available) return false;
        const bool own=EqualSid(user,sid)!=FALSE;
        if(!permittedAce(true,(h->AceFlags&~flags)==0,own,
            IsWellKnownSid(sid,WinLocalSystemSid)!=FALSE)) return false;
        if(own && !(h->AceFlags&INHERIT_ONLY_ACE) &&
            (a->Mask&(READ_CONTROL|FILE_READ_ATTRIBUTES))==(READ_CONTROL|FILE_READ_ATTRIBUTES))
            userRead=true;
    }
    return userRead;
}
struct Security { bool owner=false,dacl=false; };
inline Security inspectSecurity(HANDLE handle,PSID user) {
    Descriptor sd;
    PSID owner=nullptr;
    PACL acl=nullptr;
    if(GetSecurityInfo(handle,SE_FILE_OBJECT,OWNER_SECURITY_INFORMATION|DACL_SECURITY_INFORMATION,
        &owner,nullptr,&acl,nullptr,&sd.value)!=ERROR_SUCCESS ||
        !sd.value||!IsValidSecurityDescriptor(sd.value)||!owner||!IsValidSid(owner)) return {};
    Security result{EqualSid(owner,user)!=FALSE,false};
    BOOL present=FALSE,defaulted=FALSE; PACL checked=nullptr;
    if(result.owner && GetSecurityDescriptorDacl(sd.value,&present,&checked,&defaulted) &&
        present && checked && checked==acl) result.dacl=restrictedDacl(acl,user);
    return result;
}
}
