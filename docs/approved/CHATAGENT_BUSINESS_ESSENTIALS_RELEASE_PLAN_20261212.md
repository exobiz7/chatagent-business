# ChatAgent Business Essentials — 수정 개발계획 R2

> 기준일: **2026-12-12 KST**
>
> 결정 근거: 저장소·소스 확인 후 보안에 어긋나는 개발을 제거하고 필수 기능으로 빠르게 완성하라는 사용자의 지시
>
> R2 정정: **여러 팀원의 각 컴퓨터 설치·사용과 한 팀원의 여러 기기 사용은 첫 출시 필수 요구**. R1의 단일 노드 제한과 필수 relay 연기를 철회한다.
>
> 상태: **계획 수정 완료 / 구현·출시 게이트 미완료**
>
> 다음 출시 목표: **v1.1 Essentials — 팀원별 멀티 디바이스 + 안전한 프로젝트 작업 + 팀 작업 문맥**
>
> 이 변경은 개발계획 변경이다. 위험 코드 수정, 도구 비활성화, 실제 OAuth 연결 또는 운영 배포를 완료했다는 선언이 아니다.

## 1. 이번 결정

다음 두 흐름을 함께 제품으로 완성한다.

1. **각 팀원의 PC에 runtime 설치 → 본인 인증 → 기기 등록·승인 → 해당 PC의 프로젝트 연결 → 사용할 기기 선택.**
2. **승인된 프로젝트 조회 → SHA-256 조건부 파일 수정 → 선택한 PC에서 Docker 격리 테스트 → Git으로 코드 전달 → TEAM 체크포인트 저장 → 다른 팀원·다른 기기·새 대화에서 재개.**

R1에서 출시 단축을 위해 다중 기기 제품화까지 제외한 판단은 사용자 요구에 맞지 않아 정정한다. 이미 구현된 Business 인증·권한·Continuity·파일·격리 실행·노드 등록·기기별 mapping 모듈을 재사용한다. **설치·등록·멀티 노드 라우팅·실제 원격 요청 전달은 필수**다. 신규 범용 호스트 실행, 위험한 현재 내장 Git 구현, 대규모 fleet 관리, 별도 메모리 플랫폼 개발은 제외한다.

이 문서가 다음 출시 범위와 작업 순서의 기준이다. `CHATAGENT_BUSINESS_V1_1_ACCEPTED_DESIGN_20261005.md`의 HOST_USER 기본값, 일반 실행 escape hatch, 광범위 내장 Git/파일 삭제, 장애 중 신규 효과 계속 실행, Safety Compatibility Fallback에 관한 다음 출시 지시를 대체한다. 기존 설계의 **한 조직 = 여러 승인 노드, PERSONAL_NODE 소유자 경계, 기기별 mapping, Gateway + outbound relay**는 유지·재사용한다. 조직·멤버·프로젝트·PRIVATE 인가, CAS, 소유권, 감사, 안전한 복구 계약도 계속 적용한다.

## 2. 실제 확인한 기준

| 항목 | 확인 결과 |
| --- | --- |
| 저장소 | `exobiz7/chatagent-business` |
| main | `0f03ee039a0ff7926377f86b140cc8bf7c9792ed` — v1.0 코드와 기존 v1.1 설계 |
| 검토한 최신 개발 브랜치 | `feat/business-v1.1-bs3-runtime-routing` |
| 개발 소스 기준 | `c7c68cbf55edcbf7887a51c30955c577aea73f59`, 2026-11-19 |
| 기존 PR 관계 | #6 → #7 → #8 → #9의 stacked 개발 이력. #9는 Draft |
| 도구 후보 | `bs0-tool-catalog.mjs`에서 실제 로드한 39개 |
| 기존 운영 상태 | 저장소에는 v1.0 운영 중으로 기록돼 있음. 이번 검토에서 실제 Mac 운영 프로세스·서비스는 재점검하지 않음 |
| 최신 출시 기록 | B-S6G-5K는 실제 OAuth 미연결, Cutover NO-GO, Production Target 7/11로 기록. 7/11은 과거 체크리스트 상태이며 제품 완성률이 아님 |
| GitHub CI | 검토 커밋의 push와 PR hosted macOS CI 모두 success 확인. Docker/Postgres 효과 시험 전체 통과와 동의어가 아님 |
| 저장소 공개 범위 | GitHub 메타데이터는 public. README의 과거 Private 표기를 현재 상태로 정정하며, 비밀·토큰·재현 payload는 이 계획에 포함하지 않음 |

검토는 GitHub에 올라온 소스에 대한 것이다. Mac의 미커밋 변경, 실제 배포 설정, 현재 사용자·멤버 데이터에 관한 보장은 포함하지 않는다. 첨부된 2026-09 초기 Architecture / PHASE 0–4 문서는 별도 `chatagent`·`chatagent007` 설계이므로 현재 Business 코드를 그 구조로 되돌리지 않는다.

## 3. 구현된 자산과 아직 남은 제품 작업

