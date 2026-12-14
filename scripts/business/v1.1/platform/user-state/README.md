# Independent product settings and synthetic local state

This slice stores only two small, non-sensitive product records. It has no
project-file API, OAuth, credentials, membership, node identity, mapping,
process execution, remote transport or installation surface. Existing macOS
product paths and runtime imports are unchanged. Both `ready` and
`productRuntimeReady` remain **false**, including after successful saves.

## Directory contract

`resolveProductStateLocations()` is a pure function. Windows/macOS receive a
trusted official directory lookup result; Linux receives explicit home/XDG
metadata. It never reads a file or silently discovers a default host directory.
The product namespace and file names cannot be selected by record input.

| OS | Settings file | Synthetic work-state file |
| --- | --- | --- |
| Windows | `<FOLDERID_LocalAppData>/chatagent-business/config/settings.json` | `<FOLDERID_LocalAppData>/chatagent-business/state/task-state.json` |
| macOS | `<user Application Support>/chatagent-business/config/settings.json` | `<user Application Support>/chatagent-business/state/task-state.json` |
| Linux | `<XDG_CONFIG_HOME>/chatagent-business/settings.json` | `<XDG_STATE_HOME>/chatagent-business/task-state.json` |

Linux defaults are `$HOME/.config` and `$HOME/.local/state`. Unset, empty or
relative XDG values use those defaults; valid absolute overrides are preserved.
There is no shell expansion. Missing required metadata is an error, and this
slice rejects unsupported path shapes rather than choosing another location.

The separate path-only probes use Windows
`SHGetKnownFolderPath(FOLDERID_LocalAppData, KF_FLAG_DONT_VERIFY, nullptr, ...)`
and macOS Foundation `NSApplicationSupportDirectory` / `NSUserDomainMask` with
`create:NO`. They do not request another user's directory, create directories,
change settings, or read any returned directory's contents. Windows lookup
retains normal platform redirection and does not substitute a guessed profile
path. Its returned path does not attest existence, permissions or local storage.

The CI/developer runner verifies the real runner user's **directory metadata
only**. It never passes those paths to the store, prints them, or accesses files
under them. All save/read/restart tests instead inject owned temporary bases.
The probes are not installed or connected to product startup by this slice.

## Fixed records and API

`createProductLocalStateStore({locations, support:'SUPPORTED'})` accepts only
trusted layout configuration. It returns `getCapabilities()`, `readSettings()`,
`saveSettings(record)`, `readTaskState()` and `saveTaskState(record)`.

| Record | Exact schema |
| --- | --- |
| Settings | `{schemaVersion:1, kind:'product-settings', logLevel:'ERROR'\|'WARN'\|'INFO'}` |
| Synthetic task | `{schemaVersion:1, kind:'synthetic-task-state', taskId:UUID, status:'PENDING'\|'IN_PROGRESS'\|'COMPLETED', completedSteps:integer}` |

`completedSteps` is between 0 and 1,000,000 inclusive; UUIDs are normalized to
lowercase. Each file is limited to **16 KiB**, checked before JSON parsing.
Unknown fields, free-form payloads, file paths, commands, credentials and
authorization records are not accepted. The configuration record is stored,
not applied to a running logger or service by this module.

Reads return the exact validated record, or `null` when absent. Missing reads
create no directories or default record. Saves validate first and return the
validated record after completion. There is no generic key/value, list, delete,
migration, revision/CAS or cross-record transaction API.

## Save and recovery semantics

The configured platform base directories must already exist and be canonical.
The store creates only its fixed product subdirectories on an explicit save;
it does not create or repair platform base directories. A missing base permits
a missing read but rejects save with `BUSINESS_PRODUCT_STATE_BASE_UNAVAILABLE`.
New POSIX product directories/files use 0700/0600, and existing parent or product
permissions are never changed. Existing unsafe paths/metadata are rejected.
Windows POSIX-like mode fields do not count as owner/DACL validation.

For each record, save validates any existing record, writes a newly created
exclusive temporary file in the same directory, flushes/closes it, and renames
it to the fixed destination. POSIX also requests directory sync. No destination
unlink, in-place truncation or automatic retry is used. A failure after rename
is attempted returns `BUSINESS_PRODUCT_STATE_SAVE_UNCERTAIN` with
`effectOutcome:'UNCERTAIN'` and `retryable:false`; it does not claim that nothing
was saved. Cleanup only concerns the temporary file created by that call.

A later process reads the fixed committed record. Orphan temporary files are
not scanned, promoted or treated as state. The two JSON files are independent
records, not one transaction. One writer is required; overlapping operations on
the same store return `BUSINESS_PRODUCT_STATE_BUSY`. Coordination between store
instances/processes is unsupported.

`IN_PROGRESS` is only the **last saved synthetic observation**. Restoring it does
not establish a live task/process, resume execution or grant authority.
`automaticTaskResume:false` is permanent for this contract.

This is normal process-restart recovery, **not tested power-loss/crash recovery**.
Windows installation owner/DACL trust, full concurrent namespace containment,
network/mounted storage, additional filesystem/architecture combinations and
actual user installations remain unverified and outside this slice. It is not
a secret store or a substitute for the existing native project-file boundary.

## States and failures

