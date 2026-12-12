# ChatAgent Business — SMB Edition

> Recorded production baseline: **PRODUCTION_ACTIVE_V1.0.0**.
> Next release plan: **v1.1 Essentials R4 — macOS, Windows and Linux; multiple members/devices; minimal OS changes through documented interfaces**.
> The historical v1.0 workspace publication record is preserved below; current live runtime health was not revalidated by the 2026-12-12 source review.

Canonical repo: `/Volumes/SSD 4T/z_proj/proj04_chatagent/chatagent_business`

## Product documentation

- Product specification: `docs/product/CHATAGENT_BUSINESS_PRODUCT_SPECIFICATION_v1.0.0.md`
- User manual: `docs/manual/CHATAGENT_BUSINESS_USER_MANUAL_v1.0.0.md`
- Release record: `docs/release/CHATAGENT_BUSINESS_RELEASE_v1.0.0.md`
- **Current development plan:** [ChatAgent Business Essentials release plan](docs/approved/CHATAGENT_BUSINESS_ESSENTIALS_RELEASE_PLAN_20261212.md)
- Earlier broad v1.1 design (historical; next-release scope superseded): [v1.1 Accepted Design](docs/approved/CHATAGENT_BUSINESS_V1_1_ACCEPTED_DESIGN_20261005.md)

## Next release: Essentials

Complete the team workflow: install a local runtime on each member's computers → authenticate/enroll/map/select a device → safe file edit and isolated test on that device → share code through Git and context through TEAM continuity → resume as another authorized member or on another approved device.

The workspace MCP app/Gateway and each computer's installed runtime are separate product components. Multiple members, multiple approved nodes, one member with multiple computers, node lifecycle, device-local project mapping and authenticated outbound request routing are release requirements. The earlier single-node restriction is withdrawn.

Reuse the implemented Business core. R4 fixes the product catalog at **23 tools**, retaining map/unmap through the existing service rather than adding a separate mapping UI. Setup, enrollment, authenticated per-device transport and upgrades remain required beyond this count. Keep Git-based team collaboration through supported existing clients/integrations while excluding the current unsafe built-in Git implementation.

Generic HOST_USER execution, shared host power, file move/delete, offline authorization for new work, automatic fleet management and custom file synchronization stay outside the initial release. Organization/member/project authorization, PERSONAL_NODE ownership, TEAM/PRIVATE boundaries, CAS, audit and Docker isolation remain required.

All three operating systems are required for the initial release. Use ordinary-user installation and small local-state/file, secret-store, container and lifecycle adapters. Reuse Keychain on macOS; design Windows user-scope DPAPI with owner DACLs and Linux libsecret/Secret Service. Use authenticated outbound HTTPS to the Gateway and an already prepared, explicitly selected official Docker backend. Do not automatically change OS security, global networking/CA/PATH, system services, WSL/virtualization settings or privileges to make the product work.

R3 implements OS/architecture metadata and node-local path-shape validation without interpreting a remote path on the Gateway OS. It also rejects root, missing and malformed container UID:GID before Docker create and during isolation inspection. These are limited foundations: path shape does not prove filesystem/ACL safety, and metadata does not prove runtime readiness.

R4 adds the actual `business-v11-server.mjs` entrypoint with exact-resource OAuth verification, fresh session/member lookup, bounded user-scoped Supabase RPC, shared process lifetime, safe file service composition and strict health identity. The Essentials graph excludes HOST_USER, built-in Git and move/delete; denial-cache resurrection and false readiness are corrected. SDK/Zod/jose and related lockfile patches reduce the checked npm audit result to zero known findings.

Real Business OAuth issuance/registration, authenticated multi-device transport, repeatable installation and Windows/Linux native file/secret adapters remain incomplete. The CLI refuses unsupported local effects and does not return probe success. The former 6–10-day single-node estimate remains withdrawn. This draft does not enable three-OS product use.

Run `npm run test:business:platform` and `npm run test:business:essentials`. The three-OS CI matrix checks common boundaries, actual local HTTP and signed test JWTs with external-authority/exec doubles; POSIX-only composition fixtures explicitly skip on Windows. A separate Ubuntu job runs `npm run test:business:essentials:postgres` against disposable PostgreSQL16. These checks do not replace native effects, installation and real-device E2E.

The new entrypoint is `npm run start:business:essentials`, requiring `BUSINESS_ESSENTIALS_CONFIG` to point to explicit public configuration. See [runtime setup and current limits](docs/ops/CHATAGENT_BUSINESS_ESSENTIALS_RUNTIME.md). It does not enroll nodes, install dependencies, change OS settings, register OAuth clients or deploy automatically.

## Foundation

- Seed: ChatAgent Personal main `9ac3d6df9d3e4616d85083719291af41350da016`
- Functional lineage: Personal v1.0.0 `d3279ee948f44f6b8bc66d446be52dc085983eee`
- Runtime baseline: Node `24.21.0`
- Release version: `1.0.0`
- GitHub: `exobiz7/chatagent-business` (Public according to repository metadata checked 2026-12-12; distinct from private workspace app publication)
- P7/P8/P9 remain read-only reference inputs; no wholesale P8 merge.

## Fixed v1.0.0 MCP contract — 17 tools

```text
business_status

list_directory
stat_path
read_file
hash_file

make_directory
create_file
replace_file
apply_patch

continuity_open
continuity_start_task
continuity_checkpoint
continuity_prepare_handoff
continuity_complete_task

exec_command
read_process
terminate_process
```

Authority remains server-side:

`projectId → registered canonical root → enabled state → stored profile → tool minimum profile`

Profiles are exactly `READ_ONLY / SAFE / STANDARD`.
The caller cannot supply a host root or elevate a profile.