| 영역 | 소스에서 확인한 상태 | 다음 조치 |
| --- | --- | --- |
| v1.0 운영 서버·17개 도구·Docker 실행 | 구현 존재, 기존 운영 진입점이 이 서버를 실행 | 기존 구현과 운영 기준 보존 |
| Supabase 조직·멤버·프로젝트·노드·RLS/RPC | migration과 adapter 존재 | 한 조직의 여러 멤버·여러 승인 노드의 실제 제품 인증에 연결 |
| 노드 등록·인가·mapping·route 선택 | lifecycle RPC, local identity, local workspace registry, 0/1/2+ route 선택 구현 존재 | 기기별 설치·설정과 원격 transport에 연결. 이 모듈의 존재만으로 원격 실행 완료를 주장하지 않음 |
| TEAM/PRIVATE Continuity | task/checkpoint/completion/search/handoff, revision CAS와 operation UUID 구현 존재 | 그대로 재사용하고 최종 E2E에서 권한 분리 확인 |
| 안전한 파일 기능 | 경로 경계·프로필·해시 CAS·native 효과 모듈 존재 | 파일 조회·생성·교체·patch만 연결 |
| ISOLATED 실행 | 기존 BusinessExecManager와 v1.1 소유권 adapter 존재 | 유일한 제품 실행 경로로 연결 |
| HOST_USER·semantic Git | 구현은 존재하지만 아래 보안 문제가 확인됨 | Essentials 배포 surface·dispatch·service wiring에서 제외 |
| v1.1 제품용 MCP 서버 | 시험용 fixture/matrix 서버는 다수 있으나 운영용 통합 진입점은 확인되지 않음 | Gateway용 MCP 진입점과 각 PC runtime bootstrap을 연결 |
| 운영 CLI·설치 | v1.1 status/doctor/backup/restore 구현 존재. 제품 installer/updater·Start/Stop 연결은 완성 확인 안 됨 | 각 기기 설치·등록·프로젝트 연결·업데이트·해제와 제품 생명주기 완성 |
| OAuth·consent·Gateway/relay | 실제 OAuth 미완료. relay는 same-process queue 프로토타입이 확인되며 제품용 원격 transport 완성은 확인 안 됨 | 실제 Business 앱과 각 PC 사이의 인증된 요청·응답 E2E 완성 |

`probe:true`, `noEffect:true`, fixture의 고정 인자 canary 성공을 일반 사용자 요청의 기능 완료로 계산하지 않는다. 미지원 도구는 등록하지 않고, 직접 호출도 명시적으로 거절한다.

## 4. 보안 발견사항과 처리 결정

아래 1–3은 임시 로컬 fixture에서 재현했다. 4는 직접 코드에서 확인한 논리 결함이다. 실제 운영 침해나 v1.0 exploit을 확인한 것은 아니다.

| ID | 확인된 문제 | 이번 출시 결정 | 닫는 기준 |
| --- | --- | --- | --- |
| SEC-01 | `BusinessHostProcessService`가 project의 READ_ONLY/SAFE/STANDARD를 검사하지 않음. READ_ONLY를 반환한 인증 mock에서도 process start 지점에 도달 | HOST_USER 전체 제외. 제외 모듈의 내부 profile 보완은 별도 작은 수정으로 처리 가능 | 출시 필수는 직접 도구 호출·공통 process dispatcher로도 host 경로 진입 불가. 향후 재도입 전 READ_ONLY/SAFE/missing profile의 예약·spawn 전 거절 검증 필수 |
| SEC-02 | semantic Git의 status/diff 읽기 호출에서 저장소 설정에 따른 로컬 filter 실행 재현 | 내장 Git/GitHub 13개 도구를 Essentials에서 제외 | release handler/import 경로에 포함되지 않음. 향후 재도입은 외부 helper/config/credential 경계와 무효과 읽기 검증 후 별도 결정 |
| SEC-03 | 명시적 권한 거절 뒤 backend 장애가 오면 이전 허용 캐시를 다시 사용 | denial 즉시 캐시 폐기. Essentials의 새로운 사용자 작업은 fresh authorization 필요 | 허용 → 거절 → 장애 순서에서 접근·신규 효과가 거절됨. 권한 폐기·만료 후 신규 실행 0건 |
| REL-01 | `runtimeProbe()`가 HTTP 200 JSON이면 `{ready:false}`에도 `ready:true` 반환 | readiness를 실제 제품 상태로 교정 | 정확한 제품/version/instance 및 `ready:true` 확인. fixture·다른 서버·필수 구성 실패는 NOT_READY |
| AUTH-01 | 일부 시험 서버는 issuer/sub 또는 generic `aud=authenticated`만 검사. 엄격한 synthetic resource guard도 실제 issuer 호환성이 확인되지 않음 | fixture verifier와 probe fallback의 운영 승격 금지 | 실제 서명 토큰의 issuer·MCP 수신자 바인딩·client·만료·세션·멤버십·도구 권한 검증 및 Business E2E |
| DEP-01 | SDK/Zod를 포함한 lockfile 의존성 보안 경고 확인 | 출시 경로의 관련 의존성 및 입력 제한 보완을 필수 작업으로 포함 | 실제 도달 가능한 High/Critical 문제 미해결 0건. 나머지는 플랫폼·사용 경로·조치 근거 기록 |

### 의존성 검토를 과장하지 않는 기준

