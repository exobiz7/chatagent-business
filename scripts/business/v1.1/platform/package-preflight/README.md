# Synthetic package preflight contract

This independent, offline module checks non-sensitive synthetic build artifacts
before any installation decision. It is not connected to the product runtime.
Existing macOS paths, adapters and authorization boundaries are unchanged.

## Contract

`createPackagePreflight({packageRoot, expected})` returns only `getCapabilities()`
and asynchronous `inspect()`. `packageRoot` must be a canonical absolute local
directory owned by the fixture. The trusted caller supplies `expected`
independently of that directory. There is no CLI accepting arbitrary packages,
installer, execution callback, target override or product activation method.

| Input | Exact fields |
| --- | --- |
| External expected config | `product:'chatagent-business'`, `version`, `platform`, `arch`, `manifestSha256` |
| Fixed `manifest.json` | `schemaVersion:1`, `product:'chatagent-business'`, `scope:'synthetic-build-artifact'`, `version`, `platform`, `arch`, `files` |
| Each manifest file | `path`, `bytes`, `sha256` |

Platforms are `macos`, `windows`, `linux`; architectures are `x64`, `arm64`.
The expected target must match the actual Node process OS/architecture. Manifest
target and version must then exactly match the expected config. Architecture is
process metadata, not physical CPU attestation or PE/Mach-O/ELF binary inspection.
Version is an opaque ASCII label (1–64 characters); no range, upgrade/downgrade
ordering or automatic version selection is implemented. The fixture version is
explicit and is not inferred from package.json or an existing product version.

The checker first bounds and reads the raw manifest bytes and compares their
SHA-256 with the external pin. It decodes the manifest only after that comparison.
It next checks schema, target/version, the complete flat inventory, and each
declared artifact's byte count and SHA-256. A pin obtained from the inspected
directory would not establish an independent expectation and must not be used.
This module does not authenticate how the caller obtained the pin.

| Bound | Value |
| --- | ---: |
| Raw manifest | 16 KiB |
| Artifact count | 1–16 |
| Each artifact | 0–1 MiB |
| Total artifacts | At most 8 MiB |
| Flat filename | 1–128 printable ASCII characters |

Directory separators, Windows-forbidden characters/reserved device names,
trailing dot/space, case-fold duplicate names and artifact names equal to
`manifest.json` are rejected. Only the fixed manifest and declared regular files
may exist in the inventory. There is no recursive traversal, archive extraction
or package execution. The checker opens files read-only and bounds reads; the
tests create and remove only their own temporary fixture directories.

## Results never authorize installation

| Condition | Result | Remaining inspection |
| --- | --- | --- |
| Both config values absent | `UNCONFIGURED` | All `NOT_CHECKED` |
| Unsupported execution platform/architecture | `UNSUPPORTED` | All `NOT_CHECKED` |
| Partial or malformed config | `BUSINESS_PACKAGE_CONFIG_INVALID` error | No inspection |
| Root/manifest/artifact missing | `BLOCKED`, distinct missing code | Unreached stages `NOT_CHECKED` |
| Version/OS/architecture mismatch | `BLOCKED`, distinct mismatch code | Unreached stages `NOT_CHECKED` |
| Manifest pin, schema, inventory, size or hash mismatch | `BLOCKED`, distinct code | Unreached stages `NOT_CHECKED` |
| Every inspection stage passes | `PASS` | Counts describe only checked artifacts |

Every report and capability snapshot keeps `installationAllowed:false`,
`installationEntry:null`, `installationGuidance:[]`, `packageExecuted:false`,
`signingTrustEstablished:false`, `packageTrustVerified:false`, `ready:false` and
`productRuntimeReady:false`. `CONFIGURED` means only that configuration was
accepted. `PASS` is evidence of declared metadata and byte consistency against
the supplied reference. It supplies no installation command, path, URL or next
action. Failure/unconfigured reports use null verified counts; no unperformed
stage is represented as a pass. Reports omit package paths and file payloads.

## Bounded validation evidence

Run only the fixed fixture suite:

```sh
node scripts/business/v1.1/platform/package-preflight/run-preflight-tests.mjs
```

