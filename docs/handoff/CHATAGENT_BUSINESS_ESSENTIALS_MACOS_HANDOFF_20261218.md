# ChatAgent Business Essentials — macOS 최소 출시 인계 (2026-12-18 KST)

## 1. 목적, 기준, 최신 소유자 결정
이 문서는 후임 Claude Code / Codex / Antigravity / Gemini Chat의 개발 재개용이다. 제품 요구의 대체 문서나 정상 설치 승인서는 아니다. 기존 Business Essentials의 사용자·팀 협업 기능을 실제 사용할 수 있도록 핵심 구현과 필수 수용 검증만 진행한다.
- 원래 승인된 출시계획 R4는 macOS·Windows·Linux를 포함한다. 이후 KAI는 본 작업에서 **macOS 전용 최소 출시**로 범위를 변경했다. Windows/Linux 출시 개발·실기기 검증은 범위 밖이다. 기존 차단을 제거하거나 관련 코드를 일괄 삭제하지 않는다.
- 첫 내부 RC: 기존 Mac Studio Apple Silicon/arm64, 확인 환경 macOS 27.2.1, 기존 설치 Node.js 사용. 후보 빌드 대상 27.2. Intel Mac·다른 OS 버전 지원은 미입증; 정식 지원표, 첫 팀 배포판의 Node 동봉 여부, 정식 버전 및 서명은 별도 결정.
- 승인 23개 도구와 필수 팀/기기 협업·인증·권한·파일 무결성·격리·Continuity 요구는 유지한다. 다중 기기·멤버 요구를 OS 범위 축소만으로 완화하지 않는다.
- 실제 권한 확대, HOST_USER·내장 Git/GitHub·Move/Delete·미승인 optional native read 기능의 출시 포함, 기존 사용자 상태/자격증명 접근, 원격 작업 수행, 서비스 변경, 설치/운영 배포는 별도 승인 전 금지. 개발용 Git의 안전한 체크포인트/Push와 제품 내 Git 기능은 별개다.
- 2026-12-16 KAI는 기존 Mac에서 신뢰된 clang/SDK로 제한된 직접 후보 빌드를 승인했다. OS 수준 sandbox를 사용하지 않는 예외는 그 빌드만 해당한다. 일반 제품 런타임의 실행 권한을 확장하지 않는다.

## 2. 재개 위치 및 SSOT (모든 경로는 Git 저장소 루트 기준)
- GitHub 기존 origin: exobiz7/chatagent-business. 복구 작업 브랜치: work/business-essentials-recovery-20261213.
- 고정 **제품 소스 기준**: be18cf22652abc80a57a0bb17c5afbec0a4eae0e. 후속 인계 문서 커밋은 그 자손이어야 한다. 현재 checkout/remote를 직접 확인하고 다른 작업 브랜치나 운영 checkout을 덮어쓰지 않는다.
- Intent/SRS/PRD: 이 기준의 tracked 경로 조사에서 독립된 `intent.md`, `SRS.md`, `PRD.md` 명칭은 확인하지 못했다. 아래 기존 승인 문서가 제품 요구/설계 근거이며, 이 인계 문서 1절이 더 최근의 macOS 범위 결정이다. 별도의 소유자 원본이 제공되면 함께 대조한다.
  1. `docs/approved/CHATAGENT_BUSINESS_ACCEPTED_BASELINE_v0.1.md`
  2. `docs/approved/CHATAGENT_BUSINESS_V1_1_ACCEPTED_DESIGN_20261005.md`
  3. `docs/approved/CHATAGENT_BUSINESS_ESSENTIALS_RELEASE_PLAN_20261212.md` — R4 92–96(승인 23), 156–196(설치/상태/OS 경계), 214–225(제외), 233–237(E0~E4), 271–276(G1~G6). OS 범위만 1절 최신 결정을 적용한다.
  4. `docs/ops/CHATAGENT_BUSINESS_ESSENTIALS_RUNTIME.md` — 기존 정상 런타임 운영 계약. 실제 실행은 아직 승인되지 않았다.
  5. `README.md`, `package.json`, `package-lock.json` — 저장소/제품 진입점 및 기존 의존성.