현재 lockfile로 `npm audit --omit=dev --json`을 실행한 결과는 **취약 패키지 항목 9개: Critical 1 / High 3 / Moderate 5**, 종료 코드 1이다. 이는 9개 문제가 현재 macOS 제품에서 모두 악용된다는 의미가 아니다. Critical `cross-spawn` 경고에는 Windows 조건이 있으며, SDK의 OAuth client advisory는 SDK로 만든 서버에 자동 적용되지 않는다.

직접 의존성은 SDK `1.30.0`, Zod `4.4.3`이다. 점검 시 audit가 제시한 동일 major 업데이트 후보는 SDK `1.32.2`, Zod `4.6.7`이다. 실제 변경 시점에 다시 확인해 lockfile에 고정하고 관련 회귀만 수행한다. `npm audit fix --force`는 사용하지 않는다.

MCP 공식 GHSA-46jr-4wx8-v453은 패키지 업데이트만으로 충분하지 않다고 명시한다. 지원 버전의 `maxToolInputElements`를 유한값으로 설정하고, 실제 도구 크기에 맞는 HTTP body·JSON-RPC batch·처리시간 제한도 적용한다. 익명 요청은 SDK 도구 dispatch 전에 인증 경계에서 거절한다. 운영 서버에 대한 DoS 공격 재현은 하지 않는다.

## 5. Essentials 제품 범위 — 기본 MCP 21개와 필수 설치·협업 기능

숫자 자체가 목표가 아니다. 아래는 사용자 작업용 MCP surface의 기본안 21개이며, 기존 후보 18개를 노출하지 않는 구성이다. **제품의 전체 필수 기능이 MCP 도구 21개로 끝난다는 뜻은 아니다.** 설치·등록·승인·연결·기기별 mapping·원격 transport·업데이트는 제품 내부와 setup 경로에서 반드시 제공한다. 21개에 맞추려고 이 기능들을 제외하지 않는다.

| 묶음 | 도구 수 | 사용자 가치 |
| --- | --- | --- |
| 상태·실제 멤버·승인 노드 확인 | 3 | 연결과 실행 대상 확인 |
| 파일 조회·안전한 변경 | 8 | 읽기, 해시 확인, 생성, 조건부 수정 |
| 팀 작업 문맥 | 6 | task, checkpoint, 완료, 검색, handoff |
| 격리 실행 | 4 | 시작, 상태, 출력, 소유 작업 중단 |

기본 출시 allowlist:

```text
business_get_status
member_get_profile
runtime_list_nodes
fs_list_directory
fs_get_path_info
fs_read_file
fs_get_file_hash
fs_create_directory
fs_create_file
fs_replace_file
fs_patch_file
continuity_get_context
continuity_start_task
continuity_add_checkpoint
continuity_prepare_handoff
continuity_complete_task
continuity_search_history
process_start_isolated
process_get_status
process_read_output
process_terminate_job
```

### 사용 환경과 기능 계약

- 첫 릴리스는 **하나의 조직에서 여러 팀원과 여러 승인 실행 노드**를 지원한다. 한 팀원이 PC 여러 대를 쓰는 것도 포함한다. 각 기기는 고유 node identity와 별도 로컬 설정을 가진다.
- 각 팀원의 PC는 `PERSONAL_NODE`로 등록하고, 해당 소유자만 그 PC에서 작업을 실행한다. 한 멤버가 여러 PERSONAL_NODE를 소유할 수 있다. 선택적 공용 실행 노드는 기존 `SHARED_NODE` 계약과 전용 OS 계정을 사용하며 shared host power를 OFF로 고정한다.
- 팀 사용자는 각자의 실제 인증 신원으로 접속한다. 운영자 한 명의 토큰·공용 member ID·복제한 node ID를 모든 PC에서 사용하지 않는다. TEAM 문맥 공유는 타인의 PC 실행권을 부여하지 않으며, PRIVATE는 명시적으로 허용된 멤버에게만 보인다.
- **기기별 project map/unmap 기능은 필수**다. 팀원 본인이 등록한 기기의 승인 workspace root 아래에서 로컬 setup으로 연결하고, 조직 정책·기기 소유권·프로젝트 인가·mapping revision을 적용한다. root 승인 범위 확대와 node 승인·철회는 기존 관리자 계약을 따른다.
- `runtime_map_project`/`runtime_unmap_project`의 **MCP 노출만 선택 사항**이다. 기본안은 실제로 사용 가능한 local setup을 제공한다. 단지 내부 모듈이나 수작업 JSON 편집만 존재하는 상태를 대안 완료로 세지 않는다. E0에서 기존 두 도구 재사용이 더 작고 사용성상 필요하다고 확인되면 동일 권한 경계를 유지해 23개로 조정할 수 있다.
- 적격 노드가 0개이면 실행 불가, 1개이면 기존 계약에 따라 선택, 2개 이상이면 `runtimeNodeId`를 명시한다. 지정 노드가 offline/폐기 상태이면 다른 PC에서 자동 대체 실행하지 않는다. 한 PC의 장애 때문에 다른 정상 PC의 작업까지 전역 잠금으로 막지 않으며 실행 제한은 각 runtime에 적용한다.
- READ_ONLY는 파일 읽기, SAFE는 안전한 파일 변경, STANDARD는 여기에 격리 실행을 추가한다. 모델이 보낸 root/profile/owner 값으로 권한을 만들지 않는다.
- 실행은 기존 Docker 경로만 사용한다. non-root, network none, read-only rootfs, capability 제거, no-new-privileges, PID/CPU/memory/output/time 제한, 선택된 프로젝트만 mount, `.git` 읽기 전용, Docker socket·운영 자격증명 미노출을 유지한다.
- 네트워크가 없는 실행에 필요한 dependency와 toolchain은 운영자가 미리 준비한 검증 이미지/작업 공간으로 제공한다. 설치 실패 시 host 실행이나 인터넷 연결로 자동 전환하지 않는다. 첫 E2E 대상 프로젝트 하나가 실제로 테스트 가능해야 한다.
- 이 격리는 프로젝트 내부 변경을 허용한다. 별도 capability 설정만으로 동일 OS 사용자에 대한 완전한 host sandbox를 주장하지 않는다.
- 프로세스는 bounded 개발/test 작업이다. 재시작을 가로지르는 자동 실행·자동 재전송·무한 재시도는 없다. 작업 문맥 복구와 프로세스 재실행을 분리한다.
- control backend 장애 또는 인가 불확실 시 새 사용자 데이터 접근·변경·실행을 거절한다. 기존 작업의 timeout/안전한 정리는 소유권이 확인된 로컬 runtime/operator 경로로 처리하며, 임의 PID 종료 도구는 추가하지 않는다.
- 파일·출력·프롬프트 전체를 Continuity에 자동 저장하지 않는다. 비밀을 제외한 작업 요약과 artifact 참조만 남긴다.

