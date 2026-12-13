# Independent user-scope file reads

This slice supplies **list, path info, bounded UTF-8 read and SHA-256** for an
explicitly approved local project. It has no OAuth, credential, remote-device,
write, Git, process-execution or installation API. It is **not connected to the
Essentials product runtime**; that runtime's existing macOS gate and authorization
checks are unchanged. `productRuntimeReady` remains `false`.

An optional **read-only session bridge** now implements the four existing
`runtime.files` methods. Only a synthetic runtime fixture connects that bridge
to the real Essentials dispatcher. Neither `application.mjs` nor
`local-runtime.mjs` imports or activates it.

## Common contract

Create the adapter with a trusted local `registry`, a prebuilt helper's absolute
`binary` path, and its `expectedBinarySha256`. The registry has the existing
`resolve(projectId)` and `organization()` shape. It must provide an already
approved canonical project root. A request cannot provide a root, actor, helper,
OS, endpoint or credential. Every operation resolves the current project and
requires a known profile, `enabled:true` and `rootAvailable:true` before file I/O.
READ_ONLY, SAFE and STANDARD all permit these four reads.

`read-contract.mjs` is the shared source for method/tool mappings, limits and
strict argument parsing/defaults. Both the standalone adapter and the bridge use
it. The existing product catalog/dispatcher stays unchanged; the synthetic
dispatcher tests verify that its read interface still agrees with this contract.

| Method | Inputs after `projectId` | Result |
| --- | --- | --- |
| `listDirectory` | `relativePath:''`, `offset:0`, `limit:100` by default | `projectId, relativePath, total, offset, entries[{name,type}]` |
| `getPathInfo` | nonempty `relativePath` | `projectId, relativePath, kind, bytes, modifiedAt, mode` |
| `readFile` | `relativePath`, byte `offset:0`, `maxBytes:65536` by default | `projectId, relativePath, offset, bytes, size, content, hasMore` |
| `getFileHash` | `relativePath` | `projectId, relativePath, bytes, sha256` |

Paths use `/` on every OS. Absolute paths, dot components, backslashes, control
characters, `.git` in any letter case, Windows reserved/device names, ADS syntax
and trailing dots/spaces are rejected as inputs. This deliberately uses a common
portable subset. File data is never interpreted as a command. Returned metadata
does not contain the absolute root or helper path.

List ordering is deterministic JavaScript string order; pagination is applied
after bounded enumeration. An unknown directory-entry type remains `other`.
Windows reparse entries are listed as opaque `other`; no target is followed.
Windows `mode` is **null**, not a synthetic POSIX mode or DACL attestation.
POSIX mode is the existing octal permission field. Directory size and timestamp
precision remain OS-specific. Read offsets count bytes and UTF-8 decoding retains
the existing replacement-character behavior at partial/invalid character bytes.

## Fixed bounds

- One read: at most **65,536 bytes**; one list page: at most **250 entries**.
- One directory scan: at most **4,096 entries** and **1 MiB of metadata output**.
  Exceeding either bound rejects the operation; `total` is never a partial count.
- One hash: a regular file of at most **64 MiB**, streamed to Node's SHA-256
  implementation without returning or collecting the content as a result.
- One helper invocation: **10 seconds**, bounded stdout/stderr, fixed executable,
  argument array and `shell:false`. The helper does not launch other programs.
- Only regular files with one link and directories are accepted as targets.
  Link traversal, special files, network shares and unsupported filesystems are
  outside this slice. Non-UTF-8 POSIX names are unsupported.

These bounds apply to the new independent adapter. Legacy macOS file methods and
their behavior are unchanged.

## Optional runtime read bridge and safe states

`createReadOnlyRuntimeBridge({support, nodeIdentity, workspaceRegistry,
helperConfig})` accepts trusted local configuration only. `helperConfig` is the
fixed binary path and SHA-256 pin; node identity and the local registry are not
MCP arguments. `forSession(controlSession, {authenticatedMemberKey})` returns only
`files.listDirectory`, `getPathInfo`, `readFile` and `getFileHash`. It has no
product startup/close, mapping mutation, process, credential or transport API.

