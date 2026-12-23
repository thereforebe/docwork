# 편집기 모듈 회귀 검사

## 기준과 판정

- 확인: 2026-10-26 · Mac · Codex. 커밋 해시는 비공개 docwork-archive(공개 저장소 이전 전 이력) 기준이다. 최초 추가 검증 기준은 `03b60d2`이고, 공통 엔진의 직전 성공 근거 `c725268`(Studio suite·native/NAS 빌드)을 전체 앱 정상 기준으로 확대하지 않는다. 비교: `git diff --name-only 03b60d2 HEAD`, `git diff --name-only`, `git diff --cached --name-only`, `git status -s`. 후속 수정 기준 `73478da`: 시험 어댑터·위치를 추적하는 진단 전용 새 캐럿 표지·자판 표시 조건 대기를 보완하고 Node WASM 검사를 CI에 연결했다. 실제 문서 저장 형식·공유 엔진 제품 동작은 변경하지 않음.
- TEST-ID·기대 동작·누락은 TESTS.md가 원본이다. 로그·종료 코드·남은 작업은 agent-memory projects/docwork/worklog/editor-validation.md를 참조한다. 통과는 실제 실행한 경계에 한정하며 미실행·기존 실패가 있으면 전체 정상으로 판정하지 않는다.
- 아래 명령은 저장소 루트에서 실행한다. Docker 빌드는 공개 의존성 네트워크·캐시를 사용하며 live API는 호출하지 않는다. 로컬 검사·UI 검사는 가상 문서를 사용한다. 사용자 데이터가 없는 전용 시뮬레이터만 사용한다. 시험 실행 중 자원을 교체하지 않는다.

## 공통 엔진·Studio

- Downstream consumers: 공유 native host, macOS 앱, iPad 앱, NAS 웹 runtime.
- Dependency evidence: `editor/pipeline.mjs`의 lock 패치 적용 및 assets 생성, Dockerfile의 editor-tested → editor-native/editor-nas → runtime, `editor/native.mjs`의 HOST_FILES·targets. 재확인: `rg -n 'studioTests|assets|FROM editor|HOST_FILES|const targets' editor/pipeline.mjs editor/native.mjs Dockerfile`.
- Regression acceptance command: `docker build --target editor-tested .`, `docker build --target editor-native .`, `docker build --target editor-nas .`, `docker build --target studio-node-tests .`.
- Propagation rule: 엔진·패치·SDK·build 입력 변경 시 아래 공유 host·앱·NAS를 재검사. 문서 변경만 있으면 코드 검사는 생략 가능하나 이번 사용자 요청 검증은 별도 실행.
- Related test points: TEST-STUDIO-LOAD, TEST-STUDIO-INLINE, TEST-STUDIO-CELL, TEST-STUDIO-NESTED, TEST-STUDIO-FIND, TEST-STUDIO-NODE-FORMAT, TEST-EDITOR-RUST, TEST-HANCOM-NUMRESTART, TEST-HANCOM-D2EDIT, TEST-HANCOM-E1EDIT, TEST-HANCOM-E2PAGES, TEST-HANCOM-K2-MASTERTAIL, TEST-HANCOM-H-SUBST, TEST-HANCOM-HMK-TTF, TEST-HANCOM-BLOCK-WIDTHS, TEST-HANCOM-HFT-WIDTHS, TEST-HANCOM-H-ELLIPSIS, TEST-HANCOM-H-MIDDOT, TEST-STUDIO-SDK-GATE, TEST-PATCH-INVENTORY, TEST-PATCH-DOCKER, TEST-CANVASKIT-COVERAGE-FALLBACK, TEST-EDIT-CELL-PASTE-OBJECT, TEST-EDIT-TAC-GROW, TEST-EQ-HYHWPEQ, TEST-HFT-SUBSTITUTE, TEST-HANCOM-AXIS1, TEST-HANCOM-B2DROP, TEST-HANCOM-BAND-ROW-SPLIT, TEST-HANCOM-C1, TEST-HANCOM-C2, TEST-HANCOM-C2RESTORE, TEST-HANCOM-C3, TEST-HANCOM-C4, TEST-HANCOM-C4PAGES, TEST-HANCOM-C5, TEST-HANCOM-C5PAGES, TEST-HANCOM-C6, TEST-HANCOM-GRID4HU, TEST-HANCOM-GRIDEDGE, TEST-HANCOM-H-ITALIC, TEST-HANCOM-H-REMAIN, TEST-HANCOM-LANDSCAPE-BLEED, TEST-HANCOM-NEWFACE, TEST-HANCOM-SUBSTPAINT, TEST-HANCOM-SUBSTWIDTH, TEST-HANCOM-TRACE-SUBST.
- 편집 세션 조판(`session_edited`·문단 `edited_in_session`)을 바꾸면 Rust lib 시험만으로 판정하지 않는다. lib 시험은 이 값을 켜고 꺼도 같은 수가 통과했다(2026-10-27). 고정 rhwp 표본 HWP를 열어 끝 문단에 글자를 넣은 직후·저장·다시 연 쪽 수를 수정 전후로 비교하고, 바뀐 표본은 원인을 확인한다(방법·수치: 검증 문서 5.17). 한글과의 일치는 Windows 실측으로만 판정한다. 문서 단위 편집 표지 지점을 좁힐 때는 표·문단 자체 편집(D2, `touched_in_session`)과 편집 위치(E, `session_edit_reaches`) 중 근거에 맞는 쪽을 쓰고, 지점만 바꾸면 다른 지점과의 조합으로 새 불일치가 생길 수 있어(5.20 pr-149) 표본 전체를 다시 돈다.
- 조판 규칙(빈 문단 숨김·쪽 넘김 관문 등)을 바꾸면 sweep 쪽 수만으로 판정하지 않는다. 쪽 수가 같아도 쪽 경계가 움직일 수 있다(E2 수정 전 B-1 한 쪽 짧고 B-2 한 쪽 김, 5.29). 바꾼 규칙이 실제로 발동한 표본을 임시 계측으로 세고, 그 표본은 규칙을 켜고 끈 쪽별 항목(쪽 첫 항목)을 비교한다. 한글 참조가 있는 문서는 쪽별 본문과 root 문단 단위로 대조한다.