| Condition | Contract |
| --- | --- |
| No locations | `UNCONFIGURED`; methods reject `BUSINESS_PRODUCT_STATE_UNCONFIGURED` before I/O |
| Disabled trusted support policy or foreign/unsupported platform | `UNSUPPORTED`; methods reject `BUSINESS_PRODUCT_STATE_UNSUPPORTED` before I/O |
| Valid supported layout | `CONFIGURED`; individual operations still validate filesystem state |
| Malformed layout/configuration | `BUSINESS_PRODUCT_STATE_CONFIG_INVALID`, even when support is disabled |
| Invalid input record | `BUSINESS_PRODUCT_STATE_INPUT_INVALID`; existing bytes preserved |
| Stored UTF-8/JSON/schema damage | `BUSINESS_PRODUCT_STATE_CORRUPT`; read and save refuse automatic repair |
| Unsupported numeric schema version | `BUSINESS_PRODUCT_STATE_VERSION_UNSUPPORTED`; no downgrade/reset |
| Stored file above 16 KiB | `BUSINESS_PRODUCT_STATE_TOO_LARGE`; no replacement |

All states report `ready:false`, `productRuntimeReady:false`, `userFileWrites:false`,
`credentials:false`, `remoteDevices:false`, `multiWriter:false` and
`automaticTaskResume:false`. A configured store reports `productStateWrites:true`
because it really does save these product records; this is not product activation.

## Verification

```sh
node scripts/business/v1.1/platform/user-state/run-state-tests.mjs
```

The explicit runner builds a small path-only probe on macOS/Windows using already
installed compilers, validates the metadata, then executes only
`user-state.test.mjs`. Linux uses the XDG environment contract without a native
build. No dependency installation, compiler installation or product startup occurs.

The 14 tests cover location rules, missing/unavailable states, fixed record
round trips and updates, ordinary invalid/corrupt/version/size handling, isolated
owned stores, product-only creation/permissions, and sequential separate worker
processes for WRITE then READ. Both workers use fixed synthetic data, a fixed
script, `shell:false` and execution/output bounds. These are test processes,
not a product host-execution feature. No race, bypass or vulnerability reproduction
suite is executed.

Local Linux x64 / Node v24.24.0: **14/14 PASS, failures/skips 0**. Hosted results
must be tied to the exact commit of `business-user-state-adapter.yml`; hosted
success is not physical-device installation acceptance. The isolated
`work/business-user-state-*` branch invokes only this scoped workflow.

Official references:

- [Windows SHGetKnownFolderPath](https://learn.microsoft.com/en-us/windows/win32/api/shlobj_core/nf-shlobj_core-shgetknownfolderpath)
- [Windows Known Folder flags](https://learn.microsoft.com/en-us/windows/win32/api/shlobj_core/ne-shlobj_core-known_folder_flag)
- [XDG Base Directory Specification](https://specifications.freedesktop.org/basedir/latest/)
- [Apple FileManager directory lookup](https://developer.apple.com/documentation/foundation/filemanager/url(for:in:appropriatefor:create:))
- [Node 24 filesystem APIs](https://nodejs.org/docs/latest-v24.x/api/fs.html)

## Windows private-storage read-only snapshot

The existing Windows state-directories target accepts an explicit
--inspect-private-storage argument. The default no-argument location lookup
is unchanged. This mode takes no caller-supplied path; it inspects only the
existing LocalAppData base and fixed chatagent-business directory, not state
records or credentials. No directory is created. The probe uses the ordinary
current process user, rejects impersonation/elevation/enabled sensitive
privileges, holds read-only directory handles without delete sharing, rejects
reparse/offline/unsupported path metadata, requires local fixed NTFS with
persistent ACLs, and checks the owner SID and DACL on the held base/root handles.
The DACL policy deliberately accepts only simple allow ACEs for the current
user and LocalSystem, including a user read grant; other principals (including
Administrators), null/empty DACLs and unfamiliar ACEs are unconfirmed. This is
a restrictive diagnostic policy, not a general effective-access calculation.
A missing product directory is unconfirmed, not created or repaired.

Output is a fixed diagnostic code, with stateInitialized, productStateWrites,
ready and productRuntimeReady all false, including a matching snapshot.
No path, SID, ACL or file content is returned by this mode. A zero exit code
means the diagnostic report was emitted, not that initialization is authorized.
Repeated handle checks do not prove atomic path/ACL stability; ancestor ACLs,
child directories, executable provenance and future writes are not attested.
The product setup UNSUPPORTED gate remains unchanged. No automatic invocation,
installation, new config or permission change is introduced.

Official contracts: GetTokenInformation, CreateFileW,
GetFinalPathNameByHandleW, GetVolumeInformationByHandleW, GetSecurityInfo,
GetSecurityDescriptorDacl and GetAce (Microsoft Win32 documentation).
Native Windows compilation and execution are unverified in this DEV slice.

## Linux setup directory diagnostic

The existing Essentials setup command on Linux now checks the local XDG
configuration and persistent-state directory metadata before application or
configuration loading. It reuses resolveProductStateLocations and the
disabled product store capabilities. The account home is obtained from
userInfo for a positive real UID equal to the effective UID. Only home-contained,
non-overlapping XDG product locations are inspected in this narrow product
path; the independent location resolver and store contract are unchanged.
Existing ancestors must be canonical directories owned by root or the current
user without group/other write bits; home and base must be current-user owned.
Existing product roots must be current-user owned with mode 0700. Missing
directories, unsafe metadata and lookup errors are reported without creation,
record reads, raw paths or user identity output.

POSIX_METADATA_MATCHED describes only the observed directory metadata.
Filesystem/mount trust, extended/default ACLs, namespace stability, record
permissions, XDG runtime location, actual native initialization and physical
Linux acceptance are not attested. The setup command always exits 1 with
BUSINESS_LINUX_STATE_INITIALIZATION_UNVERIFIED and both readiness and state
write flags false. No configuration, permissions or existing data are repaired.
The Windows and macOS product branches remain unchanged.
