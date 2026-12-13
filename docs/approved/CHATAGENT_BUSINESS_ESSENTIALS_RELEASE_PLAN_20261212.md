# ChatAgent Business Essentials — 수정 개발계획 R4 / E0 구현

> 수정 기준일: **2026-12-13 KST** (원래 소스 검토: 2026-12-12)
>
> 결정 근거: 저장소·소스 확인 후 보안에 어긋나는 개발을 제거하고 필수 기능으로 빠르게 완성하라는 사용자의 지시
>
> R2 정정: **여러 팀원의 각 컴퓨터 설치·사용과 한 팀원의 여러 기기 사용은 첫 출시 필수 요구**. R1의 단일 노드 제한과 필수 relay 연기를 철회한다.
>
> R3 사용자 확정: **macOS·Windows·Linux 모두 첫 출시 필수**. 일반 사용자 범위와 문서화된 공식 API·시스템 호출·인증된 연결을 사용하며 OS 설정 변경을 최소화한다.
>
> 상태: **E0 보안·통합 코어 구현 / 실제 MCP 진입점·23개 도구 연결 / 외부 OAuth·원격 전달·세 OS 제품 출시 게이트 미완료**
>
> 다음 출시 목표: **v1.1 Essentials — 세 OS의 팀원별 멀티 디바이스 + 안전한 프로젝트 작업 + 팀 작업 문맥**
>
> R1/R2는 문서 변경, R3는 공통 경로·컨테이너 사용자 기반이었다. R4는 사용자의 구현 지시에 따라 실제 Essentials MCP 서버·인증·서비스 조립과 보안 수정을 추가한다. Windows/Linux native 효과·자격 저장·설치·실제 OAuth·원격 통신·운영 배포 완료를 뜻하지 않는다.

## 1. 이번 결정

다음 두 흐름을 함께 제품으로 완성한다.

1. **각 팀원의 PC에 runtime 설치 → 본인 인증 → 기기 등록·승인 → 해당 PC의 프로젝트 연결 → 사용할 기기 선택.**
2. **승인된 프로젝트 조회 → SHA-256 조건부 파일 수정 → 선택한 PC에서 Docker 격리 테스트 → Git으로 코드 전달 → TEAM 체크포인트 저장 → 다른 팀원·다른 기기·새 대화에서 재개.**

R1에서 출시 단축을 위해 다중 기기 제품화까지 제외한 판단은 사용자 요구에 맞지 않아 정정한다. 이미 구현된 Business 인증·권한·Continuity·파일·격리 실행·노드 등록·기기별 mapping 모듈을 재사용한다. **설치·등록·멀티 노드 라우팅·실제 원격 요청 전달은 필수**다. 신규 범용 호스트 실행, 위험한 현재 내장 Git 구현, 대규모 fleet 관리, 별도 메모리 플랫폼 개발은 제외한다.

R3는 지원 OS를 **macOS·Windows·Linux**로 확정한다. 공통 인증·노드·Continuity 코어를 유지하고, OS 차이는 작은 로컬 상태/파일·비밀 저장·컨테이너·설치 어댑터에 둔다. OS 설정을 약화하거나 임의의 host shell로 우회하여 호환성을 만들지 않는다. 사용자가 승인한 프로젝트 파일과 제품 소유의 사용자 상태·자격 저장소가 정상적인 변경 범위다.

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
| v1.1 제품용 MCP 서버 | R4에서 `business-v11-server.mjs`와 Essentials 조립 구현. fixture fallback 없음 | 실제 OAuth 발급·등록 및 authenticated outbound runtime transport 연결 |
| 운영 CLI·설치 | v1.1 status/doctor/backup/restore 구현 존재. 제품 installer/updater·Start/Stop 연결은 완성 확인 안 됨 | 각 기기 설치·등록·프로젝트 연결·업데이트·해제와 제품 생명주기 완성 |
| OAuth·consent·Gateway/relay | 실제 OAuth 미완료. relay는 same-process queue 프로토타입이 확인되며 제품용 원격 transport 완성은 확인 안 됨 | 실제 Business 앱과 각 PC 사이의 인증된 요청·응답 E2E 완성 |

`probe:true`, `noEffect:true`, fixture의 고정 인자 canary 성공을 일반 사용자 요청의 기능 완료로 계산하지 않는다. 미지원 도구는 등록하지 않고, 직접 호출도 명시적으로 거절한다.

## 4. 보안 발견사항과 처리 결정

SEC-01–03은 임시 로컬 fixture에서 재현했다. REL-01은 직접 코드에서 확인한 논리 결함이다. R3의 SEC-04는 소스에서 확인하고 무효과 mock 회귀로 검증했다. 실제 운영 침해나 운영 host exploit을 확인한 것은 아니다.

| ID | 확인된 문제 | 이번 출시 결정 | 닫는 기준 |
| --- | --- | --- | --- |
| SEC-01 | `BusinessHostProcessService`가 project의 READ_ONLY/SAFE/STANDARD를 검사하지 않음. READ_ONLY를 반환한 인증 mock에서도 process start 지점에 도달 | HOST_USER 전체 제외. 제외 모듈의 내부 profile 보완은 별도 작은 수정으로 처리 가능 | 출시 필수는 직접 도구 호출·공통 process dispatcher로도 host 경로 진입 불가. 향후 재도입 전 READ_ONLY/SAFE/missing profile의 예약·spawn 전 거절 검증 필수 |
| SEC-02 | semantic Git의 status/diff 읽기 호출에서 저장소 설정에 따른 로컬 filter 실행 재현 | 내장 Git/GitHub 13개 도구를 Essentials에서 제외 | release handler/import 경로에 포함되지 않음. 향후 재도입은 외부 helper/config/credential 경계와 무효과 읽기 검증 후 별도 결정 |
| SEC-03 | 명시적 권한 거절 뒤 backend 장애가 오면 이전 허용 캐시를 다시 사용 | denial 즉시 캐시 폐기. Essentials의 새로운 사용자 작업은 fresh authorization 필요 | 허용 → 거절 → 장애 순서에서 접근·신규 효과가 거절됨. 권한 폐기·만료 후 신규 실행 0건 |
| REL-01 | `runtimeProbe()`가 HTTP 200 JSON이면 `{ready:false}`에도 `ready:true` 반환 | readiness를 실제 제품 상태로 교정 | 정확한 제품/version/instance 및 `ready:true` 확인. fixture·다른 서버·필수 구성 실패는 NOT_READY |
| AUTH-01 | 일부 시험 서버는 issuer/sub 또는 generic `aud=authenticated`만 검사. 엄격한 synthetic resource guard도 실제 issuer 호환성이 확인되지 않음 | fixture verifier와 probe fallback의 운영 승격 금지 | 실제 서명 토큰의 issuer·MCP 수신자 바인딩·client·만료·세션·멤버십·도구 권한 검증 및 Business E2E |
| DEP-01 | SDK/Zod를 포함한 lockfile 의존성 보안 경고 확인 | 출시 경로의 관련 의존성 및 입력 제한 보완을 필수 작업으로 포함 | 실제 도달 가능한 High/Critical 문제 미해결 0건. 나머지는 플랫폼·사용 경로·조치 근거 기록 |
| SEC-04 (R3) | Docker user 검사에서 `0`, `root`, 빈 값만 거절하여 `0:0`이 누락됨. Windows에는 host UID/GID가 없어 `null:null`이 생성될 수 있음 | 양의 숫자 UID:GID 검증을 create 전과 inspect 판정 양쪽에 적용 | root·GID 0·null·이름·잘못된 형식은 Docker create 전에 차단. 이 보강만으로 Windows Docker 지원 완료를 주장하지 않음 |