- 글꼴 폭 표·대체 글꼴·그리기 합성을 바꾸면 Rust 시험만으로 판정하지 않는다. 한글 H 문서(`output/hancom2022-verify/reference-20261028-H/H2-H3-virtual-fonts.hwpx`)를 실제 앱으로 열어 `output/font-h-20261029/`의 `collect.cjs`→`summary.py`·`advance.py`·`table.py`·`compare_ab.py`로 수정 전후 이웃 글자 쌍·줄 시작·화면을 대조한다. 나빠진 쪽이 0이어야 한다(방법·수치: 검증 문서 5.27).
- 폭 표 밖 기호 블록 자료(`docwork_glyph_widths_data.rs`)는 손으로 고치지 않는다. 앱 글꼴 묶음(`local/hancom-fonts`)이 바뀌면 `tools/hancom_glyph_widths.py`로 다시 만들고, 정렬 시험과 H 문서 대조로 확인한다(5.30). HFT 폭 자료(`docwork_hft_widths_data.rs`)도 같다. HFT 변환 글꼴이나 J4 인쇄 폭이 바뀌면 `tools/hancom_hft_widths.py`로 다시 만들고, H 문서와 J1f·J10(`output/stage3-j-20261030/jcompare.py`)으로 대조한다(5.31).

## 공유 native host·macOS 앱

- Downstream consumers: macOS Electron, iPad WKWebView 어댑터.
- Dependency evidence: `editor/native.mjs`가 `packages/native-host/{index.html,host.js}`를 두 앱에 복사하며 `editor/cli.mjs`가 자원 일치 후 두 플랫폼 검사를 실행한다. 재확인: `rg -n 'HOST_FILES|const targets|check-native|electron' editor/native.mjs editor/cli.mjs`.
- Regression acceptance command: `node editor/cli.mjs check-native`, `npm run verify:local`(Python·Node·Swift·macOS/iPad Chromium·저장 왕복·Simulator 빌드 포함).
- Propagation rule: 공유 host 변경은 두 앱, macOS 전용 변경은 macOS 검사. 실패로 aggregate가 중단되면 뒤의 검사를 통과로 기록하지 않고 개별 실행한다.
- Related test points: TEST-EDITOR-ASSETS, TEST-MAC-APP, TEST-MAC-PACKAGE, TEST-IPAD-OPEN, TEST-IPAD-SAVE, TEST-IPAD-ROUNDTRIP, TEST-FONT-COLLECT, TEST-NATIVE-CLOSE, TEST-NATIVE-CLOSE-FINISH, TEST-NATIVE-DROP-OPEN, TEST-MAC-FS-PERMISSION, TEST-MAC-OPENED-FILE-SAVE, TEST-MAC-PDF-ORIENT, TEST-MEMO-BOX.
- 글꼴 수집 스크립트를 바꾸면 `collect-fonts-check.py`를 실행하고, 실제 묶음은 현재 WOFF2를 TTF로 풀어 새 스크립트로 다시 모은 목록을 기존 `manifest.json`과 face·별칭 단위로 비교한다. 의도한 차이 외 변화가 0이어야 한다. 압축(`compress-hancom-fonts.py`)을 바꾸거나 큰 글꼴을 더하면 H 문서 대조 추적에서 `canvaskitLocalSfntUnavailable`이 0인지 본다(FreeType WOFF2 30MiB 상한, 검증 문서 5.28).