### 팀원별 설치와 실제 원격 요청 전달 — 필수 계약

제품을 다음 두 부분으로 구분한다. **워크스페이스의 ChatAgent Business MCP 앱/Gateway**는 팀원별 인증과 요청 진입점이고, **각 PC의 Local Runtime**은 그 PC에서 승인된 파일·프로세스 작업을 수행하는 설치 구성요소다. ChatGPT를 다른 PC에서 여는 것만으로 그 PC의 파일 접근 권한이 생기지는 않는다.

| 영역 | 최소 출시 요구 |
| --- | --- |
| 설치·초기 연결 | 고정 release 버전의 같은 배포물로 각 PC 설치, 의존성·버전·권한 검사, 본인 로그인, 고유 node ID 생성, 등록·승인, Start/Stop/Doctor |
| 노드 lifecycle | 기존 enroll/status/list/revoke와 PENDING→APPROVED→REVOKED 재사용. 팀원 해제·기기 분실·철회 후 새 요청 차단; 폐기된 ID 자동 부활 금지 |
| 연결 인증 | 각 runtime이 Gateway에 인증된 outbound 연결을 생성. 사용자 OAuth 신원과 실제 runtime 연결 신원을 각각 검증하고 org/node에 결속. 임의 inbound 포트나 UUID만 보낸 self-claim으로 인증하지 않음 |
| 요청 전달 | Gateway와 수신 runtime이 actor/org/node/project/mapping revision/tool을 검증하고 request ID로 응답을 결속. 기존 검증된 전송·인증 라이브러리를 사용하고 자체 암호 프로토콜을 만들지 않음 |
| 연결 상태 | 실제 연결/heartbeat를 승인 상태와 구분. 현재 `bc_runtime_status` 호출로 갱신되는 last_seen_at만으로 PC가 온라인이라고 표시하지 않음 |
| 프로세스 후속 요청 | `organization + actor + processId → runtimeNodeId` 결속에 따라 status/output/terminate를 처음 실행한 PC로 전달. 단순 local registry 조회를 multi-device 완료로 간주하지 않음 |
| 응답 유실·재접속 | bounded timeout, 결과 미확인 시 UNCERTAIN, 중복·오래된 요청 거절. 재접속 후 무조건 replay하거나 다른 PC로 자동 재실행하지 않음. 장기 durable queue는 이번 범위에서 제외 가능 |
| 기기별 project mapping | 같은 논리 projectId를 각 PC의 서로 다른 승인 경로에 연결. 절대 로컬 경로를 중앙 전역 실행 경로로 사용하지 않음. mapping 없는 노드와 stale revision 거절 |
| 업데이트·복구·제거 | 동일 사용자의 같은 기기 업데이트는 identity·mapping을 보존하고 실패 시 이전 버전 복구. 새로운 기기에 설정을 옮길 때 identity·secret을 복제하지 않음. 해제는 해당 기기 권한·자격만 회수하고 프로젝트 파일을 자동 삭제하지 않음 |

자동 fleet 배포, MDM, 대규모 scheduling, 자동 failover, 독자 파일 동기화, 별도 관리 대시보드는 필요하지 않다. 설치와 업데이트는 우선 재현 가능한 작은 setup/operator 흐름으로 제공한다.

### 코드 협업과 작업 문맥 협업

**Git/GitHub를 통한 코드 협업은 필수 사용자 흐름이다.** 위험이 확인된 ChatAgent 내부 semantic Git 실행을 제외하는 결정과 분리한다. 최초 릴리스는 사용자의 기존 Git client/IDE와 허용된 공식 GitHub 연동을 이용해 clone/fetch/branch/commit/push/PR/merge 및 다른 PC의 갱신을 수행할 수 있다. ChatAgent 밖에서 수행하는 단계와 사용 방법을 명시하고 실제 협업 E2E에서 확인한다. 현재 안전성이 확인되지 않은 내장 host Git 경로를 다시 켜서 해결하지 않는다.