## B5 STANDARD execution plane

The three exec tools are available only when the operator explicitly enables the B5
exec plane and the selected project has stored profile `STANDARD`.

Each `exec_command` runs in a disposable Linux arm64 Docker container.
The control plane invokes only a bounded, fixed Docker lifecycle; user command text is
never executed by the macOS host shell.

Current pinned base image:

```text
node@sha256:0e0ff40c39bc087845bfb27465a0df4ea419520094bc35842ff83dd8cbe6f9b6
image id: sha256:0e0ff40c39bc087845bfb27465a0df4ea419520094bc35842ff83dd8cbe6f9b6
platform: linux/arm64
```

Docker CLI itself is operator-configured by canonical absolute path + SHA-256 and is
verified by Doctor before B5 startup.

### Isolation contract

Each disposable exec container is created with:

- selected registered project mounted at `/project` only
- project mount read/write for the accepted edit → test loop
- nested `/project/.git` read-only when Git metadata exists
- non-root numeric UID/GID
- read-only container root filesystem
- `--network none`
- `--cap-drop ALL`
- `no-new-privileges`
- PID limit 128
- memory limit 512 MiB
- CPU limit 2
- bounded 64 MiB `/tmp` tmpfs
- no Docker socket mount
- no control/deployment credential mount
- bounded explicit child environment
- package-manager network use disabled by environment defaults

Project preflight rejects unsupported Git indirection, Git symlinks/special files,
hard-linked files and unsupported special files before starting execution.

This is container isolation for the selected project execution plane. It is not a claim
that ChatAgent can sandbox an already-malicious process running as the same macOS host user.

### Process/session bounds

- one running exec session at a time per Business runtime
- maximum 32 retained session records
- maximum timeout 15 minutes
- maximum per-read output 512 KiB
- retained output window 2 MiB
- process output returned as base64 + sequence cursor
- explicit truncation / `hasMore`
- session/project ownership rechecked by `read_process` and `terminate_process`
- sessions are intentionally non-durable across control-plane recreation
- owned containers are cleaned on startup and shutdown

Docker Desktop on macOS can briefly lag after Personal-derived Darwin atomic file-swap
replacement. B6 release E2E reproduced one 0.5-second visibility miss, so the exec
container now waits 1.5 seconds after the bind mount starts before launching the user
command. This is internal transport settling; callers do not
need to add a delay between Safe Replace and a test rerun.

## B4 SAFE mode remains available

The B4 SAFE pilot remains unchanged when exec is not configured:

- `safePilotMode=true`
- exec disabled
- enabled `STANDARD` projects rejected by the B4 startup gate
- 14-tool B3/B4 surface only

B5 STANDARD mode requires:

- `safePilotMode=false`
- `exec.enabled=true`
- pinned Docker CLI path/SHA
- pinned exec image reference and image ID
- B1–B4 continuity/audit/native prerequisites

Doctor refuses a missing/mismatched Docker binary, wrong image ID/platform, or an attempt
to silently enable exec while still declaring SAFE-pilot mode.

## Audit / continuity / backup

B1–B4 guarantees remain in force.

Exec audit records bounded effect metadata only:
- `EXEC_START` for `exec_command`
- `EXEC_TERMINATE` for `terminate_process`
- organization/project/profile/tool/result metadata

Command text, process output and deployment credentials are not written to the audit ledger.

Operational backup records the non-secret pinned exec image identity when B5 is enabled,
but does not store the Docker executable absolute path or deployment credential.

## Operator commands

```text
ops/Start.command
ops/Stop.command
ops/Status.command
ops/Doctor.command
ops/Backup.command
ops/Restore.command
```

B5 Start/Stop uses the same PID + server path + runtime instance-id ownership contract
established in B4. Stop waits for exec cleanup and refuses unverified process ownership.

## Current boundary

B5 provides the accepted startup/dev-team loop:

```text
read source
→ safe edit / Safe Replace
→ isolated test
→ read output
→ repair
→ isolated rerun
```

Network remains `none` by default. B5 does not add a package installer, Internet egress,
Docker-control MCP tool, service-control plane, arbitrary host shell, arbitrary delete,
Git commit/push, root/sudo, or durable remote shell.

B6 local release-candidate hardening is complete: E1–E6, backup/restore, previous-B5
rollback rehearsal, exact 17-tool contract, release-candidate runtime Doctor/Start/Stop,
and effect-minimized local smoke all pass.

The historical v1.0 release record reports external validation completed. The GitHub
repository is now public according to the 2026-12-12 metadata check. That release record reports tunnel `tunnel_6abe54973cb48191a1c54c50ede05748` live for AIspace workspace
`d4b71d66-372a-4cff-ad5f-07a3cdbaa55c`, the Draft canaries passed, the final-icon app was
privately published, and the published app passed the effect-minimized production smoke.

Normative baseline:
`docs/approved/CHATAGENT_BUSINESS_ACCEPTED_BASELINE_v0.1.md`

Verification:
- `docs/verification/B1_PROJECT_BOUNDARY_VERIFICATION.md`
- `docs/verification/B2_SAFE_FILES_VERIFICATION.md`
- `docs/verification/B3_SHARED_CONTINUITY_VERIFICATION.md`
- `docs/verification/B4_AUDIT_OPS_SAFE_PILOT_VERIFICATION.md`
- `docs/verification/B5_ISOLATED_STANDARD_EXEC_VERIFICATION.md`
- `docs/verification/B6_FULL_E2E_AND_RELEASE_VERIFICATION.md`
- `docs/release/CHATAGENT_BUSINESS_RELEASE_CANDIDATE_v1.0.0-rc.1.md`
- `docs/release/CHATAGENT_BUSINESS_RELEASE_v1.0.0.md`
