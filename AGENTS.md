# 문서 작업 저장소 지침

지침 본문은 이 `AGENTS.md`에서만 관리한다.
공통 지침·메모리는 `agent-memory` 저장소의 원본을 따른다.
이 저장소는 공개 저장소다. 작업노트·운영 문서·비공개 운영 규칙은 agent-memory `projects/docwork/`에 있고, 세션 시작 문맥의 `Private project rules` 줄이 그 `AGENTS.md`를 가리킨다. 작업 전에 그 파일을 읽는다. 작업노트(`worklog/`)·운영 문서(`docs/`)는 그 폴더에서 고치고 agent-memory `publish.mjs`로 게시한다.

HWP·HWPX는 한컴오피스 한글 문서 형식이며 PDF 작업도 함께 다룬다.

## 업무자료와 도구의 구분

- 입력과 결과는 사용자가 지정한 외부 폴더 또는 Git 제외 폴더 `input/`, `private/`에 둔다.
- 실행 결과·진단·시험 출력·등록 백업은 `output/<주제>/`에 둔다.
- 실제 문서 내용, 토큰은 작업노트·커밋·보고서에 기록하지 않는다.
- 한컴 바이너리 분석·운영 기록은 이 저장소가 아니라 agent-memory `projects/docwork/`에 둔다.

## 경로와 이관

- `hwp-convert/`, `tools/HancomSecurityModule/`(Git 제외, 한컴 공식 배포처에서 받은 DLL을 두는 자리), `tests/`, `pyproject.toml`의 상대 배치를 유지한다.
- 한컴 레지스트리의 DLL 값은 등록 시 계산한 전체 경로다. 저장소 이관·새 PC 복제 후 다시 등록한다.

## Git 작업

- 작업마다 `main`에서 브랜치를 만들어 커밋하고 PR로 병합한다. 병합은 사용자가 한다.
- 변경 전에 status를 확인하고 깨끗하면 `main`에서 fetch 및 pull --ff-only를 수행한 뒤 브랜치를 만든다.
  미커밋 변경·충돌·다른 사람의 브랜치는 사용자에게 알리고 임의로 해결하지 않는다.
- PR 브랜치 push는 사용자 요청이나 작업 지시가 있을 때 한다. 병합이 곧 NAS 배포일 수 있다(비공개 운영 규칙 'NAS 웹앱 배포').
- 외부 기여자의 PR은 CI 실행에 승인이 필요하다(저장소 설정). 승인 전에 변경 내용, 특히 `.github/`·`Dockerfile`·스크립트 변경을 읽는다.
- 쓰기는 한 세션씩 한다. 다른 세션의 진행 중 줄이 있거나 소유가 불명확한 미커밋 변경이 있으면 추적 파일을 고치거나 커밋하지 않고 사용자에게 확인한다. 읽기와 `output/` 기록은 허용한다.

## 패치 스택 작업

- 공통 `agent-memory/AGENTS.md`의 Git 및 패치 스택 관리 원칙을 따른다. 프로젝트의 기준 원본·적용 순서는 `editor/upstream.lock.json`, SDK 보정은 `editor/patches/sdk/`가 원본이다.
- 절차·패치별 목적·의존성·정비 판단은 `docs/patch-stack.md`를 확인한다.
- 공유 스택 재구성은 동작 동일성 검증과 사용자 승인 뒤 반영한다.
- rhwp 원본 갱신에서 원본과 docwork 패치가 같은 기능·판정 자리에서 겹치면 한/글 2022와 더 부합하는 대안이 있는지 검토한다.
- 이관·패치 작업 중 시험이 실패하면 원인 분석부터 한다. 원본 최신판과 기존 스택 양쪽보다 나빠진 문서(쪽 수·넘침·폭)를 발견했을 때도 같다.

## 편집기 구조 유지

2026-11-10 리팩터링(`docs/editor-refactor-design.md`)으로 정한 구조다. 새 작업은 이 구조 안에서 하고, 구조를 바꾸려면 먼저 사용자에게 확인한다.