Continuity는 목표·결정·현재 상태·다음 작업과 commit/PR/artifact 참조를 공유한다. 코드·브랜치·build artifact의 자동 동기화를 대신하지 않는다. 서로 다른 PC가 같은 projectId를 가진다는 이유만으로 같은 코드 버전이라고 표시하지 않는다. ChatAgent Business 자체를 개발할 때도 수정용 checkout과 현재 실행 중인 설치 runtime/config는 분리한다.

### 운영체제 지원 범위

현재 `runtime-node-identity.mjs`는 `platform:'macos'`를 요구하며 native 파일·Keychain 구현도 macOS 전제를 가진다. **현재 확인된 구현 기반은 macOS이며 Windows/Linux 지원 완료를 주장하지 않는다.** 여러 컴퓨터 지원과 여러 OS 지원은 별도 항목이다. 팀원 PC의 OS 목록은 첫 설치 범위 결정에 반드시 확인한다. Windows/Linux 팀원이 필수 대상이면 해당 OS의 파일 효과·프로세스·자격 저장·설치/복구 adapter와 실제 기기 검증을 첫 출시 범위와 일정에 포함한다. 그 팀원을 지원 대상에서 임의로 제외하지 않는다.

## 6. 계획에서 제거하거나 연기하는 항목

| 항목 | 처리 | 이유·재개 조건 |
| --- | --- | --- |
| generic HOST_USER, shared host power, OS·브라우저 범용 제어 | 이번 제품에서 제거 | 프로젝트 CWD는 호스트 권한 격리가 아님. 별도 목적·위협 모델·권한 검증 없이 재개하지 않음 |
| 플랫폼 거절 후 다른 이름·annotation·generic exec로 같은 효과를 실행하는 fallback | 개발 금지 | 실제 효과를 축소하거나 지원되는 방식으로 구현. 정당한 schema 호환성 수정도 서버 검증과 정확한 의미를 유지해야 함 |
| 현재 내장 Git/GitHub 13개 도구 | 첫 출시에서 제외 | 위험 구현은 차단. **Git 기반 팀 코드 협업과 각 PC의 소스 갱신은 필수 유지**, 기존 Git/공식 연동으로 실제 흐름 제공 |
| `fs_move_path`, `fs_delete_path` | 연기 | 파일 읽기·생성·수정만으로 핵심 흐름 충족. 파괴적 변경 검증 범위 축소 |
| `runtime_map_project`, `runtime_unmap_project`의 MCP 노출 | 선택 | 기기별 map/unmap **기능은 필수**. local setup이 실제 완성돼야 미노출 가능. 두 도구를 복원할지 E0에서 확정 |
| 자동 fleet 관리·자동 failover·독자 파일 동기화 플랫폼 | 연기 | **각 PC 설치·등록·인가·기본 Gateway/relay·멀티 노드 요청 전달은 첫 출시 필수** |
| cloud 장애 중 신규 쓰기/실행, 오래된 권한 재사용 | Essentials에서 제거 | 권한 폐기 뒤 재허용과 상태 복잡성 방지 |
| 자체 OAuth issuer·token exchange 플랫폼·전역 token hook | 기본 계획에서 제외 | 실제 지원 공급자 계약을 먼저 확정. 보안 호환성 실패를 임의 토큰 수용으로 해결하지 않음 |
| Obsidian projection, vector memory, 새로운 memory DB, 두 번째 native MCP | 연기 | 기존 Business Supabase Continuity로 가치 제공 |
| 추가 fixture 서버·evidence boolean gate·동일 preview/CSP 반복 검증 | 중단 | 실제 제품 서버·실제 로그인·최종 사용자 흐름에 집중 |
| 기존 Personal/Business 코어의 전면 재작성, 과거 전체 단계 재수행 | 제외 | 확인된 자산 재사용, 변경 범위와 출시 위험에 필요한 검증만 수행 |

**제거의 구현 의미:** 화면이나 `tools/list`에서만 감추지 않는다. 제품 allowlist, dispatch, 공통 process dispatcher, import/dependency wiring, 운영 구성에서 고위험 경로가 실행되지 않아야 한다. 제외 모듈과 과거 시험 자료는 이력으로 남길 수 있지만 출시 경로에서 호출 가능하면 완료가 아니다.

## 7. 실제 남은 개발 — 다섯 작업 묶음

R1의 **6–10 개발일은 단일 노드 전제였으므로 전체 제품 일정으로 철회한다.** 필수 원격 transport·기기별 설치/업데이트와 실제 여러 기기 검증을 복원했으며, OS 범위도 아직 확정되지 않았다. 아래 국소 추정 외 전체 일정은 첫날 인증·전송 재사용·OS/설치 경로를 확인한 뒤 재산정한다. 속도를 위해 필수 기능을 다시 빼거나 미완성 transport를 완료로 계산하지 않는다.

