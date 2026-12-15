# ChatAgent Business Essentials runtime — R4 implementation

2026-12-13 KST. Current scope is the actual MCP/auth/service core. Multi-device
transport, native Windows/Linux effects, repeatable installation and physical
device release E2E are still required by the approved release plan.

## Entry point

```text
npm run start:business:essentials
```

Set `BUSINESS_ESSENTIALS_CONFIG` to an absolute path to a UTF-8 JSON configuration
file. The file contains public configuration, approved local paths and binary
hashes only. Access tokens, refresh tokens, service-role keys and host-execution
options are rejected by the schema. There is no default public resource,
OAuth client, user identity or mock success fallback.

The common entrypoint can run on the three target OSes in an ordinary user
session. Its current local-effect bootstrap accepts macOS only; requesting a
Windows/Linux local effect adapter fails with
`BUSINESS_NATIVE_ADAPTER_UNAVAILABLE`. Running only the common server does not
make a computer available as an installed execution node.

### Offline first-run status

Before preparing a public configuration or installing native prerequisites, run:

```sh
npm run --silent start:business:essentials -- local-status
```

This command uses the existing package entrypoint without loading the server
application, configuration file, authentication or native helpers. It reports
only host OS/architecture, whether the configuration variable is present (not
validated), the current native adapter boundary and a fixed next action. An
ordinary startup without valid configuration also points to this command when
the existing config validation rejects it. This is not an installation integrity
check, registration status or online probe. macOS bootstrap prerequisites remain
unchecked; Windows/Linux local native setup remains unavailable. No configuration
contents or paths are printed. Both readiness flags remain false. Actual
Windows/Linux execution and full installed package acceptance are not established
by synthetic metadata tests.

## Required public configuration

| Key | Required value |
| --- | --- |
| `schemaVersion` | `1` |
| `instanceId` | Stable UUID assigned to this installation; do not copy between PCs |
| `supabaseUrl` | Exact configured `https://<project>.supabase.co` project |
| `publishableKey` | That project's `sb_publishable_...` key; never a service-role key |
| `resource` | Exact HTTPS MCP resource URL ending in `/mcp` |
| `clientIds` | Non-empty array of actual registered OAuth client IDs |
| `port` | Fixed unprivileged loopback port, 1024–65535 |
| `allowedOrigins` | Optional exact HTTPS origins; default permits the resource origin only |
| `localRuntime` | Optional pre-provisioned macOS runtime configuration below |

The issuer is fixed to the same Supabase project's `/auth/v1`. Its trusted JWKS
URL is derived from that configured issuer, never from a token's URL claims.
The server binds `127.0.0.1`; it does not open a LAN listener, start a tunnel,
install a service or alter firewall, CA, proxy, PATH or virtualization settings.
An explicitly configured outbound HTTPS tunnel may publish the endpoint while
the MCP application still verifies every incoming user request.

The endpoint is claimed before local exec initialization, so duplicate starts
on the same configured port cannot first clean up the active instance's jobs.
Do not run the same installation with modified instance/port settings as an
ad-hoc failover mechanism. Start/Stop tooling and installed ownership management
remain part of the upcoming setup work.

## OAuth and authority prerequisite

`essentials/oauth-auth.mjs` verifies RS256/ES256 signature, exact issuer, a
**single resource audience**, allowed `client_id`, expiry/issued-at, UUID subject
and session, authenticated role and non-anonymous identity. It then performs a
fresh active-session/member lookup for every request. Tokens never appear in
profile, status, health or startup logs.

The new migration
`supabase/migrations/20261212093000_business_essentials_auth_session_context.sql`
adds `bc_auth_session_context()` with no caller-supplied identity arguments. It
checks same-user `auth.sessions`, nullable `not_after` and existing active
Business membership. It must be applied through the established deployment
workflow; this implementation batch has not applied it to an external database.

Supabase's generic `aud=authenticated` token is deliberately rejected. The
actual registered MCP client needs its resource audience issuance contract
verified. The official Custom Access Token Hook can branch on
`event.claims.client_id`, preserving all unrelated clients and all other claims;
that branch must also work when tokens refresh. No custom JWT `resource` or tool
`scope` claim is invented. The exact Biz callback/client/resource values and
live provider/PostgREST behavior remain to be verified before functional staging.

