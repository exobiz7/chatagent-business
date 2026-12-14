#pragma once
#include <string_view>
namespace private_storage {
struct Evidence { bool user=false, path=false, owner=false, dacl=false; };
constexpr std::string_view outcome(Evidence e) {
    if (!e.user) return "USER_CONTEXT_UNCONFIRMED";
    if (!e.path) return "PATH_UNCONFIRMED";
    if (!e.owner) return "OWNER_UNCONFIRMED";
    if (!e.dacl) return "DACL_UNCONFIRMED";
    return "RESTRICTIVE_SNAPSHOT_MATCHED";
}
constexpr bool permittedAce(bool simpleAllow, bool knownFlags, bool user, bool system) {
    return simpleAllow && knownFlags && (user || system);
}
}