- 구성: rhwp 원본에 패치를 쌓은 공통 엔진 하나를 웹앱(`web/`)·macOS 앱(`apps/macos/`)·iPad 앱(`apps/ipad/`)이 함께 쓴다. 앱마다 엔진을 따로 고치지 않는다.
- rhwp 원본 수정은 모두 패치 파일로 한다. 빌드 스크립트 안의 문자열 치환으로 원본을 고치지 않는다(SDK 수정도 `editor/patches/sdk/`의 패치).
- 패치는 기능 하나에 파일 하나로 둔다. 새 기능을 기존 패치에 덧붙여 여러 목적이 섞인 큰 패치로 되돌리지 않는다. W10·S23 계열은 `rhwp-edit-<묶음>.patch`·`rhwp-edit-<묶음>-studio.patch` 이름을 쓰고, 맞는 묶음이 있으면 그 묶음을 고치며 없으면 새 패치를 스택 끝에 추가한다.
- 동작을 바꾸지 않는 패치 재구성(분리·순서 변경)은 변경 전후에 `node tools/patch-tree-digest.mjs --out <파일>` 결과가 같아야 한다.

## 반복 작업의 빌드 선택

- 화면·동작을 눈으로 확인하는 반복은 빠른 WASM(`npm run editor:native:fast`)으로 한다. Mac 앱은 `DOCWORK_ALLOW_FAST_WASM=1 npm start --prefix apps/macos`로 띄운다. Rust를 한 줄 고친 뒤 WASM 재빌드는 빠른 빌드 약 71초, release 약 720초다(확인 2026-11-12 · Mac, 웜 기준). 반복마다 release 빌드(`npm run editor:native`)를 돌리지 않는다.
- release(`npm run editor:native`·`npm run prepare:native`)는 커밋·push·배포·앱 설치 전에 한 번 돌린다.
- 빠른 빌드와 release는 LTO·opt-level·wasm-opt 같은 최적화 설정만 다르고 소스는 같다. 확인 결과를 보고할 때는 어느 빌드로 확인했는지 적는다.
- 설정 내용과 제약은 `editor/README.md`의 '빌드와 준비'를 따른다.

## 토큰 절약 작업 방식

판정 관문·사전 등록·검토 규칙은 줄이지 않는다.

- 작업노트 `## 현재 상태`의 진행 줄은 1,000자 안팎으로 둔다: 목표, 현재 지표, 다음 단계, 상세 기록 경로만 쓴다. 단위의 근거·관문 결과는 그 단위 폴더 `rules.md`·`results.md`에 쓰고 작업노트는 경로로 가리킨다. 끝난 단위의 경과는 `## 작업 기록`으로 옮긴다.
- 재조판 단위(진단 N/B → 관문 → 제품 Q → 재적용 → 오프로드 → final-local)의 스크립트는 `output/hancom-fidelity/comp/unitkit/new-unit.sh`(Mac 로컬, Git 제외 — 사용법은 파일 머리말)로 만든다. 손으로 sed·복사하지 않는다.
- 긴 출력(로그·원장·json)은 파일로 쓰고 필요한 줄만 `grep`·`head`로 본다. 같은 파일을 다시 읽지 않는다.

## 규칙과 강제 수단

에이전트가 되풀이한 실수는 지침보다 검사로 막는다. 사용자가 교정하면 실수를 고치고 이 표에 규칙을 더한다. 표에 있는데 막는 것이 없어 다시 생긴 실수는 같은 변경에서 검사·구조로 올린다. 실수가 생길 수 없게 되면 줄을 지운다.