The runtime sends a verified user token only to the same configured Supabase
project's fixed RPC allowlist. There is no general token forwarding proxy,
service-role runtime or cached authorization fallback. Configured inactivity or
other session policies require their own real configuration verification; a
session row's presence alone is not proof of every possible session policy.

## Pre-provisioned macOS local runtime

`localRuntime` accepts only these fields:

| Key | Meaning |
| --- | --- |
| `nodeIdentityPath` | Existing owner-private macOS node identity file |
| `mappingStateDir` | Existing initialized `LocalWorkspaceRegistry` state |
| `auditStateDir` | Existing owner-private `BusinessLocalEffectAudit` state |
| `bindingStateDir` | Existing owner-private isolated process binding state |
| `workspaceRoots` | Array of `{workspaceRootId, path, label?}`; approved roots only |
| `nativeConfig` | Exact Create/Replace/Mkdir helper paths and SHA-256 hashes |
| `exec` | Optional selected Docker binary/hash and prepared image identity |

`nativeConfig` keys are `nativeCreateBinary`, `nativeCreateSha256`,
`nativeReplaceBinary`, `nativeReplaceSha256`, `nativeMkdirBinary`,
`nativeMkdirSha256`. No move/delete helpers or test-hook configuration is passed
to the product file service. Startup checks the helper owner, private mode,
executable permission, canonical path and hash. Existing effect wrappers also
recheck their boundary before each effect.

`exec` keys are `dockerBinary`, `dockerSha256`, `imageRef`, `imageId`.
The configured image must already exist and satisfy the existing isolated
execution contract. UID and GID must both be positive. The product does not
install Docker or change the user's Docker/OS privileges. Missing or failed exec
configuration yields unavailable process tools and overall `ready:false`.

### Windows first-run setup boundary

The same setup command on Windows is blocked before loading configuration or
starting the application. The existing product settings store is explicitly
UNSUPPORTED in this product path: the Known Folder lookup is location metadata,
not proof of current-user ownership or DACL restrictions. The command returns
BUSINESS_WINDOWS_STATE_OWNERSHIP_UNVERIFIED, stateInitialized:false and
productStateWrites:false. No paths, credentials or node identity are loaded;
no directories or records are created. Do not change OS permissions to bypass
this boundary. A trusted native owner/DACL and namespace-safe storage adapter
is required before enabling Windows initialization. The independent synthetic
settings store remains unchanged. macOS and Linux setup behavior is unchanged.

### Explicit first-run setup (macOS)

With the same public config and an existing approved workspace root, set the
four state paths under one **new** installation directory:

- nodeIdentityPath: <installation>/node-identity.json
- mappingStateDir: <installation>/mapping
- auditStateDir: <installation>/audit
- bindingStateDir: <installation>/bindings

The installation parent must already exist, be canonical, owned by the current
user and not writable by group/others. The installation must not overlap any
workspace. Run:

```sh
npm run start:business:essentials -- setup "My Mac"
```

This creates a fresh private identity, mapping, audit and binding state using
the same constructors as startup. It does not start the service, install native
helpers/Docker, enroll or approve a node, or change existing permissions.
An existing installation is rejected without replacement. If interrupted after
creation, preserve the partial installation for manual recovery; do not delete
or regenerate identity automatically. The setup result remains ready:false and
productRuntimeReady:false, with enrollmentRequired:true. Normal startup still
opens state with initialize:false. OAuth, node registration/approval, native
helper installation, Windows/Linux setup and remote connection remain required.

If setup reports `BUSINESS_LOCAL_SETUP_INCOMPLETE` or
`BUSINESS_LOCAL_SETUP_ALREADY_EXISTS`, the CLI returns
`PARTIAL_SETUP_REPORTED` or `EXISTING_STATE_UNVERIFIED`, respectively, with
stateInitialized:null, automaticRetry:false, ready:false and
productRuntimeReady:false. Preserve existing local state and identity; do not
repeat setup, delete state or regenerate identity. Use the same public
configuration for the read-only offline Doctor command below. This guidance
does not run Doctor automatically or perform installation, update or recovery.
The focused macOS DEV synthetic test passed 1/1 (three cases, no failures or
skips); actual recovery and update rollback remain unverified. Windows/Linux
write boundaries remain unchanged.