| 순서 | 작업 | 예상 개발일 | 완료 기준 |
| --- | --- | --- | --- |
| E0 | 멀티 디바이스 필수 범위·안전 차단·권한 캐시/readiness/의존성 수정 | 1–2 | 설치 OS·mapping 진입점 결정, 기본 catalog와 host·위험 Git 조립 차단, denial 캐시 폐기, strict readiness, 관련 의존성·입력 제한 |
| E1 | 제품 Gateway·각 PC runtime·최소 authenticated outbound transport | 재산정 | 실제 여러 기기에서 node-bound 연결·요청·응답·process 후속 routing; 제외 도구 거절; mock/probe 없음; offline 상태 정확히 반환 |
| E2 | 실제 Business OAuth와 downstream 신원 연결 | 1–3 | 실제 계정 로그인 → `member_get_profile`/프로젝트 접근 성공; wrong issuer/resource/client/expired/revoked/다른 조직 거절 |
| E3 | 지원 OS별 설치·등록·mapping·업데이트·복구·협업 흐름 | 대상 OS별 재산정 | 새 PC에서 같은 배포물로 설치 가능, 기기 ID·권한 분리, setup·Start/Stop/Doctor·upgrade/rollback·revoke/uninstall, 코드와 문맥 협업 |
| E4 | 실제 멀티 디바이스 RC·출시 전환 패키지 | 실기기 접근 조건 확인 후 산정 | 두 멤버·세 실제 기기 E2E, 각각 Docker 효과·DB 권한·최종 commit CI·rollback·release notes |

E2의 호환성 확인은 첫날부터 E0/E1과 병렬로 수행한다. 같은 날 실제 runtime transport의 재사용 경로와 팀원 OS 목록·설치 전제도 확인해 남은 공수를 정한다. 정확한 지원 OS나 실기기 접근이 미확정이면 그 의존성을 명시하며 일정이나 지원 완료를 꾸며내지 않는다.

E0 차단 검증을 위해 별도 fixture 플랫폼을 만들지 않는다. E1 제품 서버에서 실제 MCP 경계를 완성한다. 제품 경로에서 제거한 HOST_USER/Git 내부 수정은 재도입 준비 작업이며, 그 전체 기능의 재검증을 Essentials 출시 선행 조건으로 추가하지 않는다.

### 첫날 OAuth 결정을 끝내는 방법

1. 실제 **Biz** 앱의 callback/client 등록 방식과 고정 MCP resource URL을 읽고, 공급자의 현재 issuer metadata·서명 방식·토큰 수신자 계약을 확인한다. 예전 Plus 세션 문구나 예시 URL로 값을 추정하지 않는다.
2. MCP용 access token과 downstream API용 자격증명의 용도를 구분한다. generic `aud=authenticated`나 OIDC `openid/email/profile`만으로 MCP 권한을 부여하지 않는다. MCP에서 받은 토큰을 다른 downstream 서비스에 무조건 전달하는 token passthrough를 구현하지 않는다.
3. 현재 공급자의 지원 기능으로 올바른 수신자 바인딩과 DB 사용자 권한 연결이 가능하면 그 경로 하나를 구현한다. 기존 SDK와 최소 consent 화면만 사용한다.
4. **첫 1개 개발일 내에 호환 경로를 입증하지 못하면**, 남은 문제를 인증 공급자/배포 방식 결정 1건으로 정리하고 일정 재산정한다. 새로운 알파벳 단계·mock gate·독자 인증 플랫폼을 계속 추가하지 않는다. v1.0의 기존 서비스는 유지한다.

### 구현 순서를 위한 구체적 파일 지침

- 새 제품 진입점과 Essentials catalog를 `scripts/business/v1.1/`에 만든다. 파일 이름 예: `business-v11-mcp-server.mjs`, `essentials-tool-catalog.mjs`. 이는 아직 없는 **예정 파일**이다.
- `control/business-runtime-registry.mjs`, `runtime-node-identity.mjs`, `runtime/business-runtime-router.mjs`, `local-workspace-registry.mjs`를 재사용한다. 기존 route 함수는 선택·인가이며 실제 네트워크 전달이 아니라는 점을 유지한다. node-bound 인증 transport와 설치 bootstrap은 실제 제품 경로로 구현한다.
- 파일 기능은 `runtime/business-semantic-file-service.mjs`, 문맥은 `continuity/`, 격리 실행은 `runtime/business-isolated-process-service.mjs`와 `scripts/business/business-exec.mjs`를 재사용한다.
- `BusinessProcessService`의 host/isolated 공통 라우팅을 그대로 제품에 연결하지 않는다. Essentials는 isolated namespace만 처리한다.
- `business-project-authorization-cache.mjs`의 denial invalidation, `ops/business-v11-ops-cli.mjs`의 실제 readiness 판정은 작은 수정으로 닫는다.
- 파일 CAS·프로세스 시작처럼 효과 후 응답이 유실될 수 있는 요청은 결과 불확실 상태와 재시도 금지를 명확히 반환한다. 없는 exactly-once/durable 보장을 새로 약속하지 않는다.
- dependency 업데이트는 package와 lockfile을 함께 고정하고, 새 서버가 직접 import하는 인증/검증 라이브러리를 직접 의존성으로 선언한다. transitive dependency에 우연히 의존하지 않는다.
- 기본 제품으로부터 fixture·preview·운영 maintenance 권한을 분리한다. 로컬 maintenance credential을 MCP/exec 환경에 주입하지 않는다.

## 8. 최소 충분 검증과 출시 조건