## iPad 네이티브·WebKit

- Downstream consumers: 설치한 iPad 앱·파일 선택기·네이티브 북마크 경로.
- Dependency evidence: `apps/ipad/HwpEditor/host-adapter.js`의 WK 메시지와 `EditorViewController.swift`의 수신·파일 열기·저장, Xcode scheme의 EditorUITests target. 재확인: `rg -n 'reopen-recent|__notifySaved|UIDocumentPicker|recentBookmarks' apps/ipad/HwpEditor/host-adapter.js apps/ipad/HwpEditor/EditorViewController.swift`.
- Regression acceptance command: `HWP_SIMULATOR_UDID=<전용 ID> npm run test:ipad`; 실패 재현: 같은 명령에 `-- -only-testing:EditorUITests/EditorUITests/testHancomHardwareKeys`.
- Simulator 주의: 같은 xcodebuild의 `-test-iterations` 2회차 이후 typeKey 수정키가 앱 입력 기록에 도달하지 않는 실패를 관찰했다. 반복 회차를 제품 회귀 판정으로 사용하지 않으며, 별도 호출 전체 검사와 진단 입력 기록을 대조한다. 화면 자판이 없는 상태는 입력 동작 실패와 구분한다. 기대값·기본 포함은 유지하고 erase/영구 삭제로 복구하지 않는다.
- Propagation rule: 어댑터·Swift·입력·공유 엔진의 사용자 동작 변경은 WebKit UI 및 관련 실제 입력기/파일 공급자 검증. Chromium 성공은 이 경계를 면제하지 않는다.
- 진단 표지 회귀: `apps/ipad/Checks/harness-electron.cjs`는 Swift 진단 원문을 실제 DOM에서 실행하여 배치 이동·표지 교체·숨김을 단언한다(`verify:local` 포함). WebKit 접근성 반영은 아래 UI 검사로 별도 확인한다.
- Related test points: TEST-IPAD-INPUT, TEST-IPAD-TOUCH, TEST-IPAD-OPEN, TEST-IPAD-LIFECYCLE, TEST-IPAD-ROTATION, TEST-IPAD-SAVE, TEST-IPAD-TABLE, TEST-IPAD-KEYS, TEST-IPAD-RECENT.
- Unverified edge: 로컬 네이티브 bookmark 재시작·재열기·이동·읽기 거부는 새 UI 노드로 통과. 최종 전체 UI는 12/14 통과, 남은 2개는 자판 전제 실패다. 실제 삭제·외부 공급자·Magic Keyboard·수정키 안정성은 TESTS.md의 최신 결과를 따른다.

## NAS 로컬 runtime·저장

- Downstream consumers: NAS 웹 파일 저장·충돌·복원 API. 운영 NAS는 별도 사용자 승인을 받은 가상 문서의 편집·저장·충돌·복원만 직접 검사했으며 업무 파일은 범위 밖.
- Dependency evidence: Dockerfile builder/runtime의 편집기 산출물·Python 웹 복사, `checks/nas-smoke.py`의 실제 컨테이너 HTTP 요청. 재확인: `rg -n 'FROM|COPY --from|api/documents|If-Match' Dockerfile checks/nas-smoke.py`.
- Regression acceptance command: `docker build --target runtime --load -t docwork-web:validation-20261026 .`, `python3 checks/nas-smoke.py docwork-web:validation-20261026`.
- Propagation rule: 서버·공유 엔진·NAS build 변경 시 격리 컨테이너의 로그인·저장·412 충돌·복원 검사. 이는 NAS 브라우저 UI/배포·실제 데이터 검사를 대신하지 않는다.
- Related test points: TEST-NAS-STORAGE, TEST-NAS-LIVE, TEST-NAS-LIVE-CONFLICT-RESTORE, TEST-HWP-TRUNCATED, TEST-HWPX-LIMITS, TEST-BUDGET-CSV-SCOPE, TEST-RESEARCH-SAVE, TEST-RESEARCH-STALE, TEST-WEB-TRASH, TEST-WEB-INDEX-SUMMARY, TEST-WEB-AUTO-INDEX, TEST-WEB-BILL-AUTO, TEST-WEB-SEARCH-PAGE, TEST-WEB-LAW-WATCH, TEST-WEB-SEARCH-JUMP.
- 가상 컨테이너·볼륨은 기존 실행기가 복구용으로 보존하고 자체 컨테이너만 정지한다.