Each file/process request validates the current project policy and fresh node
state. Local effects are restricted to this approved, owned `PERSONAL_NODE`.
Another node ID is rejected, never interpreted as a path on this host. The
current local composition does not claim multi-node outbound transport or shared
node execution is implemented.

## Tools and process lifetime

The fixed 23 tools comprise status/profile/nodes (3), map/unmap (2), safe files
(8), continuity (6) and isolated process lifecycle (4). The 16 removed candidate
tools are absent from `tools/list` and cannot reach effects by direct name.
`runtime_map_project` cannot accept `expectedGitRemoteUrl`; native Git helpers
are not an alternative path into the product.

The isolated manager lives for the application lifetime. Per-request contexts
carry current authorization through `AsyncLocalStorage`; status/output/terminate
reuse the original process binding. They never create an independent manager or
accept an arbitrary host PID. Shutdown closes a successfully initialized manager
once. Failed initialization does not trigger an additional owner-wide cleanup.

The existing isolated runtime handles bounded jobs and owned cleanup; process
replay across a restart is not automatic. `UNCERTAIN`/committed-audit failures are
returned with `retryable:false`. Continuity state does not grant execution rights.

## Readiness and limits

`GET /healthz` returns product, version, instance UUID, a strict `ready` boolean
and `fixture:false`. Full local readiness requires validated mapping, helper and
audit state plus a successful exec initialization. Common-server-only startup
reports `ready:false`. Health is not a device-authentication proof or a three-OS
release-readiness certificate.

Operator schemaVersion 2 retains compatibility but now needs both
`expectedRuntimeVersion: "1.1.0-essentials"` and `expectedRuntimeInstanceId` to
recognize this runtime. Legacy configs without that pair report
`RUNTIME_IDENTITY_NOT_CONFIGURED` without a network probe. Other instances,
fixtures, redirects, false readiness and oversized/late health bodies fail closed.

MCP requests authenticate before body parsing. Limits are 2 MiB raw body,
4,096 input elements, depth 32, no JSON-RPC batches, 10 seconds for body receipt
and 32 concurrent requests. The SDK's body and element options are also set.
Trusted Host/Origin checks remain active. Upstream RPC requests/responses have
independent 256 KiB/1 MiB bounds and an end-to-end deadline. No automatic retry
is added to effect requests.

## Verification

```text
npm run test:business:platform
npm run test:business:essentials
npm run test:business:essentials:postgres
```

The first two run common contracts, actual local HTTP and real signed test JWTs.
External Supabase and exec use explicit test doubles. POSIX composition fixtures
skip on Windows and never count as Windows native-effect evidence. The last
command requires Docker and applies real SQL to a unique disposable PostgreSQL16
container with no published port, host mount or external DB connection string.
Only an explicit local `--allow-unavailable` direct invocation can report Docker
absence as `SQL NOT_EXECUTED`; CI invokes the required form without that option.

Release still requires actual OAuth, each OS's file/state/secret/installation
effects, a working authenticated outbound node connection, and the specified
two-member/three-physical-computer workflow.

### Personal node enrollment and approval status (macOS)

After explicit local setup, the local owner can request enrollment with an
access token from an approved OAuth client for this exact configured resource.
The command requires the expected organization slug and an explicit UUID for
idempotency. Supply the token through non-interactive stdin (max 16 KiB, one
JWT); never put it in command arguments, environment, configuration or logs.

- Command: `npm run --silent start:business:essentials -- enroll <organization-slug> <operation-uuid>`
- Status: `npm run --silent start:business:essentials -- node-status <organization-slug>`

The approved client must pipe the token to stdin; interactive OAuth token
issuance and persistent credential integration are not provided by these commands.
Do not use unrelated ChatGPT session tokens or password/refresh tokens.