### 의존성 검토를 과장하지 않는 기준

R1 검토 lockfile에서는 **취약 패키지 항목 9개: Critical 1 / High 3 / Moderate 5**, 종료 코드 1이었다. R4에서 관련 의존성을 갱신한 뒤 같은 `npm audit --omit=dev --json`은 **0개, 종료 코드 0**을 반환했다. 이는 해당 시점 audit 데이터베이스 기준이며 제품 전체 보안 인증이 아니다.

R4 직접 의존성은 SDK **`1.32.2`**, Zod **`4.6.7`**, 직접 사용하는 jose **`6.3.1`**로 고정했다. cross-spawn/body-parser/fast-uri/hono/@hono/node-server/ip-address/qs의 허용 범위 내 패치도 lockfile에 반영했다. 설치 스크립트와 `npm audit fix --force`는 사용하지 않았다.

MCP 공식 GHSA-46jr-4wx8-v453은 패키지 업데이트만으로 충분하지 않다고 명시한다. 지원 버전의 `maxToolInputElements`를 유한값으로 설정하고, 실제 도구 크기에 맞는 HTTP body·JSON-RPC batch·처리시간 제한도 적용한다. 익명 요청은 SDK 도구 dispatch 전에 인증 경계에서 거절한다. 운영 서버에 대한 DoS 공격 재현은 하지 않는다.

## 5. Essentials 제품 범위 — 확정 MCP 23개와 필수 설치·협업 기능

R4/E0에서는 기존 map/unmap을 재사용하는 편이 별도 설정 UI 개발보다 작고 기기별 연결에 필수라고 판단하여 **23개로 확정**했다. 기존 39개 후보 중 HOST_USER 1개, 내장 Git/GitHub 13개, move/delete 2개를 제외한다. 설치·등록·승인·연결·원격 transport·업데이트는 이 도구 수와 별개의 필수 제품 기능이다.

| 묶음 | 도구 수 | 사용자 가치 |
| --- | --- | --- |
| 상태·실제 멤버·승인 노드 확인 | 3 | 연결과 실행 대상 확인 |
| 기기별 프로젝트 map/unmap | 2 | 승인 root 아래 기존 디렉터리 연결·revision 조건부 해제 |
| 파일 조회·안전한 변경 | 8 | 읽기, 해시 확인, 생성, 조건부 수정 |
| 팀 작업 문맥 | 6 | task, checkpoint, 완료, 검색, handoff |
| 격리 실행 | 4 | 시작, 상태, 출력, 소유 작업 중단 |

기본 출시 allowlist:

