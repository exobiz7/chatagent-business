# Independent user-scope file reads

This slice supplies **list, path info, bounded UTF-8 read and SHA-256** for an
explicitly approved local project. It has no OAuth, credential, remote-device,
write, Git, process-execution or installation API. It is **not connected to the
Essentials product runtime**; that runtime's existing macOS gate and authorization
checks are unchanged. `productRuntimeReady` remains `false`.

## Common contract

Create the adapter with a trusted local `registry`, a prebuilt helper's absolute
`binary` path, and its `expectedBinarySha256`. The registry has the existing
`resolve(projectId)` and `organization()` shape. It must provide an already
approved canonical project root. A request cannot provide a root, actor, helper,
OS, endpoint or credential. Every operation resolves the current project and
requires a known profile, `enabled:true` and `rootAvailable:true` before file I/O.
READ_ONLY, SAFE and STANDARD all permit these four reads.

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
node scripts/business/v1.1/platform/file-read/run-native-tests.mjs
```

This explicit developer command builds only the fixed read helper in its own
temporary directory, runs `file-read.test.mjs`, then removes its temporary files.
It uses `/usr/bin/cc` on Linux, `/usr/bin/clang` on macOS, and already installed
CMake/MSVC on Windows. It does not install a compiler or compile at product startup.
No package install or external service is needed by this suite.

The 14 tests use a self-created project with ASCII, UTF-8, CRLF, empty and binary
files. They cover the four result shapes, pagination, partial reads/EOF, read
bounds, hashes, ordinary invalid inputs, project-profile/availability checks,
configuration override rejection and unchanged fixture content. A missing native
helper fails the suite; it is never counted as a skip or success.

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