다음 6개 게이트만 출시 결정을 통제한다. 아래 각 범주에서 거절되어야 할 입력·권한 사례(negative tests)를 포함하며, 계약 문자열 검사만으로 효과 검증을 대신하지 않는다.

| 게이트 | 필수 증거 |
| --- | --- |
| G1 실제 인증 | 서로 다른 두 멤버의 Biz OAuth, issuer/resource/client/만료 검사, session·조직·프로젝트·PRIVATE 인가, 각 runtime 연결 신원·downstream identity 결속 |
| G2 노출·권한 경계 | 최종 확정한 catalog와 실제 handler 일치; 제외 도구 직접 호출 거절; 허용→거절→장애 캐시 재허용 없음; 타인 PERSONAL_NODE와 process 접근 거절; 같은 사용자의 복수 기기 명시 선택 |
| G3 파일 무결성 | 잘못된 SHA는 원본 보존; 경로 탈출·symlink·부적격 profile 거절; 성공과 UNCERTAIN 구분 |
| G4 격리 실행·전달 | 실제 대상 PC에서만 Docker 실행, network none·mount·credential·resource·timeout 경계, 출력/중단의 원래 node 결속, offline/revoked 시 차단, 응답 유실 뒤 자동 재실행 없음 |
| G5 팀·기기 간 완료 흐름 | 두 멤버·세 실제 컴퓨터에서 각자 설치·mapping, A1 수정/테스트→Git 전달/TEAM checkpoint→B1 갱신/후속 작업→A2 선택/재개 성공, PRIVATE 거절과 동시 revision 충돌 처리 |
| G6 설치·운영·릴리스 | 같은 배포물로 새 기기 설치, 지원 OS별 Doctor/Start/Stop·strict readiness, node 보존 upgrade/rollback, 해당 기기 revoke/uninstall, backup/restore, 최종 CI·DB 효과 검증·의존성 조치 |

테스트 추가는 위 결함과 변경 경계를 검증하는 회귀로 제한한다. 기존 hosted CI가 일부 Docker/Postgres 시험을 contract 또는 `node --check`로 대체하므로, 최종 RC는 필요한 효과 시험을 실제 지원 환경에서 별도로 확인한다. 같은 소스에 대해 이유 없이 전체 과거 하네스를 반복하지 않는다.

최소 실기기 구성은 **멤버 A의 A1·A2와 멤버 B의 B1, 총 두 멤버·세 컴퓨터**다. 여러 기기에서 같은 projectId를 서로 다른 로컬 경로에 연결하고, 선택한 기기만 변경되는지와 다른 정상 기기의 독립 작업을 확인한다. A1 연결 끊김·기기 철회 후 새 요청 차단 및 A2/B1의 계속 사용도 확인한다. 기존 B-S5A/B 문서의 논리 참가자·동일 호스트 실험을 이 증거로 대체하지 않는다.

설치·제품 wiring·인가 수정·로컬 검증을 끝내고 구체적인 RC를 만든다. 운영 전환이나 기존 데이터 이관은 그 RC와 rollback을 확인할 수 있는 단계에서 수행한다. 이 계획 변경 자체는 PR merge·OAuth 설정 변경·유료 자원 생성·운영 cutover 승인이 아니다. 이미 승인된 개발·검증 작업의 반복 승인을 요구하는 근거로 사용하지 않는다.

E4/G6에서는 Essentials candidate의 변경과 #6–#9 누적 기반을 함께 확인하고, 보호된 main으로 통합하는 순서·필수 CI·최종 release commit을 확정한다. #9만 병합하거나 과거 stack의 PASS만 인용해 Essentials 출시 완료로 간주하지 않는다. 보호 규칙 우회나 강제 history 재작성은 사용하지 않는다.

기존 Continuity 데이터를 실제로 옮겨야 하는 전환에만 이미 구현한 migration/export/import를 사용한다. 새로운 파일럿을 시작하기 위해 불필요한 과거 데이터 이관 프로젝트를 만들지 않는다.

## 9. 이번 검토에서 실행한 확인

| 확인 | 이번 결과 | 해석 범위 |
| --- | --- | --- |
| 개발 소스 clone 및 고정 커밋 검토 | 완료 | 원격 소스와 로컬 검토본 일치, 운영 서버 검증 아님 |
| `npm ci --ignore-scripts --no-audit --no-fund` | exit 0, Node v24.24.0, 117 packages 설치 | 검토용 Linux 환경, native macOS 효과 시험 아님 |
| `bs3a-runtime-routing-test.mjs` | exit 0 / PASS | 임시 mapping·소유권·route 검증 |
| `bs3f1-isolated-contract-test.mjs` | exit 0 / PASS | 계약·소스·mock dispatcher 검증. 실제 Docker 격리 실험 아님 |
| `bs6g5k-auth-evidence-gate-test.mjs` | exit 0 / PASS | 실제 OAuth 근거가 없으면 BLOCKED 유지. 로그인 성공 증거 아님 |
| Git status/diff 무해 로컬 재현 | 두 호출 모두 임시 filter 실행 확인 | 임시 저장소만 사용, 운영 호스트·자격증명·네트워크 미접근 |
| HOST_USER profile 무효과 재현 | READ_ONLY에서도 mock start 도달 | 실제 host child 실행 없음 |
| 인가 cache 메모리 재현 | denial 뒤 unavailable에서 CACHED_LEASE 허용 확인 | 외부 API 호출 없음 |
| `npm audit --omit=dev --json` | exit 1, 취약 패키지 항목 9개 | 도달 가능성·플랫폼별 분류 필요 |
| 기존 검토 커밋 GitHub hosted CI | push / PR 모두 success | 아래 기존 CI 링크. 새 제품 출시 증거로 대체하지 않음 |

