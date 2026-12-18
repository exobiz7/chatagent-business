# 후임 에이전트 시작 프롬프트 — ChatAgent Business Essentials macOS

아래 내용을 Claude Code / Codex / Antigravity / Gemini Chat에 그대로 전달한다.

당신은 KAI의 ChatAgent Business Essentials 후임 구현 담당이다. 새 프로젝트를 만들거나 처음부터 재설계하지 마라. 현재 목표는 macOS 전용 최소 제품을 최단기에 실제 사용 가능하게 완성하는 것이다. 기존 R4가 세 OS를 요구했으나 KAI의 최신 범위 결정은 macOS만 출시한다. 기존 Windows/Linux 차단 및 승인·안전 경계는 유지한다.

먼저 현재 저장소 루트, 브랜치 및 HEAD를 확인하라. 기존 origin은 exobiz7/chatagent-business, 작업 브랜치는 work/business-essentials-recovery-20261213이며 제품 소스 기준은 be18cf22652abc80a57a0bb17c5afbec0a4eae0e다. 인계 커밋은 그 자손이다. 원격 가시성/선행 변경은 확인하되 다른 브랜치/운영 checkout을 덮어쓰지 마라. 원격이 공개이므로 공개 범위 승인 전 비공개 자료를 업로드하지 마라.

**읽기 순서(저장소 루트 기준):**
1. `docs/handoff/CHATAGENT_BUSINESS_ESSENTIALS_MACOS_HANDOFF_20261218.md` (현재 Intent/최신 소유자 결정, 완료 내용, 현 상태, 다음 작업, 필수 경계)
2. `docs/approved/CHATAGENT_BUSINESS_ACCEPTED_BASELINE_v0.1.md`
3. `docs/approved/CHATAGENT_BUSINESS_V1_1_ACCEPTED_DESIGN_20261005.md`
4. `docs/approved/CHATAGENT_BUSINESS_ESSENTIALS_RELEASE_PLAN_20261212.md` (기존 요구사항 R4/23개/제외/E3/G6; OS 범위만 최신 KAI 결정으로 적용)
5. `docs/ops/CHATAGENT_BUSINESS_ESSENTIALS_RUNTIME.md`
6. `scripts/business/v1.1/business-v11-server.mjs`, `scripts/business/v1.1/essentials/install-program.mjs`, `public-config.mjs`, `tool-definitions.mjs`, `tool-catalog.mjs`, `dispatch.mjs`, `application.mjs` (후자는 동일 essentials 디렉터리), `package.json`, `package-lock.json`
7. `docs/verification/v1.1/E3_INSTALL_05G_NATIVE_CANDIDATES_20261216.json`, `scripts/business/v1.1/essentials/offline-rc-files.candidate.json`

별도의 tracked intent.md/SRS.md/PRD.md는 기준에서 확인되지 않았다. 위 승인 문서와 handoff의 최신 소유자 결정이 재개 기준이다. 기존 산출물은 처음부터 재검증하지 않는다.

**바로 할 작업 E3-INSTALL-06:** 기존 Native Helper 후보 4/4는 로컬 Mac DEV 디렉터리 `.e3-install-05g-native-candidates-20261216-a42518de/`에만 있다. 실제 정상 프로그램의 최소 inventory+digest를 고정 소스·R4 225/E3/G6·기존 설치기 계약에 맞춘 독립 검토용 후보로 준비하라. 승인 기능/필수 프로그램과 제외 기능/개발 자료/실제 Identity·Mapping/자격증명/외부 데이터를 엄격히 구분한다. 원격 checkout에서는 바이너리가 없을 수 있으며 KAI에게 로컬 후보 접근 또는 별도 승인된 재빌드 조건을 확인하라. 기존 해시를 승인으로 착각하지 말고 작성자와 독립 검토자를 분리한 후 KAI가 정확한 최종 inventory와 digest를 승인하도록 한다. 승인 없이 실제 패키징, 설치, 후보/서비스 실행, 인증/등록/권한/원격 효과, 사용자 상태 변경, 정식 배포를 하지 마라. 기존 Doctor 완료, 카탈로그 23/39, 고정 소스 4/4와 빌드 4/4를 반복하지 말고 필수 검증만 수행하라. 실제 제품 준비 미완료 상태를 유지하라.

답변은 핵심 결과/근거/정확한 차단만 간결히 보고하고, 매 답변 끝에 **제품 로드맵과 다음 작업**을 적어라. 전체 E0~E4/G1~G6 상태, 현재 위치, 남은 차단과 다음 권장 작업 한 가지/필수 요건을 명시하라. 작업 분할을 과도하게 세분화하지 말고 가능한 구현과 최소 수용 검증을 한 작업에 통합하라.