- 중요 구현 위치:
  - `scripts/business/v1.1/business-v11-server.mjs` (기존 CLI/제품 진입점)
  - `scripts/business/v1.1/essentials/public-config.mjs`, `local-startup-status.mjs`, `local-runtime-status.mjs`, `local-lifecycle-guard.mjs`, `setup-local-state.mjs` (같은 essentials 디렉터리)
  - `scripts/business/v1.1/essentials/tool-definitions.mjs`, `tool-catalog.mjs`, `dispatch.mjs`, `application.mjs`, `local-runtime.mjs`, `mcp-server.mjs`, `oauth-auth.mjs`, `control-plane.mjs` (승인 카탈로그/정상 조립/권한/연결; 변경 권한과 검토는 별개)
  - `scripts/business/v1.1/essentials/install-program.mjs` — create-only 프로그램 설치 계약, export `installEssentialsProgram({sourceDirectory, inventoryPath, inventorySha256, configurationPath})` (125행 기준). 운영 가능한 정상 inventory/digest는 아직 미승인.
  - `scripts/business/v1.1/essentials/offline-rc-files.candidate.json` — CANDIDATE_INCOMPLETE, 오프라인 진단 전용; 정상 제품 목록이 아님. packageAssemblyAllowed/installationAllowed/productRuntimeReady를 임의로 변경하지 않는다.
  - `scripts/business/v1.1/platform/package-preflight/README.md` 및 package-contract/binary-header/preflight 모듈 — 제한된 정적 계약; 실제 설치 합격 아님.
  - `ops/{Doctor,Start,Stop,Status,Backup,Restore}.command` — 기존 운영 진입점, 조회/검토만; 실행 승인 아님.
  - `docs/verification/v1.1/E3_INSTALL_05G_NATIVE_CANDIDATES_20261216.json` — E3-INSTALL-05G 빌드 정적 영수증의 비민감 인계본.

## 3. 완료한 제품 작업과 정확한 한계
| 제품 체크포인트 | 결론 |
|---|---|
| 3379991 | Offline Doctor 진입점. 완료 작업 재검증하지 않음. |
| 92785cc / d0af471 / 6124bdf | 읽기 전용 런타임 상태 판단·수명주기 안전 판단·불완전 로컬 setup 복구 안내. 실제 서비스 Start/Stop 인증은 아님. |
| 64998ce (E3-PKG-01A) | 순수 공개 설정/Doctor 조립 분리; 기존 집중 합성 검증 5/5 영수증 보존 (이번에 재실행하지 않음). |
| bc9ec90 (E3-PKG-01B1) | 승인 23개 정의 단일 원천, 기존 역사적 39개 export 보존, 메타데이터 제외 경계. 23/23 전체 목록 대조 반복 금지. |
| 0d687f2 (E3-PKG-01C1~C3) | 오프라인 진단 전용 선언 후보 보존. Reader 별도 필수 결함 없음, Zod 4.6.7 기존 pin/근거 한계 유지. 정상 목록/실행 가능 패키지 아님. |
| be18cf2 (E3-INSTALL-03) | 기존 사용자 상태/작업 레포와 버전별 프로그램 분리, 중첩 거부, 승인 inventory 및 외부 digest 결속, 신규 생성 전용, 기존 파일 비변경, 실패 후 자동 삭제/재시도 없음. 정적 검토까지; 경합/실제 설치/업데이트/rollback은 미입증. |
| E3-INSTALL-04 | R4/시험된 기존 카탈로그·Handler·Application·선언 의존성·Native Helper 근거의 한정 검토. 전체 도달/실행 경계 합격이나 독립 정상 목록 승인으로 확대 금지. |
| E3-INSTALL-05G | 필수 4 C 소스로 Mac 로컬 직접 후보 빌드 성공 4/4, compile exit 0, 소스 고정/전후 동일 4/4, Mach-O arm64/minOS/SDK 27.2 및 후보별 SHA-256 기록. 후보 실행 없음. 라이브 Keychain/파일 효과 미검증; 정식 서명·설치·배포 아님. |

2026-12-16 DEV 전용 바이너리 디렉터리(루트 상대): `.e3-install-05g-native-candidates-20261216-a42518de/`. 원본 영수증 `candidate-build-receipt.json`. 바이너리 4개와 원본 영수증은 **로컬 DEV 전용**으로 남기고 Git에 stage/push 하지 않는다. 이전 실패한 `.e3-install-05d-native-candidates-20261216-b7a42e09/`는 빈 디렉터리로 확인된 실패 증거이며 자동 삭제/재시도하지 않는다. 원격 clone에 바이너리가 없으면 소유자에게 기존 후보 접근을 확인한다. 다른 빌드에서 동일 digest를 가정하지 말고 새로운 검토/승인을 받는다. 과거 sandbox-exec 반복 진단을 재개하지 않는다.