Enrollment uses the existing local identity and authenticated organization's
personal-node RPC with approval and shared host power both disabled. An
administrator must separately approve the node. The command reads fresh
backend status rather than trusting a possibly stale idempotency receipt.
PENDING, APPROVED and REVOKED are registration states, not device availability.
The status RPC can renew the existing authorization lease/last-seen state for
an approved owned node. It is not a passive database read.
On an uncertain enrollment outcome, inspect node-status first; preserve the
original operation UUID for any deliberate reconciliation. No automatic retry.
Neither command starts a listener, establishes remote transport or activates
the optional read provider. Both retain ready:false and productRuntimeReady:false.
Actual OAuth issuance, remote transport and platform acceptance remain pending.

### Local operator authentication session

The enrollment/status entrypoint now uses an invocation-scoped local session.
UNVERIFIED is not authority; VALID means last verified and not locally expired.
Each operation still runs the exact-resource verifier and fresh backend session
lookup before entering the existing node RPC. EXPIRED, INVALID and SIGNED_OUT
cannot dispatch. Local logout drops the in-memory bearer and blocks a pending
verification from entering the node command. The CLI clears the session in
finally on success or failure. Logout cannot undo an already dispatched RPC.
No cross-invocation credential storage, refresh, remote revocation or interactive
login is implemented. The legacy password/refresh-token session is not accepted
as an Essentials authority substitute. productRuntimeReady:false.

### Node command failure guidance

Enrollment/status failures retain the existing error and exit code, with a
fixed reason, nextAction, automaticRetry:false and productRuntimeReady:false.
Expired/invalid/missing sessions require the approved client; membership or
organization denials require checking authorization, not bypassing it. An
uncertain registration result requires node-status first and preservation of
the original operation UUID. Guidance does not acquire credentials, perform
login, retry commands or establish transport. It is not a proof of backend
session status or an actual device connection.

### Offline Essentials Doctor

Run `npm run --silent start:business:essentials -- doctor` to inspect the
configured local setup without starting the service. On macOS the existing
public configuration, local node identity and workspace mapping readers are
used in order. The report separates validated checks, the first blocker and
checks not performed. BUSINESS_NODE_NOT_ENROLLED here means the local identity
file is missing; it is not a backend enrollment or approval result.
Audit/binding integrity, native helpers, isolated execution, authentication,
approval and connection remain NOT_CHECKED. No credentials or integrity keys
are opened, no state is repaired, and no service is contacted. Windows/Linux
return the existing unavailable boundary before reading configuration.
Exit 2 means the diagnostic is incomplete, not a failed service start. Both
readiness flags remain false even when all three local readers succeed.
This is not installed-package trust or runtime readiness verification.

### Local runtime status (observation only)

`npm run --silent start:business:essentials -- runtime-status` observes the
configured macOS instance after local configuration and identity checks, using
one bounded, uncached loopback health GET. A matching response (including
reason READY) is not proof of process ownership, actual execution readiness,
remote device identity or permission to start or stop. The report retains
executionState:UNCONFIRMED, processOwnership:UNCONFIRMED, ready:false and
productRuntimeReady:false; exit 2 denotes an unconfirmed diagnostic, not a
failed service start. Windows/Linux retain the unavailable native adapter
boundary. No service is started or stopped by this command.

The focused macOS DEV mock-fetch test passed once (1/1 test, five synthetic
scenarios, four mock requests, no skips); no live runtime was verified.

### Local Start/Stop safety decision (no execution control)

Explicit `start` and `stop` arguments use the existing runtime-status
observation and return `business_essentials_lifecycle_blocked` with exit 2.
A matching READY or NOT READY response blocks a duplicate start; no response
or an unconfirmed identity does not establish exclusive launch ownership.
Stop remains blocked without verified process ownership. Health observations
alone never authorize either effect. Every decision retains allowed:false,
executionState:UNCONFIRMED, processOwnership:UNCONFIRMED, ready:false and
productRuntimeReady:false. Windows/Linux retain the unavailable boundary.
The existing foreground entry point and its endpoint claim are unchanged.

The focused macOS DEV synthetic suite passed 2/2 tests (16 decision cases and
four mocked CLI cases, no failures or skips). No live service, network,
exclusive launch reservation or actual process ownership was verified; no
start/stop effect is implemented by this guard. Installed Start/Stop remains
incomplete and must not be treated as product readiness.