| State | Meaning | Read calls |
| --- | --- | --- |
| `UNCONFIGURED` | Optional helper configuration is completely absent | `BUSINESS_FILE_READ_UNCONFIGURED`; no authority or file I/O |
| `UNSUPPORTED` | The trusted support policy disables this bridge, the runtime OS/architecture is unsupported, or the configured node platform differs from the local platform | `BUSINESS_FILE_READ_UNSUPPORTED`; no authority or file I/O |
| `CONFIGURED` | Configuration shape and local platform identity were accepted | Validate fresh session/project/node/mapping authority, then run the independent adapter |
| Invalid configuration | Partial/malformed helper or node/registry configuration | `BUSINESS_FILE_READ_BRIDGE_CONFIG_INVALID` at construction; not silently treated as unconfigured |

Every state has **`ready:false` and `productRuntimeReady:false`**. A configured
bridge's `files.read:true` describes its contract availability, not successful
helper verification, installation acceptance or a running product capability.
Configuration alone does not read or launch the helper. A per-request native
unsupported-filesystem/helper error is reported without fallback and without
changing all projects into a permanent unsupported state.

For each configured call the bridge checks the bound actor and the optional
node selector (omission means the fixed local node), parses only the file
arguments, obtains fresh project authorization, checks the exact owned approved
`PERSONAL_NODE`, and reads the current local mapping. It requires the existing
`CONTROL_PLANE` authorization contract and never accepts a cached lease. The
verified local root/profile/organization form an immutable call-local registry;
no request can supply or replace them. Only the verified internal actor/node
envelope is removed before the independent adapter is called.

Existing POSIX mappings that omit `platform` remain valid on macOS/Linux and
are normalized to the local platform. Windows mappings must explicitly identify
`windows`; an explicit foreign platform is refused on every OS.

The test fixture supplies these authority callbacks and their `CONTROL_PLANE`
labels **as synthetic contract data**. They do not constitute actual control
plane connectivity, membership verification, login or device pairing. There is
no remote route selection or alternative read backend.

## Documented OS interfaces

| OS | Implementation and limit |
| --- | --- |
| Windows | `CreateFileW(OPEN_EXISTING)` with read rights and `FILE_FLAG_OPEN_REPARSE_POINT`; component directory handles are retained without delete sharing. Local NTFS only. `GetFileInformationByHandleEx`, `GetFinalPathNameByHandleW` and `ReadFile` operate on verified handles. Reparse/offline/recall targets are refused. |
| Linux | Open the approved root with a no-follow descriptor walk, then require `openat2` with `RESOLVE_BENEATH`, `NO_SYMLINKS`, `NO_MAGICLINKS`, `NO_XDEV`. No fallback if unavailable. Local ext-family/XFS/Btrfs/tmpfs/overlay filesystem magic allowlist; ext2/3/4 share one magic value and actual CI coverage is narrower. |
| macOS | A separate native read helper uses documented `openat`, `O_NOFOLLOW`, `fstat`, `fdopendir` and `pread`. Local APFS/HFS only. This does not replace the existing product adapter or claim Linux's whole-path concurrent namespace semantics. |

Normal filesystem access checks use the calling process's existing identity. The
helper never requests elevation, enables backup privileges, changes ACLs/modes,
edits OS settings or installs services. Native read operations may update atime.
File identity/size/metadata are checked before successful completion; this is not
an atomic snapshot guarantee under arbitrary concurrent writers. This slice does
not perform race, link-switch or vulnerability-reproduction tests.

The helper must come from a trusted installation. Its SHA-256 is checked before
each call; POSIX ownership/private-parent checks also apply. **Windows installer
DACL/owner attestation and signed package delivery remain unfinished.** The hash
check alone does not certify a secure installation. Consequently this module
does not enable Windows/Linux product capabilities or overall readiness.

## Development and CI verification

```sh
npm ci --ignore-scripts --no-audit --no-fund
node scripts/business/v1.1/platform/file-read/run-native-tests.mjs
```

This explicit developer command builds only the fixed read helper in its own
temporary directory, runs `file-read.test.mjs`, then removes its temporary files.
It uses `/usr/bin/cc` on Linux, `/usr/bin/clang` on macOS, and already installed
CMake/MSVC on Windows. It does not install a compiler or compile at product startup.
The same helper build also runs `runtime-read-bridge.test.mjs`; no other test
suite is invoked. The locked dependency install supplies the existing Zod
dependency for the actual product dispatcher schema. It does not run package
installation scripts, install the product or change dependencies. Runtime tests
use no external service, OAuth, credentials or network device.