## 4. 현재 상태 및 제품 로드맵
| 단계 | 상태 | 남은 필수 결과 |
|---|---|---|
| E0 | 완료 (구현 기반) | G2 최종 실사용 수용은 별개 |
| E3-1 | 진행 | 정상 macOS 프로그램 inventory + digest, 독립 검토 및 KAI 승인, 실제 설치 후보/최소 설치 검증 |
| E1/E2 | 차단 | 실제 Gateway/기기 인증 아웃바운드 및 Business OAuth, 신원 결속. 실데이터/권한 변경은 승인 후 |
| E3-2 | 대기 | 정상 기능, setup/mapping, Start/Stop/Doctor, 업데이트/rollback, revoke/uninstall, 상태·자격 보호 |
| E4 | 대기 | macOS 팀/기기 실제 통합 RC, 승인된 실제 E2E와 독립 검증 |
| G1~G6 | 차단/대기 | 인증, 노출·권한, 파일 무결성, 격리 실행, 팀·기기 협업, 설치 운영·릴리스; 정식 승인 후 출시 |

`productRuntimeReady:false`; NORMAL_PRODUCT_INVENTORY NOT_APPROVED; 실제 정상 설치·운영 준비·정식 릴리스 합격 없음. 기존 Windows/Linux 차단은 유지하되 이번 출시 범위에서 제외.

## 5. 바로 다음 작업 — E3-INSTALL-06
**정상 macOS 설치 후보의 최소 구성(비실행 검토용 inventory + digest)을 한 번만 준비한다.** 기준은 위 고정 소스, 정상 진입점/설치기 계약, R4 225, 승인 23 정의와 E3/G6, 위 4개 후보의 실제 기존 바이트와 검증 영수증이다. 이미 완료한 Doctor/카탈로그/파일 산정/과거 테스트를 반복하지 않는다.
1. 필수 정상 프로그램의 유효한 파일·런타임 의존성·Helper만 대상으로 하며, 개발/테스트 자료, 미승인 기능, 실제 Identity/Mapping 데이터 및 자격증명, 외부 사용자 작업 자료는 제외한다. 읽기 코드와 실제 상태 파일을 혼동하지 않는다. 진입/의존성 혼재가 남으면 정확한 첫 결함만 명시한다.
2. 기존 설치기의 외부 승인 목록/해시 계약을 재사용한다. 공용 package.json/lockfile/CI에 불필요한 변경을 하지 않는다. 검토 대상 목록과 digest는 독립 승인 근거이지 설치 승인 그 자체가 아니다.
3. 작성자와 독립 검토자 분리. 최종 정확한 목록 및 digest를 KAI가 승인해야 한다. 이 인계 문서는 그 승인을 부여하지 않는다. 실제 패키징·설치·서비스 실행·원격 호출·사용자 상태 접근은 명시 승인 전 수행하지 않는다.
4. 결과는 최소 검증과 명확한 다음 한 작업 중심으로 보고한다. 매 답변 끝에 “제품 로드맵과 다음 작업” (전체 E0~E4/G1~G6, 현재 상태, 다음 한 작업 및 닫으려는 필수 요건)을 유지한다.

## 6. 저장소 및 작업 운영
- 원격 가시성은 2026-12-18 조회에서 PUBLIC이었다. 공개 Push는 KAI의 명시적인 공개 범위 결정 및 비민감 대상 확인이 필요하다. 후보 바이너리/사용자 상태/자격증명을 공개하지 않는다.
- 정상 Git 커밋은 지정 파일만 stage, 기존 작업 및 remote 선행 변경 확인, 비강제 Push, 원격 SHA 재조회. force/merge/rebase/설정 변경/안전장치 비활성화 금지. 원격이 다른 작업을 포함하면 중단하고 보고한다.
- 이전 작업 결과를 신뢰 가능한 근거로 재사용한다. 상태 불일치/불명확·권한 차단은 우회하지 않는다. 불필요한 재검증·새 하네스·장황한 인계 반복을 피한다.