The runner accepts no arguments and starts only the fixed Node test file with
`shell:false`. It does not execute inspected artifacts or expose a host-command
interface. The 14 tests cover normal success, missing root/manifest/artifact,
version/OS/architecture mismatches, ordinary malformed/unsupported manifests,
independent manifest pin mismatch, artifact hash/size mismatch, undeclared text
files, unconfigured/invalid config and metadata-only target combinations.
All report assertions include the disabled installation/readiness fields.

The fixture computes expected pins from fixed source bytes before writing them.
Only `build-info.txt`, `feature-notes.txt` and test-owned manifest/error variants
are used; source bytes are checked unchanged after successful inspection.
Local Linux x64 / Node v24.24.0: **14/14 pass, zero failures/skips**.
`business-package-preflight.yml` runs only this suite on hosted macOS, Windows
and Ubuntu. Consult the exact commit's workflow logs for actual OS/architecture,
Node version and results. Pure validation of six metadata combinations is not
evidence of execution on six platforms, physical devices or installed products.

## Remaining installation trust

The root is a trusted, owned synthetic fixture; this is not a sandbox for
adversarial directories. Source-level canonical-path, regular-file and stable
handle checks do not attest Windows owner/DACL/reparse containment, protection
of the installed helper, race resistance or authenticated package provenance.
No bypass, race or vulnerability reproduction is part of this suite.

Windows still needs the selected package format's publisher/signature trust
verification, an authenticated expected reference, protected user-scope package
and helper location, and actual ordinary-user installation/update/rollback/
uninstallation acceptance. Signing issuance, trust API calls and ACL changes
are not implemented or performed here. For the trust boundary, see Microsoft's
[Authenticode overview](https://learn.microsoft.com/en-us/windows-hardware/drivers/install/authenticode),
[WinVerifyTrust](https://learn.microsoft.com/en-us/windows/win32/api/wintrust/nf-wintrust-winverifytrust)
and [file security documentation](https://learn.microsoft.com/en-us/windows/win32/fileio/file-security-and-access-rights).
The overview's driver-specific requirements are not ChatAgent requirements.
Equivalent packaging and installation acceptance on macOS/Linux also remain.

Actual installation, code-signing issuance, secrets/OAuth, user or operational
files, remote devices, OS/ACL/service changes, product activation, deployment,
merge, built-in Git, generic host execution and previously restricted 001 work
remain outside this slice. E3 and G6 overall remain incomplete.

## Recovered optional binary-header contract (2026-12-13)

The recovery branch starts at `df60e29`. This implementation is a new
reconstruction of the previously reported, unavailable local-only change,
not recovery of its exact original bytes or SHA.

`createPackagePreflight({packageRoot, expected, binaryArtifact})` optionally
selects one exact declared flat basename from trusted caller configuration.
Without this selection the legacy v1 report and its checks are unchanged.
With it, report v2 adds `binaryInspection:'HEADER_ONLY'`, `observedBinary`
and `checks.binaryHeader`. The selected artifact's first 4096 bytes are
collected from the same read-only handle during its existing hash check.
Only after the complete manifest pin/schema/target/inventory and all artifact
size/hash checks pass is that prefix interpreted. Counts remain null on failure.

Supported headers: thin little-endian Mach-O 64, PE32+, ELF64 little-endian;
x64 and arm64 only. Invalid, unsupported and mismatching header results block
inspection; an unperformed check is NOT_CHECKED. No sections, loader acceptance,
whole-binary validity, minimum OS version, dependencies, publisher or signature
trust are established. Neither bytes nor package paths are emitted by the
inspection report. All existing disabled installation and readiness fields
remain false.

The fixed runner now includes the original 14 and new 13 tests. Recovery
validation executed only `binary-preflight.test.mjs` on Mac Studio
(darwin arm64, Node v24.21.0): 13/13 PASS, exit 0, no failures or skips.
The new test file uses inert synthetic headers and ordinary unsupported or
mismatched cases; no inspected artifact is executed. Six format/architecture
combinations are parsed, not six native execution environments. Existing 55
platform tests were not repeated; their historical evidence remains attached
to their prior commits. Windows/Linux recovery-head execution and full
coexistence evidence remain unverified. Product wiring and installation trust
remain open; `productRuntimeReady:false`.