| 규칙 | 강제 수단 |
|---|---|
| `main`에 직접 push하지 않는다 | GitHub ruleset(필수 검사 `test`) |
| 금지 경로·문서 형식을 추적하지 않는다 | `tools/audit_git_documents.py`(`.githooks/pre-commit`, CI `test`). 새 PC 복제 뒤 README대로 `core.hooksPath` 설치 |
| 커밋 작성자 이메일은 GitHub noreply 주소 | `.githooks/pre-commit` |
| 패치 파일·lock·`docs/patch-stack.md` 표를 함께 고친다 | `editor/tests/patch-stack.test.mjs`(CI `test`), 고정 원본 재적용·Studio 회귀(CI) |
| `.ps1`은 PowerShell 5.1·7에서 읽힌다 | CI `PowerShell syntax`(pwsh 7)·한글 `.ps1` BOM 검사(5.1) |
| 개인 정보·비공개 경로·설치 위치 절대 경로를 적지 않는다 | `editor/tests/repo-rules.test.mjs`(CI `test`, 문서만 바뀐 PR 포함) |
| verify-local과 CI macOS 작업은 같은 Electron 점검을 돈다 | `repo-rules.test.mjs` |
| 앱 시험은 깨끗한 native 빌드에 있는 표본만 연다 | `repo-rules.test.mjs`(`editor/pipeline.mjs`의 `samples` 목록과 대조) |
| iPad `EditorViewController` 새 기능은 역할별 확장에 둔다 | `repo-rules.test.mjs` 본체 줄 수 래칫(`IPAD_BASE_MAX_LINES`) |
| 두 앱의 서버 규칙(CSP·차단 경로·경로 해석·MIME)은 `packages/native-host/web-rules.json` 하나로 둔다 | 두 구현이 같은 JSON을 읽음, `apps/macos/test/server.test.js`·`apps/ipad/Checks/main.swift` |
| 두 앱의 호스트 페이지는 `packages/native-host/`에서 고친다(생성물 `apps/macos/static/`·`apps/ipad/web/` 아님) | `.gitignore`(커밋 불가), `npm run prepare:native`가 덮어씀 |
| 앱·문서의 rhwp 버전 표기는 lock의 `rhwpVersion`을 따른다(원본 갱신 때 `rhwpCommit`과 함께 고친다) | `editor/pipeline.mjs`가 원본 `Cargo.toml` 버전과 대조, `repo-rules.test.mjs`가 앱 표기와 대조 |
| 공개 문서가 가리키는 비공개 작업노트(`agent-memory projects/docwork/...`)의 파일·절은 실제로 있어야 한다. 옮기거나 지우면 가리키는 줄도 고친다 | `repo-rules.test.mjs`(agent-memory checkout이 있는 기기에서만, `.githooks/pre-commit`이 돌림. 공개 CI는 건너뜀) |
| rhwp 엔진 트리의 cargo 시험은 `tools/engine_test.py`로만 돌린다. `docker run`을 손으로 쓰지 않는다 | 도구가 트리별 target 볼륨, 바뀐 소스의 수정 시각, 빠진 include 대상을 맡고 시험이 0개면 실패함(`tests/test_engine_test.py`, CI `test`) |
| 탐침은 `tools/hancom_layout_probe.sh` 하나로 돌린다(목록 파일·경로·RHWP_ 진단 변수는 환경 변수로) | 문서 × 경로만큼 줄이 없거나 읽힌 문서가 없으면 도구가 실패로 끝남(같은 시험) |
| 지름길 주석을 더하거나 빼면 `docs/shortcut-debt.md`의 그 파일 항목도 고친다. 줄 번호는 적지 않는다 | `repo-rules.test.mjs`가 파일별 표시 수를 대조 |
| Studio 시험 glob이 빈 목록이면 실패한다 | `editor/pipeline.mjs`의 `globSync` 검사 |
| 파일은 영구 삭제(`rm` 등)하지 않고 휴지통으로 옮긴다(`trash`) | 사용자 설정 PreToolUse 훅(Bash, 대안을 알리며 거부, Git 제외라 기기마다 넣음, 확인 2026-12-09 Mac) |
| output/ rhwp 사본의 지침 파일(약 3만 토큰)을 문맥에 싣지 않는다 | 로컬 `.claude/settings.json` `claudeMdExcludes`(`**/docwork/output/**/CLAUDE.md`·`AGENTS.md`, Git 제외라 기기마다 넣음, 확인 2026-12-09 Mac) |
| CI를 돌리는 push는 모아서 하고, 다음 push·새 PR은 앞 CI가 끝난 뒤에 한다 | 없음(판단): 같은 PR의 연속 실행은 CI `concurrency`(cancel-in-progress)가 앞 실행을 취소한다 |
| 회귀 시험은 수정 전 코드에서 실패하는 것을 확인한다 | 없음(판단): 커밋 메시지나 PR에 수정 전 실패를 적는다 |
| HWP·HWPX 저장 형식을 바꾸면 한/글 2022가 저장한 파일의 구조(스트림·요소 이름, 값 단위)와 대조한다. 우리 엔진으로 다시 읽은 결과는 근거가 아니다 | 없음(판단): CI에 한/글이 없다. 찾은 차이는 저장본 구조를 보는 회귀 시험으로 남긴다(예: 요약 스트림 이름 `\x05HwpSummaryInformation`) |
| 사전 등록 문턱은 등록 전에 지금 자료로 계산해, 두 예측을 가르고 닿을 수 있는 값인지 본다. 한/글 쪽 기대값은 한/글 파일에서 센다(엔진 값을 옮겨 적지 않음) | 없음(판단): 단위마다 지표가 달라 공통 검사로 만들지 못함 |