The 14 tests use a self-created project with ASCII, UTF-8, CRLF, empty and binary
files. They cover the four result shapes, pagination, partial reads/EOF, read
bounds, hashes, ordinary invalid inputs, project-profile/availability checks,
configuration override rejection and unchanged fixture content. A missing native
helper fails the suite; it is never counted as a skip or success.

The additional 13-test bridge suite sends all four reads through the actual dispatcher
and native helper using owned synthetic project files. It separately tests
unconfigured/unsupported states, ordinary invalid configuration/envelope input,
fresh authority and mapping contracts, isolated session bindings, and unchanged
readiness. Unavailable-state checks use no helper execution and are reported as
state-contract tests, not as successful file reads.

The combined local Linux x64 / Node v24.24.0 run passed **27/27**, with zero
failures or skips. This is the development-host result; each published commit's
three hosted OS results must be read from its exact-head workflow run.

`.github/workflows/business-file-read-adapter.yml` builds and runs these same tests
on the three hosted OSes. It reports actual OS/architecture and does not invoke
legacy host/Git/race/effect suites. This work is published to an isolated `work/`
branch so the existing PR's unrestricted regression workflow is not triggered.

**Hosted synthetic CI is not physical-device acceptance.** Ordinary-user product
installation, Windows/Linux state/write/secret adapters, native package trust,
real Biz login, node connections and the two-member/three-device flow remain open.

Official references:

- [Microsoft CreateFileW](https://learn.microsoft.com/en-us/windows/win32/api/fileapi/nf-fileapi-createfilew)
- [Microsoft GetFileInformationByHandleEx](https://learn.microsoft.com/en-us/windows/win32/api/winbase/nf-winbase-getfileinformationbyhandleex)
- [Linux openat2](https://man7.org/linux/man-pages/man2/openat2.2.html)
- [Apple open flags](https://developer.apple.com/library/archive/documentation/System/Conceptual/ManPages_iPhoneOS/man2/open.2.html)

## Recovered optional read lifecycle (2026-12-13)

The persistent recovery branch reconstructs the missing lifecycle source from
the preserved contract, not from the unavailable original bytes.
`createReadOnlyRuntimeLifecycle({bridge})` in `runtime-read-lifecycle.mjs`
adds `initialize` and `close` to the existing `forSession/getReadiness`
interface. It exposes only the four fixed read methods and keeps configuration
state (CONFIGURED/UNCONFIGURED/UNSUPPORTED) separate from lifecycle
(NEW/INITIALIZED/CLOSED). Initialization does not initialize the helper or
consult authority. A configured initialized bridge is still not a ready
product. Every state retains `ready:false`, `productRuntimeReady:false`,
write/mutations/credentials/remoteDevices false.

Session creation before initialization and after closure is blocked. Previously
issued read methods check lifecycle again on each invocation, so normal closure
also blocks their subsequent calls. Normal shutdown assumes outstanding reads
have completed; this wrapper does not cancel or drain concurrent native work.
No product runtime/bootstrap, existing macOS path or bridge implementation is
changed.

Run the new fixture only:

```sh
node --test scripts/business/v1.1/platform/file-read/runtime-read-bootstrap.fixture.test.mjs
```

Mac Studio darwin arm64, Node v24.21.0: two tests passed, exit 0, no failures,
cancellations or skips. The configured read is an in-memory fixture; the actual
bridge is tested only in UNCONFIGURED state (zero authority/node calls).
Unlike the previous unavailable candidate's reported dispatcher fixture,
this reconstruction test directly exercises the lifecycle/bridge interface
because the DEV has no installed Zod and the old repository's Zod 4.4.3 is
not the pinned 4.6.7. No dependencies are installed or substituted.
The dispatcher/native configured chain, Windows/Linux execution, actual
product bootstrap and release gates remain unverified. No historical suites
were rerun. See [execution receipt](../../../../../docs/verification/v1.1/E3_READ_LIFECYCLE_RECOVERY_20261213.json).