이번 변경의 완료 상태는 **소스 검토 + 수정 개발계획 반영**이다. 위 발견사항의 코드 수정을 이번 문서 변경으로 해결했다고 표시하지 않는다.

R2에서는 기존 node lifecycle·mapping·route·identity·relay probe·실기기 미검증 기록을 추가로 읽어 범위를 정정했다. 실제 다른 PC 설치·OAuth·relay·멀티 디바이스 E2E를 이번 문서 변경에서 수행하지 않았다. R1 단일 노드 제한과 그 전제의 6–10일 추정은 더 이상 현재 출시 기준이 아니다.

## 10. 근거와 다음 작업

### 저장소 근거

- [검토한 개발 커밋](https://github.com/exobiz7/chatagent-business/commit/c7c68cbf55edcbf7887a51c30955c577aea73f59)
- [기존 PR #9](https://github.com/exobiz7/chatagent-business/pull/9)
- [기존 push CI](https://github.com/exobiz7/chatagent-business/actions/runs/44539889122), [기존 PR CI](https://github.com/exobiz7/chatagent-business/actions/runs/44539899981)
- [HOST_USER service](../../scripts/business/v1.1/runtime/business-host-process-service.mjs): 검토 기준 53–56, 96–113행
- [semantic Git service](../../scripts/business/v1.1/runtime/business-semantic-git-service.mjs): 67–71, 142–164, 217–236행
- [project authorization cache](../../scripts/business/v1.1/runtime/business-project-authorization-cache.mjs): 40–53행
- [operator CLI](../../scripts/business/v1.1/ops/business-v11-ops-cli.mjs): 40–46, 70–79행
- [fixture server](../../scripts/business/v1.1/bs5d-openai-matrix-live-fixture-server.mjs): 61–64, 81–107행
- [최신 기존 OAuth 검토](../verification/v1.1/B_S6G5K_OAUTH_COMPATIBILITY_READONLY_REVIEW_20261119.md)
- [기존 후보 catalog](../../scripts/business/v1.1/bs0-tool-catalog.mjs), [기존 hosted CI runner](../../scripts/business/v1.1/run-hosted-ci.mjs)
- [node lifecycle adapter](../../scripts/business/v1.1/control/business-runtime-registry.mjs), [local node identity](../../scripts/business/v1.1/control/runtime-node-identity.mjs)
- [runtime router](../../scripts/business/v1.1/runtime/business-runtime-router.mjs), [local mapping registry](../../scripts/business/v1.1/runtime/local-workspace-registry.mjs), [mapping service](../../scripts/business/v1.1/runtime/business-runtime-mapping-service.mjs)
- [relay 의미 프로토타입](../../scripts/business/v1.1/bs0-architecture-probe.mjs): 실제 transport가 아님
- [node lifecycle SQL](../../supabase/migrations/20261007190000_business_v11_bs1_runtime_node_lifecycle.sql): 상태 조회가 last_seen_at를 갱신하므로 실제 접속 증거와 구분
- [B-S5A 논리 참가자 검증](../verification/v1.1/B_S5A_DISTRIBUTED_TEAM_NODE_SECURITY_REPORT_20261012.md), [B-S5B 코드 협업 기록](../verification/v1.1/B_S5B_REMOTE_COLLAB_GITHUB_E2E_REPORT_20261012.md): 실제 여러 PC 설치·접속 완료의 증거가 아님

### 확인한 공식 자료

- [MCP Authorization Security Considerations](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/security-considerations): 수신자 바인딩, HTTPS, PKCE, token passthrough 금지
- [Supabase OAuth token security](https://supabase.com/docs/guides/auth/oauth-server/token-security): 기본 token 예시와 OIDC scope/RLS 권한 구분
- [MCP SDK validation memory advisory](https://github.com/modelcontextprotocol/typescript-sdk/security/advisories/GHSA-46jr-4wx8-v453): SDK 업데이트와 입력 원소·요청 크기 제한 병행
- [MCP SDK HTTP body/batch advisory](https://github.com/modelcontextprotocol/typescript-sdk/security/advisories/GHSA-f897-62hf-6gxq)
- [MCP SDK OAuth client advisory](https://github.com/modelcontextprotocol/typescript-sdk/security/advisories/GHSA-6qxp-vccf-f47h): OAuth client 사용 조건에 해당할 때 적용

**다음 작업은 E0이다.** 팀원별 멀티 디바이스 필수 범위를 유지하고 제품 allowlist·차단 경로·캐시·readiness·의존성 수정을 시작한다. 첫날 실제 OAuth·remote transport 재사용·지원 OS/설치 경로를 함께 확인하고 전체 일정을 재산정한다. E1에서는 제품 Gateway와 각 PC runtime의 실제 연결을 완성한다. 자동 fleet 플랫폼이나 추가 검증 플랫폼을 먼저 만들지 않는다.