```text
business_get_status
member_get_profile
runtime_list_nodes
runtime_map_project
runtime_unmap_project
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
- `runtime_map_project`/`runtime_unmap_project`는 **R4에서 출시 allowlist에 포함**한다. map은 명시한 기기·승인 root·기존 디렉터리·operation UUID를, unmap은 양의 expectedMappingRevision을 요구한다. Git 호출을 유발하는 `expectedGitRemoteUrl` 인자는 제품 schema와 runtime 양쪽에서 거부한다. 기기 등록·root 승인은 별도 최소 setup으로 계속 구현해야 한다.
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

**macOS·Windows·Linux를 모두 첫 출시 범위로 확정했다.** 다시 OS 포함 여부를 질문하거나 Windows/Linux를 후속 선택 기능으로 미루지 않는다. OS 버전·CPU 아키텍처·Linux 배포판/desktop/headless 조합의 실제 지원 표는 구현·검증한 조합으로 작성한다. x64/arm64를 감지하는 것과 해당 조합에서 전체 제품이 동작하는 것은 별개다.

현재 identity·Keychain·native 파일 효과는 macOS 기반이며 Windows/Linux 지원 완료 상태가 아니다. `runtime_nodes`와 enrollment/RLS는 OS 중립적이므로 이를 위해 기존 DB migration·멤버·노드를 재생성하지 않는다. 기존 `macos` 검사만 풀거나 Windows에서 소유권 검사를 생략하는 방식은 금지한다.

#### OS 변경을 최소화하는 구현 계약

- 기본 설치·실행은 **일반 사용자 범위**다. 제품 배포물과 해당 사용자 전용 상태·로그·자격 저장소만 관리하며 프로젝트 작업은 이미 승인된 root에서만 수행한다. 제품 소유 파일의 권한 설정은 허용하되 홈 전체나 기존 프로젝트 전체에 재귀 chmod/chown/ACL 변경을 하지 않는다.
- 커널·드라이버·보안 제품·SIP/Gatekeeper/TCC·Defender/UAC·SELinux/AppArmor·PAM·시스템 keyring 설정을 우회하거나 낮추지 않는다. 방화벽·전역 proxy/DNS/CA·전역 PATH·시스템 service·WSL/Hyper-V/가상화 설정을 자동 변경하지 않는다. Docker group 가입이나 관리자 권한을 호환성 해결책으로 자동 적용하지 않는다.
- 최초 실행은 제품 CLI/launcher를 사용하는 일반 사용자 프로세스다. 자동 시작은 기본 OFF이며 필요한 경우에만 명시적 opt-in으로 공식 사용자 범위 기능을 사용한다. 자동 시작·MDM 없이도 첫 출시 설치/Start/Stop 흐름은 완성돼야 한다.
- 필요한 backend가 없거나 잠겼거나 권한/기능이 부족하면 원인 코드와 공식 준비 방법을 안내한다. plaintext secret, 검증 생략, host shell 실행으로 자동 전환하지 않는다. 지원 OS 전체의 필수 효과가 검증되기 전에는 부분 동작을 전체 제품 완료로 세지 않는다.
- 외부 도구 호출은 검증된 실행 파일과 인자 배열, `shell:false`, 고정된 timeout/output 한도로 수행한다. 모델 입력으로 실행 파일·helper·환경변수·endpoint를 선택하지 않는다. 비밀 값은 argv·환경·로그·MCP 응답에 넣지 않고 제한된 로컬 IPC로 전달한다.

#### 최소 어댑터와 공식 인터페이스

| 경계 | macOS | Windows | Linux |
| --- | --- | --- | --- |
| 사용자 상태·설치 위치 | 사용자 Application Support와 제품 배포물; 기존 owner/mode 검사 재사용 | 사용자 LocalAppData와 제품 배포물; 현재 사용자 SID·DACL 검사 | XDG config/state/runtime 위치 구분; owner와 0700/0600 검사 |
| 로컬 상태·파일 효과 | 검증된 Darwin helper와 공개 파일 API 재사용 | Win32 handle 기반 파일 API·file identity·reparse/DACL 검증 | dirfd 기반 공개 파일 API, 지원 환경의 openat2/renameat2·fsync와 ACL/xattr 검증 |
| 비밀 저장 | 기존 Apple Keychain Services helper | **사용자 범위 DPAPI**와 사용자 DACL로 보호한 제품 암호문 파일 | **libsecret / freedesktop Secret Service**, 실제 사용자 D-Bus session과 잠금 상태 확인 |
| 격리 실행 | 준비된 공식 Docker Desktop의 Linux container backend | 준비된 공식 Docker Desktop의 Linux container backend | 준비된 공식 Docker Engine 또는 조건을 충족한 rootless backend |
| Start/Stop·선택적 자동 시작 | 기본 사용자 process; 필요 시 공식 SMAppService 경로 | 기본 사용자 process; 패키지 방식에 맞는 공식 StartupTask 경로 | 기본 사용자 process; 지원 환경에서만 systemd --user opt-in |

이 표는 **구현 설계**다. Windows/Linux native effect·secret adapter가 완성됐다는 목록이 아니다. 공식 API를 호출하는 작은 helper를 작성할 수 있으나 런타임에 임의 코드를 생성·컴파일하거나 OS 비공개 인터페이스를 사용하는 방식은 제외한다.

Windows 비밀 저장은 DPAPI 기본 사용자 범위를 택하고 `CRYPTPROTECT_LOCAL_MACHINE`를 사용하지 않는다. Credential Manager와 DPAPI를 동시에 구현하지 않는다. 기존 secret 크기 계약을 유지하려면 byte 상한을 명시하고 실제 OAuth token/backup key로 검증한다. 암호화 파일의 DACL·owner·reparse 경계도 검사하며 제품 밖 파일의 ACL은 변경하지 않는다. Windows의 POSIX 유사 mode 값은 이 검증을 대체하지 못한다.

Linux의 Secret Service는 사용자 session 서비스다. headless/SSH 환경에서도 사용 가능한 session/provider/unlocked collection이 준비됐는지 실제로 확인하며, `libsecret` 설치만으로 준비 완료로 판단하지 않는다. `LOCKED`와 `UNAVAILABLE`을 구분하고 keyring/PAM 자동 변경이나 평문 fallback을 하지 않는다.

파일 어댑터는 공통적으로 expected SHA·실제 file identity·경로 경계·권한/ACL/metadata 보존과 `REJECTED / COMMITTED / UNCERTAIN` 결과를 지킨다. Windows `ReplaceFileW`나 Linux `renameat2` 자체가 hash CAS를 제공한다고 가정하지 않는다. 약한 `writeFile → rename`으로 보장을 낮추지 않는다. 첫 검증은 각 OS의 지원되는 로컬 파일시스템을 기준으로 하며 network share/UNC/device 경로는 별도 효과 검증 전 제외한다.

Gateway는 원격 host 경로를 자기 OS 기준으로 해석하거나 정규화하지 않는다. 내부의 신뢰된 mapping metadata를 통해 경로 형태만 확인하고 nodeId/projectId/revision에 결속해 전달한다. 실제 경로/ACL/reparse 검증은 해당 노드가 수행한다. 공통 상대경로는 `/` 표현으로 통일하며 drive-relative, traversal, Windows ADS/device 이름·말단 dot/space alias는 명시적으로 거절한다.

#### 연결·터널·컨테이너의 최소 경로

기본 원격 경로는 **각 runtime → 고정 Gateway의 인증된 outbound HTTPS 연결**이다. bounded HTTPS long polling/요청·응답으로 시작하고 WebSocket·새 tunnel 제품·별도 VPN은 필요가 확인될 때만 추가한다. TLS 검증을 유지하고 승인된 proxy/CA가 필요한 경우 해당 process의 명시적 설정만 사용한다. 이미 선정된 공급자의 공식 tunnel을 재사용할 수 있으나 tunnel 연결은 멤버·기기 인가와 N-node routing을 대체하지 않는다. 임의 inbound 포트를 열거나 인증서 검증을 끄지 않는다.

Docker는 실행 backend 하나로 유지한다. operator가 설정한 로컬 engine/context와 제한된 CLI 환경을 create/inspect/start/read/stop/remove 전체에 동일하게 적용한다. Windows native host 경로와 Docker Desktop 내부 mount 표현을 혼동하지 않고 실제 mount를 검증한다. Linux container의 `linux/amd64`·`linux/arm64` image digest를 검증하며 호스트 OS 이름만으로 image 아키텍처를 결정하지 않는다. 컨테이너 UID/GID는 양의 숫자로 검사하고 Windows SID를 Linux UID로 간주하지 않는다.

Docker Desktop/WSL/가상화나 rootless prerequisite가 준비되지 않은 PC에서는 그 이유를 안내하고 격리 실행을 차단한다. ChatAgent가 WSL 활성화·전역 service 변경·rootless용 시스템 설정을 자동 수행하지 않는다. 특히 Linux rootless의 CPU/memory/PID 제한은 cgroup/controller 조건을 포함해 실제 효과를 확인한다. 설정 flag가 있다는 이유만으로 제한이 적용됐다고 표시하지 않는다. 컨테이너 안의 shell과 host의 범용 shell 도구는 구분하며 HOST_USER는 계속 제외한다.

## 6. 계획에서 제거하거나 연기하는 항목

| 항목 | 처리 | 이유·재개 조건 |
| --- | --- | --- |
| generic HOST_USER, shared host power, OS·브라우저 범용 제어 | 이번 제품에서 제거 | 프로젝트 CWD는 호스트 권한 격리가 아님. 별도 목적·위협 모델·권한 검증 없이 재개하지 않음 |
| 플랫폼 거절 후 다른 이름·annotation·generic exec로 같은 효과를 실행하는 fallback | 개발 금지 | 실제 효과를 축소하거나 지원되는 방식으로 구현. 정당한 schema 호환성 수정도 서버 검증과 정확한 의미를 유지해야 함 |
| 현재 내장 Git/GitHub 13개 도구 | 첫 출시에서 제외 | 위험 구현은 차단. **Git 기반 팀 코드 협업과 각 PC의 소스 갱신은 필수 유지**, 기존 Git/공식 연동으로 실제 흐름 제공 |
| `fs_move_path`, `fs_delete_path` | 연기 | 파일 읽기·생성·수정만으로 핵심 흐름 충족. 파괴적 변경 검증 범위 축소 |
| `runtime_map_project`, `runtime_unmap_project`의 MCP 노출 | 포함(R4 확정) | 별도 mapping UI를 새로 만들지 않고 기존 두 도구를 재사용. 소유자·프로젝트·revision 경계 유지 |
| 자동 fleet 관리·자동 failover·독자 파일 동기화 플랫폼 | 연기 | **각 PC 설치·등록·인가·기본 Gateway/relay·멀티 노드 요청 전달은 첫 출시 필수** |
| OS 보안 설정 변경·권한 상승·방화벽/CA/WSL 자동 변경으로 호환성 확보 | 제외 | 일반 사용자 범위의 공식 adapter를 사용. 필요한 외부 prerequisite는 상태와 공식 준비 방법을 안내 |
| cloud 장애 중 신규 쓰기/실행, 오래된 권한 재사용 | Essentials에서 제거 | 권한 폐기 뒤 재허용과 상태 복잡성 방지 |
| 자체 OAuth issuer·token exchange 플랫폼·전역 token hook | 기본 계획에서 제외 | 실제 지원 공급자 계약을 먼저 확정. 보안 호환성 실패를 임의 토큰 수용으로 해결하지 않음 |
| Obsidian projection, vector memory, 새로운 memory DB, 두 번째 native MCP | 연기 | 기존 Business Supabase Continuity로 가치 제공 |
| 추가 fixture 서버·evidence boolean gate·동일 preview/CSP 반복 검증 | 중단 | 실제 제품 서버·실제 로그인·최종 사용자 흐름에 집중 |
| 기존 Personal/Business 코어의 전면 재작성, 과거 전체 단계 재수행 | 제외 | 확인된 자산 재사용, 변경 범위와 출시 위험에 필요한 검증만 수행 |

**제거의 구현 의미:** 화면이나 `tools/list`에서만 감추지 않는다. 제품 allowlist, dispatch, 공통 process dispatcher, import/dependency wiring, 운영 구성에서 고위험 경로가 실행되지 않아야 한다. 제외 모듈과 과거 시험 자료는 이력으로 남길 수 있지만 출시 경로에서 호출 가능하면 완료가 아니다.

## 7. 실제 남은 개발 — 다섯 작업 묶음

R1의 **6–10 개발일은 단일 노드 전제였으므로 전체 제품 일정으로 철회한다.** 필수 원격 transport·기기별 설치/업데이트와 실제 여러 기기 검증을 복원했고, R3에서 macOS·Windows·Linux를 필수로 확정했다. 전체 일정은 실제 인증·전송 재사용 경로와 세 OS의 파일/secret/설치 adapter 잔여 공수를 확인해 재산정한다. 기존 E0/E2 국소 추정도 당시 가정의 참고값이며 새 총 일정의 약속으로 사용하지 않는다.

| 순서 | 작업 | 예상 개발일 | 완료 기준 |
| --- | --- | --- | --- |
| E0 | 세 OS 어댑터 경계·안전 차단·권한 캐시/readiness/의존성 수정 | 기존 국소 추정 1–2, 재산정 필요 | 세 OS 최소 adapter 계약, mapping 진입점 결정, 기본 catalog와 host·위험 Git 조립 차단, denial 캐시 폐기, strict readiness, 관련 의존성·입력 제한 |
| E1 | 제품 Gateway·각 PC runtime·최소 authenticated outbound transport | 재산정 | 실제 여러 기기에서 node-bound 연결·요청·응답·process 후속 routing; 제외 도구 거절; mock/probe 없음; offline 상태 정확히 반환 |
| E2 | 실제 Business OAuth와 downstream 신원 연결 | 1–3 | 실제 계정 로그인 → `member_get_profile`/프로젝트 접근 성공; wrong issuer/resource/client/expired/revoked/다른 조직 거절 |
| E3 | macOS·Windows·Linux 파일/secret/설치·등록·mapping·업데이트·복구 | OS별 잔여 구현으로 재산정 | 세 OS 각각 일반 사용자 범위 설치, 기기 ID·권한 분리, 공식 backend, setup·Start/Stop/Doctor·upgrade/rollback·revoke/uninstall, 코드와 문맥 협업 |
| E4 | 세 OS 실제 멀티 디바이스 RC·출시 전환 패키지 | 실기기 접근 조건 확인 후 산정 | 두 멤버·세 실제 기기에 세 OS를 배치한 E2E, 각 OS 파일/secret/Docker 효과·DB 권한·최종 commit CI·rollback·release notes |

E2의 호환성 확인은 첫날부터 E0/E1과 병렬로 수행한다. 같은 날 실제 runtime transport 재사용 경로와 세 OS의 버전/아키텍처·prerequisite·실기기 접근 조건도 확인해 남은 공수를 정한다. OS 포함 여부는 확정된 요구이며, 실제 검증 환경과 완료 여부를 꾸며내지 않는다.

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
- `platform/runtime-platform.mjs`의 metadata/path-shape 함수를 공통 경계로 사용한다. 이 함수는 OS/경로 형태만 다루며 filesystem·ACL·file effect·readiness를 보증하지 않는다. legacy POSIX mapping은 유지하고 Windows mapping에는 내부 platform metadata가 필요하다.
- `platform/container-user.mjs`의 엄격한 숫자 UID:GID 검사를 create 전과 inspect 판정에 재사용한다. Windows/Linux 실행을 켜기 전에 별도의 engine/mount/state 검증을 완성한다.
- 로컬 state/file effect, SecretStore, ContainerBackend, UserLifecycle의 작은 계약을 기존 모듈에 주입한다. macOS donor를 재사용하고 OS별 native helper를 release build에서 고정한다. 범용 plugin loader나 독자 암호/원격 실행 플랫폼을 만들지 않는다.
- 새 공통 기반 테스트만 macOS/Windows/Linux CI matrix에서 실행한다. macOS 전용 기존 전체 suite를 Windows/Linux에 그대로 돌리거나 순수 테스트를 native effect 증거로 계산하지 않는다.

## 8. 최소 충분 검증과 출시 조건

다음 6개 게이트만 출시 결정을 통제한다. 아래 각 범주에서 거절되어야 할 입력·권한 사례(negative tests)를 포함하며, 계약 문자열 검사만으로 효과 검증을 대신하지 않는다.

| 게이트 | 필수 증거 |
| --- | --- |
| G1 실제 인증 | 서로 다른 두 멤버의 Biz OAuth, issuer/resource/client/만료 검사, session·조직·프로젝트·PRIVATE 인가, 각 runtime 연결 신원·downstream identity 결속 |
| G2 노출·권한 경계 | 최종 확정한 catalog와 실제 handler 일치; 제외 도구 직접 호출 거절; 허용→거절→장애 캐시 재허용 없음; 타인 PERSONAL_NODE와 process 접근 거절; 같은 사용자의 복수 기기 명시 선택 |
| G3 파일 무결성 | 잘못된 SHA는 원본 보존; 경로 탈출·symlink·부적격 profile 거절; 성공과 UNCERTAIN 구분 |
| G4 격리 실행·전달 | 실제 대상 PC에서만 Docker 실행, network none·mount·credential·resource·timeout 경계, 출력/중단의 원래 node 결속, offline/revoked 시 차단, 응답 유실 뒤 자동 재실행 없음 |
| G5 팀·기기 간 완료 흐름 | macOS·Windows·Linux를 배치한 두 멤버·세 실제 컴퓨터에서 각자 설치·mapping, A1 수정/테스트→Git 전달/TEAM checkpoint→B1 갱신/후속 작업→A2 선택/재개 성공, PRIVATE 거절과 동시 revision 충돌 처리 |
| G6 설치·운영·릴리스 | 세 OS 각각 일반 사용자 설치·file/secret 효과·Doctor/Start/Stop·strict readiness, node 보존 upgrade/rollback, 해당 기기 revoke/uninstall, backup/restore, 최종 CI·DB 효과 검증·의존성 조치; 설치 전후 OS 설정의 불필요한 변경 없음 |

테스트 추가는 위 결함과 변경 경계를 검증하는 회귀로 제한한다. 기존 hosted CI가 일부 Docker/Postgres 시험을 contract 또는 `node --check`로 대체하므로, 최종 RC는 필요한 효과 시험을 실제 지원 환경에서 별도로 확인한다. 같은 소스에 대해 이유 없이 전체 과거 하네스를 반복하지 않는다.

최소 실기기 구성은 **멤버 A의 A1·A2와 멤버 B의 B1, 총 두 멤버·세 컴퓨터에 macOS·Windows·Linux를 배치**한다. 예: A1 macOS, A2 Windows, B1 Linux. 여러 기기에서 같은 projectId를 서로 다른 로컬 경로에 연결하고, 선택한 기기만 변경되는지와 다른 정상 기기의 독립 작업을 확인한다. A1 연결 끊김·기기 철회 후 새 요청 차단 및 A2/B1의 계속 사용도 확인한다. 기존 B-S5A/B 논리 참가자·동일 호스트 실험이나 세 OS의 순수 CI 테스트를 이 증거로 대체하지 않는다.

설치·제품 wiring·인가 수정·로컬 검증을 끝내고 구체적인 RC를 만든다. 운영 전환이나 기존 데이터 이관은 그 RC와 rollback을 확인할 수 있는 단계에서 수행한다. 이 계획 변경 자체는 PR merge·OAuth 설정 변경·유료 자원 생성·운영 cutover 승인이 아니다. 이미 승인된 개발·검증 작업의 반복 승인을 요구하는 근거로 사용하지 않는다.

E4/G6에서는 Essentials candidate의 변경과 #6–#9 누적 기반을 함께 확인하고, 보호된 main으로 통합하는 순서·필수 CI·최종 release commit을 확정한다. #9만 병합하거나 과거 stack의 PASS만 인용해 Essentials 출시 완료로 간주하지 않는다. 보호 규칙 우회나 강제 history 재작성은 사용하지 않는다.

기존 Continuity 데이터를 실제로 옮겨야 하는 전환에만 이미 구현한 migration/export/import를 사용한다. 새로운 파일럿을 시작하기 위해 불필요한 과거 데이터 이관 프로젝트를 만들지 않는다.

## 9. 이번 검토에서 실행한 확인

### R1/R2 소스 검토 기록 — 2026-12-12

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

R1/R2의 완료 상태는 **소스 검토 + 수정 개발계획 반영**이었다. 이때 발견한 HOST_USER·Git·cache·readiness·의존성 조치를 문서 변경으로 해결했다고 표시하지 않는다.

R2에서는 기존 node lifecycle·mapping·route·identity·relay probe·실기기 미검증 기록을 추가로 읽어 범위를 정정했다. 실제 다른 PC 설치·OAuth·relay·멀티 디바이스 E2E를 이번 문서 변경에서 수행하지 않았다. R1 단일 노드 제한과 그 전제의 6–10일 추정은 더 이상 현재 출시 기준이 아니다.

### R3 설계·기반 코드 — 2026-12-13

| 변경/검증 | 실제 상태 | 범위 제한 |
| --- | --- | --- |
| 세 OS 최소 변경 설계 | 현재 계획·README·기존 설계 안내·handoff에 반영 | Windows/Linux native adapter·실제 설치 완료가 아님 |
| OS/arch metadata와 node-local path shape | `runtime-platform.mjs` 구현, 기존 runtime router에 연결 | 경로 문자열을 해당 노드의 형식으로 검사하고 원문 보존. ACL/reparse/파일 효과·readiness 보증 없음 |
| non-root container user | `container-user.mjs` 구현, create 전과 inspect에 연결 | root·GID 0·누락/이름/잘못된 UID:GID 차단. 실제 Docker engine 시험 아님 |
| `npm run test:business:platform` | 검토 Linux / Node v24.24.0, exit 0; Node test runner 5개 PASS | OS/path 경계와 mock Docker. root·누락 identity에서는 Docker spawn 0회 확인 |
| 기존 `bs3a-runtime-routing-test.mjs` | exit 0 / PASS | 기존 소유권·노드 선택·mapping 회귀. 실제 network relay 시험 아님 |
| 세 OS portable CI | macOS·Windows·Linux matrix workflow 추가 | 실행 결과는 해당 commit의 CI에서 확인. 순수/common suite이며 native 효과·설치·실기기 E2E 대체 불가 |
| 문서/코드 검토 | diff whitespace 검사 및 독립 범위 일관성 검토 PASS | 최종 제품 보안 인증·운영 승인 의미가 아님 |

R3의 작은 보강 외 제품 통합·OAuth·원격 transport·세 OS native 효과·설치와 앞선 보안 조치는 계속 개발 대상이다. OS별 실제 검증 없이 identity의 macOS 제한이나 native helper 경계를 풀지 않았다.

### R4/E0 실제 구현 — 2026-12-13

| 변경 | 구현 및 검증 범위 |
| --- | --- |
| 출시용 MCP 조립 | `business-v11-server.mjs` → `essentials/application.mjs` → `mcp-server.mjs`. 23개 고정 catalog와 명시적 dispatcher. 제외 도구 직접 호출 거부. HOST_USER·semantic Git·move/delete service를 제품 조립에 포함하지 않음 |
| 안전 파일 재사용 | 기존 서비스의 8개 공통 메서드를 `BusinessSafeFileService`로 분리. legacy broad service는 상속해 기존 계약 유지. 제품에는 Create/Replace/Mkdir helper 6개 설정만 전달 |
| 권한 cache | 명시 거절·잘못된 응답·invalidate 뒤 캐시 및 늦게 도착한 allow 무효화. Essentials는 `requireFresh:true`; outage에서 신규 작업 거절 |
| 실제 OAuth 수신 경계 | jose 서명, issuer, 단일 exact resource audience, client allowlist, 만료·발급시각, subject/session UUID, authenticated/non-anonymous 확인. 매 요청 active-session/member RPC. synthetic `resource` claim은 요구하지 않음 |
| 사용자 RPC | 고정 same-project HTTPS/publishable key, 실제 사용자 bearer의 요청별 closure, 12개 RPC allowlist. redirect 거부, 요청/응답 크기 및 전체 deadline. 실제 token 발급 계약 확인은 아직 필요 |
| 신규 SQL | `bc_auth_session_context()`가 같은 사용자 auth.sessions + not_after + 기존 활성 멤버십 확인. authenticated만 execute; 외부 DB에는 미적용 |
| 런타임 수명·노드 | process manager는 앱 단위 1회 초기화. 요청별 ALS context, actor 고정, local PERSONAL_NODE fresh 승인·소유권·mapping. 다른 노드 자동 실행 금지. 기존 process ID의 후속 조회에 같은 manager 재사용 |
| 부팅·readiness | 일반 사용자, loopback endpoint 선점 후 runtime 초기화. 중복 기동이 기존 작업 정리를 먼저 수행하지 않음. 제품/version/instance/strict ready/fixture:false 확인. helper pin과 exec 초기화 없이 READY 금지 |
| 입력 제한 | 인증 후 SDK 진입. body 2 MiB, 원소 4,096, JSON depth 32, batch 거부, body deadline 10초, 동시 요청 32. SDK 두 제한 옵션도 명시. Host/Origin 검증 |
| 의존성 | SDK1.32.2/Zod4.6.7/jose6.3.1 및 관련 transitive 패치. 최신 실행 audit 0건 |
| 로컬 집중 검증 | Linux/Node24.24.0에서 Essentials **60/60 PASS**, 플랫폼 **5/5 PASS**, 기존 safe-file 계약·ops 계약 PASS. 실제 HTTP MCP와 실제 서명 테스트 JWT 사용; Supabase·exec는 테스트 대역 |
| native/SQL 검증 구분 | 로컬 PostgreSQL test는 Docker 부재로 `SQL NOT_EXECUTED`. macOS degraded-continuity 시험은 Linux에 `/usr/bin/clang`이 없어 compile 진입에서 실패; native 결과로 계산하지 않음. CI는 세 OS common suite와 별도 Ubuntu PostgreSQL16 실제 migration job, 기존 macOS native 회귀를 수행 |

SEC-01/02는 **Essentials 연결에서 제외한 상태**이며 legacy 모듈 자체를 안전하다고 판정한 것이 아니다. SEC-03/REL-01/DEP-01은 위 코드 조치를 구현했다. AUTH-01은 수신 코드·테스트까지 구현했으며 **실제 Biz OAuth 발급/로그인/E2E는 미완료**다. R4 서버는 probe 성공 응답으로 미구현 기능을 대체하지 않는다.

현재 로컬 효과 adapter는 기존 macOS 경계만 연결한다. Windows/Linux에서는 공통 MCP/auth/continuity 코어를 시험할 수 있으나, 로컬 효과 설정은 `BUSINESS_NATIVE_ADAPTER_UNAVAILABLE`로 거절한다. 공통 CI 통과를 세 OS 제품 완성으로 계산하지 않는다. 실행은 [Essentials runtime 운영 메모](../ops/CHATAGENT_BUSINESS_ESSENTIALS_RUNTIME.md)를 따른다.

### 2026-12-13 한정 후속 구현 — E3의 독립 파일 조회 부분

사용자가 실제 Biz 로그인·기기 연결과 독립적인 Windows/Linux 사용자 범위 파일 조회 한 조각을 지정했다. `platform/file-read/`에 목록·정보·읽기·해시 전용 어댑터와 POSIX/Win32 native reader를 구현하고, 자체 합성 프로젝트의 공통 계약 14개를 세 OS 전용 CI로 검증한다. 실행 방법·상한·지원하지 않는 범위는 [독립 조회 어댑터 설명](../../scripts/business/v1.1/platform/file-read/README.md)에 고정한다. 정확한 커밋의 실행 증거는 `business-file-read-adapter.yml` CI를 기준으로 한다.

| 요구사항 | 이 조각의 처리 | 남은 조건 |
| --- | --- | --- |
| E3 사용자 범위 파일 조회 | 쓰기 helper 없이 4개 조회 계약, OS 파일 handle/descriptor 구현, 합성 파일 CI | 검증된 조합 외 OS/FS/아키텍처와 실제 사용자 기기 미검증 |
| 기존 macOS 호환·권한 경계 | 기존 제품 파일 서비스·local-runtime·mapping·인가 코드 미변경, 공통 반환 형태 유지 | 새 독립 모듈은 제품 runtime에 아직 미연결 |
| E3 파일 변경·상태·자격·설치 | 이번 조각에 포함하지 않음 | Windows/Linux CAS write·state·DPAPI/Secret Service·패키지 신뢰·설치 필요 |
| G1/G4/G5/G6 | 완료 상태로 올리지 않음 | 실제 OAuth, 인증된 기기 전달, 격리 실행, 2명/3대 실기기 및 설치·운영 검증 필요 |
| G3 파일 무결성 | 조회 계약의 부분 증거만 추가 | CAS 변경·UNCERTAIN·전체 경로 경계에 대한 출시 증거로 대체하지 않음 |

이번 검증은 정상 합성 파일과 일반 입력 오류만 다룬다. 실제 OAuth·자격증명·원격 기기·OS 설정·운영 배포·PR 병합, 내장 Git/범용 호스트 실행, 우회·취약점 재현은 수행 대상이 아니다. 기존 제한된 시험을 다시 실행하지 않도록 별도 `work/business-user-file-read-20261213` 브랜치와 해당 읽기 전용 CI만 사용한다. 기존 PR #10과 운영 소스의 실행 상태는 변경하지 않는다. 전체 제품의 Windows/Linux readiness는 계속 unavailable이다.

### 2026-12-13 한정 후속 구현 — E3 읽기 인터페이스 공통 계약

독립 조회 어댑터와 기존 제품의 네 `runtime.files` 메서드가 접속할 공통 계약을 `read-contract.mjs`로 분리한다. 별도 `runtime-read-bridge.mjs`는 세션 actor·고정 local node·fresh 프로젝트 권한·현재 local mapping을 확인한 뒤 호출별 registry를 만들어 독립 어댑터로 전달한다. 실제 `createEssentialsDispatcher()`와 native helper 사이의 연결은 자체 합성 runtime fixture에서만 검증한다. 기존 제품의 `application.mjs`, `local-runtime.mjs`, macOS 서비스 연결과 권한 코드에는 연결하거나 변경하지 않는다.

| 요구사항 | 이 조각에서 닫는 범위 | 계속 남는 범위 |
| --- | --- | --- |
| E3 읽기 공통 계약 | 목록·정보·읽기·해시의 method/tool 매핑, strict 입력·기본값·상한 공유; 기존 dispatcher의 실제 schema/envelope와 합성 연결 검증 | 실제 Windows/Linux 제품 활성화 및 설치 신뢰 |
| 안전한 미구성·미지원 | `UNCONFIGURED`와 `UNSUPPORTED`의 별도 오류, authority/helper 실행 전 종료; 불완전 설정은 구성 오류로 거절 | 지원하지 않는 OS/FS/architecture 조합과 실기기 검증 |
| 기존 권한 경계 | 고정 actor/node, 매 호출 fresh 프로젝트·노드·mapping 확인, 호출별 root 결속; cached lease·다른 backend fallback 없음 | 실제 Biz OAuth·멤버십·기기 연결의 E2E 증거 |
| 제품 readiness | 모든 bridge 상태에서 `ready:false`, `productRuntimeReady:false`; `CONFIGURED`는 설정 수락만 의미 | E1/E2/E3/E4 및 G1/G3/G4/G5/G6의 제품 출시 게이트 |

전용 세 OS CI는 동일 native helper build로 기존 14개 독립 조회 시험과 새 bridge 계약 13개, 합계 27개만 실행한다. 로컬 Linux x64 / Node v24.24.0에서 **27/27 PASS, 실패·skip 0**을 확인했다. 실제 제품 dispatcher가 사용하는 기존 Zod를 위해 CI에서 lockfile 설치를 수행하며 설치 스크립트는 실행하지 않는다. 상태·인가 callback은 합성 데이터이고 실제 인증/원격 접속의 증거가 아니다. 정확한 작업 커밋의 workflow 결과를 근거로 세 OS를 별도 판정하며 미실행 조합은 PASS로 계산하지 않는다.

이 조각은 실제 설치·OAuth·자격증명·원격 기기·ACL/OS/서비스 설정·배포·병합, 제외된 내장 Git/범용 host 실행, 001 제한 작업 및 우회·취약점 재현을 포함하지 않는다. 조회 bridge 검증 완료를 파일 변경·상태·비밀 저장·멀티 디바이스 제품 완료로 확대하지 않는다.

### 2026-12-13 한정 후속 구현 — E3 비민감 제품 로컬 상태 저장 계약

`platform/user-state/`에 기존 제품과 독립적인 설정·합성 작업 상태 저장소를 추가한다. 대상은 고정된 `settings.json`의 비민감 logLevel과 `task-state.json`의 합성 UUID·상태·진행 수뿐이며, 경로·본문·자유형 payload·멤버/기기 권한·실제 자격증명·시크릿은 schema에 없다. 기존 macOS identity/mapping/audit/process state와 제품 runtime은 그대로 유지한다.

| 요구사항 | 이 조각에서 닫는 범위 | 계속 남는 범위 |
| --- | --- | --- |
| 공식 사용자 디렉터리 계약 | Windows 현재 사용자 LocalAppData Known Folder, macOS user Application Support, Linux XDG config/state 분리·기본값·절대경로 override | 실제 설치 및 기존 제품 경로 통합·이행 |
| 비민감 제품 설정·합성 작업 저장 | 고정 schema 두 개, 각 16 KiB 상한, 읽기·저장·정상 갱신, 손상·미지원 버전 보존 | 실제 node/mapping/process 권한 상태 및 secret store |
| 재실행 후 복구 | 고정 worker WRITE 종료 후 별도 READ 프로세스에서 같은 합성 값 복구 | 전원 장애·비정상 종료 내구성, 다중 writer, 두 레코드 transaction, 실제 작업 재개 |
| 제품 준비 상태 | 모든 상태 `ready:false`, `productRuntimeReady:false`; `automaticTaskResume:false` | Windows/Linux 제품 활성화 및 E3 전체 출시 게이트 |

실제 OS 조회는 CI runner의 디렉터리 metadata만 반환하며 해당 위치에 파일 접근·저장을 하지 않는다. 실제 저장·복구는 자체 생성 임시 fixture로 분리한다. 기존 base 디렉터리의 권한을 바꾸거나 없는 플랫폼 base를 생성하지 않는다. 제품 소유 하위 경로만 명시 save로 생성하며, Windows DACL 신뢰를 POSIX mode로 대체하지 않는다.

로컬 Linux x64 / Node v24.24.0에서 한정 계약 **14/14 PASS, 실패·skip 0**을 확인했다. 새 `business-user-state-adapter.yml`과 `work/business-user-state-20261213` 브랜치에서 이 저장 suite만 세 OS로 실행한다. 정확한 commit의 hosted 결과를 확인하며 실제 사용자 PC 설치 검증으로 계산하지 않는다. 실행 방법과 미지원 범위는 [제품 로컬 상태 계약](../../scripts/business/v1.1/platform/user-state/README.md)에 고정한다.

이 조각은 실제 OAuth·기기 연결과 독립적이다. 다른 사용자/팀 파일·실제 자격증명·원격 기능·설치·OS/서비스 설정 변경·운영 활성화·배포·PR 병합, 앞서 제외한 기능과 001 제한 작업·우회·취약점 재현은 포함하지 않는다. E3 전체와 G1/G3/G4/G5/G6를 완료로 올리지 않는다.

### 2026-12-13 한정 후속 구현 — E3/G6 합성 패키지 설치 전 점검 계약

`platform/package-preflight/`에 제품과 독립적인 읽기 전용 점검기를 추가한다. 신뢰된 호출자가 패키지 밖에서 전달한 대상 OS·아키텍처·버전·manifest 원본 SHA-256을 기준으로, 고정 `manifest.json`과 선언된 합성 산출물의 목록·크기·SHA-256을 검증한다. 기대 해시를 검사 대상 디렉터리에서 다시 계산해 기준으로 삼지 않는다. 현재 Node 프로세스의 OS/아키텍처와 다른 기대 대상은 파일 검사 전에 차단한다. 버전은 정확히 일치해야 하는 명시 label이며 기존 package.json이나 runtime 버전을 추정 사용하지 않는다.

| 요구사항 | 이 조각에서 닫는 범위 | 계속 남는 범위 |
| --- | --- | --- |
| 세 OS 공통 패키지 metadata | strict manifest/expected schema, 대상 OS·arch·version의 exact match, 미지원 schema 버전 구분 | 실제 제품 바이너리의 형식·아키텍처·지원 OS 버전 검증 |
| 합성 산출물 무결성 | 독립 manifest pin, bounded flat inventory, 파일별 bytes/SHA-256, 누락·추가 파일·불일치 거절 | 배포 출처·기대값 전달 신뢰·서명자 및 인증서 신뢰 |
| 설치 전 판정 | 정상 PASS·누락·버전 불일치·미구성을 구분; 미실행 단계 `NOT_CHECKED`, 검증 수치 `null` | 실제 installer 및 설치 후 제품 통합 |
| 설치/제품 준비 상태 | 모든 결과 `installationAllowed:false`, `installationEntry:null`, `installationGuidance:[]`, `ready:false`, `productRuntimeReady:false` | Windows owner/DACL/helper 위치 신뢰 및 E3/G6 전체 출시 게이트 |

Manifest는 16 KiB, 파일은 1–16개·각 1 MiB·합계 8 MiB 이하이며 portable flat basename만 허용한다. archive 추출·검사 대상 실행·설치 안내는 없다. `PASS`도 supplied reference와 선언·bytes의 일치만 뜻하며 `signingTrustEstablished:false`, `packageTrustVerified:false`를 유지한다. canonical/regular-file/handle 검사를 Windows ACL·서명·경로 경쟁 안전성의 증거로 계산하지 않는다.

로컬 Linux x64 / Node v24.24.0에서 한정 계약 **14/14 PASS, 실패·skip 0**을 확인했다. `work/business-package-preflight-20261213` 브랜치의 `business-package-preflight.yml`은 의존성 설치나 과거 suite 없이 이 테스트만 macOS·Windows·Ubuntu에서 실행한다. 실제 결과는 정확한 commit의 CI를 기준으로 한다. 6개 OS/arch 조합의 순수 metadata 검증은 해당 조합의 실행·실기기·설치 증거가 아니다. [점검 계약·미지원 범위](../../scripts/business/v1.1/platform/package-preflight/README.md)에 경계를 고정한다.

Windows의 실제 설치 신뢰는 계속 남는다. 선택한 패키지 형식에 맞는 publisher/signature 검증, 신뢰된 기준 manifest 전달, 사용자 범위 package/helper의 owner/DACL·경로 보호, 설치·갱신·rollback·제거 및 실제 제품 연결이 필요하다. 이번에는 해당 API 실행·서명 발급·실제 설치·ACL 변경을 하지 않는다. 실제 macOS/Windows/Linux 제품 통합·OAuth·원격 기기·배포·병합, 사용자/운영 파일, 이전 제외 기능과 001 제한 작업·우회·취약점 재현도 포함하지 않는다. 기존 macOS 제품 경로와 이전 file-read/user-state 계약은 유지하며 E3/G6 전체를 완료로 올리지 않는다.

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
- [R4 실제 제품 진입점](../../scripts/business/v1.1/business-v11-server.mjs), [Essentials 구현](../../scripts/business/v1.1/essentials/), [운영 메모](../ops/CHATAGENT_BUSINESS_ESSENTIALS_RUNTIME.md)
- [R3 플랫폼/경로 기반](../../scripts/business/v1.1/platform/runtime-platform.mjs), [집중 경로 테스트](../../scripts/business/v1.1/platform/runtime-platform.test.mjs)
- [컨테이너 사용자 검사](../../scripts/business/v1.1/platform/container-user.mjs), [Docker mock 회귀](../../scripts/business/v1.1/platform/container-user.test.mjs), [기존 실행 관리자 적용](../../scripts/business/business-exec.mjs)
- [세 OS common CI](../../.github/workflows/business-portable-foundation.yml): native/제품 E2E와 분리

### 확인한 공식 자료

- [MCP Authorization Security Considerations](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/security-considerations): 수신자 바인딩, HTTPS, PKCE, token passthrough 금지
- [Supabase OAuth token security](https://supabase.com/docs/guides/auth/oauth-server/token-security): 기본 token 예시와 OIDC scope/RLS 권한 구분
- [Custom Access Token Hook](https://supabase.com/docs/guides/auth/auth-hooks/custom-access-token-hook): 등록된 claims.client_id에만 exact MCP audience 적용. refresh에서도 같은 client 분기, 나머지 client claims 보존
- [Supabase sessions](https://supabase.com/docs/guides/auth/sessions): session_id와 auth.sessions 존재 검사. 별도 inactivity/time-box 정책은 실제 설정 확인 필요
- [MCP SDK validation memory advisory](https://github.com/modelcontextprotocol/typescript-sdk/security/advisories/GHSA-46jr-4wx8-v453): SDK 업데이트와 입력 원소·요청 크기 제한 병행
- [MCP SDK HTTP body/batch advisory](https://github.com/modelcontextprotocol/typescript-sdk/security/advisories/GHSA-f897-62hf-6gxq)
- [MCP SDK OAuth client advisory](https://github.com/modelcontextprotocol/typescript-sdk/security/advisories/GHSA-6qxp-vccf-f47h): OAuth client 사용 조건에 해당할 때 적용
- [Node path API](https://nodejs.org/api/path.html), [Node fs API](https://nodejs.org/api/fs.html): OS별 경로 해석과 Windows mode의 한계
- [Apple Keychain Services](https://developer.apple.com/documentation/security/keychain-services)
- [Windows DPAPI](https://learn.microsoft.com/en-us/windows/win32/api/dpapi/nf-dpapi-cryptprotectdata), [Windows file ACL](https://learn.microsoft.com/en-us/windows/win32/fileio/file-security-and-access-rights), [ReplaceFileW](https://learn.microsoft.com/en-us/windows/win32/api/winbase/nf-winbase-replacefilew)
- [Authenticode 개요](https://learn.microsoft.com/en-us/windows-hardware/drivers/install/authenticode), [WinVerifyTrust](https://learn.microsoft.com/en-us/windows/win32/api/wintrust/nf-wintrust-winverifytrust): hash 일치와 publisher/signature 신뢰를 구분. 이번 조각은 실제 trust API 실행·서명 발급을 포함하지 않으며 driver 전용 요구를 제품에 적용하지 않음
- [Secret Service](https://specifications.freedesktop.org/secret-service/latest/description.html), [XDG directories](https://specifications.freedesktop.org/basedir/latest/), [Linux openat2](https://man7.org/linux/man-pages/man2/openat2.2.html)
- [Docker Windows 설치·prerequisite](https://docs.docker.com/desktop/setup/install/windows-install/), [Docker rootless resource limits](https://docs.docker.com/engine/security/rootless/tips/)

**다음 작업은 실제 OAuth 발급 계약 확정·최소 authenticated outbound transport와 Windows/Linux adapter다.** R4의 단일 실제 MCP 조립을 재사용한다. 실제 public resource/client/callback 확인, same-project audience 발급·세션 RPC 적용을 검증한 뒤 기기별 인증된 요청 전달을 연결한다. Windows/Linux 파일·DPAPI/Secret Service·설치 및 2명/3대 실기기 E2E를 출시 필수로 유지한다. AUTH-01의 실환경 검증, E1/E2/E3/E4를 완료로 올리지 않는다. 새 fixture 플랫폼·범용 host 도구·fleet 관리로 범위를 넓히지 않는다.

### 2026-12-13 영속 DEV 복구 — E3/G6 선택적 바이너리 헤더 판별

원본 로컬 후보 `cbf6b14f63813d5b9c6bdeea020d097e0c271e52`와 이후 수명주기 후보는 확인한 저장 위치에서 복구되지 않았다. GitHub 보존 기준 `df60e29f86383ef37186f2280cb63eec42b635da` (tree `4aed1d1513a8cc55366ac2c7c1e1e526a3acf9b0`)를 Mac Studio의 별도 영속 DEV에 확보하고 `work/business-essentials-recovery-20261213`에서 재개한다. 과거 SHA나 원본 바이트 동일성을 주장하지 않는다.

| 복구 항목 | 새 구현·검증 상태 | 잔여 경계 |
| --- | --- | --- |
| 선택적 헤더 판별 | `binary-header.mjs`: thin little-endian Mach-O64, PE32+, little-endian ELF64; x64/arm64 | 헤더 분류만 지원. 실제 loader/ABI/OS 버전/서명/출처 신뢰 미검증 |
| 기존 패키지 계약 공존 | trusted config의 `binaryArtifact` 한 개, 동일 read-only handle의 최대 4 KiB prefix, 전체 manifest/target/inventory/size/hash 통과 이후 판별 | 기존 manifest v1·해시 report v1 유지; 명시적 헤더 report v2. 모든 설치/실행/신뢰/readiness 플래그 false |
| 검증 | Mac Studio darwin arm64 Node v24.21.0, 신규 `binary-preflight.test.mjs` 13/13 PASS, exit 0, fail/skip 0 | 기존 55개 시험 미재실행, Windows/Linux 새 후보 미검증, 전체 후보 공존 미검증 |

다음 복구는 선택적 읽기 수명주기 어댑터와 한정 연결 검증이다. 이후 제품 bootstrap 연결은 별도 구현으로 관리한다. E1/E2/E3/E4 및 G1/G3/G4/G5/G6 출시 게이트를 닫지 않는다. 기존 macOS 경로, 제품 운영 스위치, 권한, 실제 설치, OAuth, 기기, 배포·병합은 변경하지 않는다. `productRuntimeReady:false` 유지. 개발 작업은 영속 DEV에 commit하고 원격 선행 변경 확인 후 일반 push와 실제 원격 SHA 재조회를 통해 체크포인트를 보존한다.

### 2026-12-13 영속 DEV 복구 — E3 선택적 조회 수명주기

이전 원본이 확인되지 않은 `runtime-read-lifecycle.mjs`와 `runtime-read-bootstrap.fixture.test.mjs`를 보존 기준 `1a20d766c86bd49c936b8bfb47c7a123018eadcb`에서 새로 구현했다. 원본 SHA 동일성이나 이전 시험 결과의 승계를 주장하지 않는다.

- 실제 서버가 요구하는 initialize/close/forSession/getReadiness 인터페이스와 기존 읽기 bridge의 차이를 별도 얇은 wrapper로 보완. 구성 상태와 NEW/INITIALIZED/CLOSED를 분리하고 읽기 네 메서드만 노출한다. 초기화 전 및 종료 후 신규 세션·기존 세션의 읽기를 차단한다.
- Mac Studio darwin arm64 Node v24.21.0, 신규 fixture 2/2 PASS, exit 0, fail/cancel/skip 0. 메모리 정상 읽기·완료 후 종료, 실제 UNCONFIGURED bridge의 오류 및 권한 callback 0회를 확인했다.
- 실제 dispatcher를 사용하는 이전 후보와 달리 현재 DEV에는 lockfile Zod 4.6.7이 없고 기존 레포 설치본은 4.4.3이므로, 이번에는 직접 인터페이스 검증으로 한정했다. 의존성을 대체하거나 설치하지 않았다. native helper/dispatcher 연결 증거는 아직 없다. 정상 종료는 읽기 완료 후의 순서만 의미하며 동시 진행 중 작업의 drain/cancel 보장은 아니다.

[실제 실행 영수증](../verification/v1.1/E3_READ_LIFECYCLE_RECOVERY_20261213.json)을 소스와 함께 보존한다. 다음 단계는 구성된 실제 bridge와 기존 native read helper의 단일 합성 파일 정상 연결 검증이며, dispatcher 검증은 정확한 의존성 확보를 전제로 별도로 확인한다. 기존 테스트·제품 bootstrap·macOS 경로·OAuth·기기·설치·운영·권한은 변경하지 않는다. 제품 준비 및 모든 미완료 출시 게이트 유지: `productRuntimeReady:false`.
