# 시험 자산과 필수 검증점

확인 기준: 2026-10-26 · Mac · Codex. 최초 목록은 저장소 전체 시험 자산을 모듈 단위로 확인했다. iPadOS·Studio와 후속 실제 앱 통합 검증의 실행 범위·근거는 아래 항목에 기록한다. 시험 함수 수를 품질 지표로 삼지 않는다. 업무자료·진단 원문은 Git에 넣지 않는다.

## 실행 진입점과 자산

| 자산 | 수준 | 목적 | 실행 그룹·명령 | 실제/대체 경계·의존성 | 평가 |
|---|---|---|---|---|---|
| `tests/` Python 파서·웹 | unit, integration | rule protection | 기본: `.venv/bin/pytest -q` | 오프라인 fixture·ASGI | required |
| `editor/tests/`, `web/scripts/*.test.mjs` | unit, integration | rule protection | 기본: `npm test --prefix web` | manifest·패치·글꼴 계약, Node·로컬 자원 | required |
| `editor/patches/*studio.patch`의 `rhwp-studio/tests/` | unit, integration | regression protection | `docker build --target editor-tested .`, Node WASM: `docker build --target studio-node-tests .` | 고정 원본·패치 전체 적용, Node·실제 WASM. 화면/폰트 준비 경계 일부 대체 | required |
| `apps/macos/test/` | unit, integration | rule protection | 기본: `npm test --prefix apps/macos` | 실제 로컬 서버·가상 파일, Node | required |
| `apps/ipad/Checks/` Swift·Node | unit, integration | rule protection, regression protection | 로컬: `npm run verify:local` | 실제 경로·저장 규칙·서버, JS 호스트는 fake window | required |
| `apps/macos/scripts/*check.cjs`, `apps/ipad/Checks/*electron.cjs` | integration | regression protection | 로컬: `npm run verify:local` | 실제 Studio/WASM·Chromium. iPad 키보드·선택기 일부 대체 | required |
| `checks/ipad-ui/` | E2E | critical path, regression protection | 전용: `HWP_SIMULATOR_UDID=<ID> npm run test:ipad` | 실제 앱·WKWebView·로컬 서버·시뮬레이터, 가상 문서 | required |
| `checks/nas-smoke.py`, Rust toolchain 검사 | integration | specialized protection | CI: `.github/workflows/ci.yml` | Docker 격리 볼륨·실제 runtime/패치 엔진. 운영 NAS 아님 | required |

현재 자산 평가: required 8개 묶음, missing 0개 묶음, possibly duplicate 0개, possibly stale 0개. 이는 자동 검증의 충분성을 뜻하지 않으며 아래 누락 검증점과 구분한다. CI는 Node·Python·Docker 검사를 실행하지만 XCUITest는 별도 실행이다.

## iPadOS 필수 검증점

원 요구·기대 동작: [iPad 자동 검사 확대](apps/ipad/README.md#자동-검사-확대), [설계 위험·검증](docs/apps/ipad-design.md), 기존 결함·검증 이력(비공개: `agent-memory projects/docwork/worklog/editor-consolidation.md`). 범위·성공 기준은 이 원문을 따르며 아래는 입력과 실행 근거의 색인이다. 수준: E2E(명시한 Chromium 보완은 integration). 목적: critical path, regression protection.

UI 파일은 `checks/ipad-ui/EditorUITests.swift`, UI 명령은 위 `npm run test:ipad`에 `-- -only-testing:EditorUITests/EditorUITests/<노드>`를 붙인다. 실행 그룹은 전용 시뮬레이터다. 모든 `covered`는 실제 실행 종료 코드 0과 대응 단언을 확인한 범위만 뜻한다. 별도 수치 커버리지 기준은 현재 프로젝트에 없으며 측정하지 않았다.

| TEST-ID | 상태 | 대표 입력·관찰 | 시험 노드/파일·경계 | 근거 |
|---|---|---|---|---|
| TEST-IPAD-INPUT | covered | 한글 화면 자판 입력·Return·삭제·Undo/Redo 반복·새 입력 | `testKoreanSoftwareKeyboard`, `testUndoAfterKoreanSoftwareKeyboard`, `testTypingAfterReturnAndDelete`; 실제 화면 자판, undo/redo 단추는 네이티브 함수 직접 호출 | 최종 `run.CVzjUd` 종료 65 중 화면 한글 자판 부재로 1개 실패. 한글 Undo/Redo·Return/삭제는 통과. 후속 절 참조. 실기기 수동(2026-10-26 SideStore, iPadOS 27.2, IPA 20261026) I01·I03·I07 사용자 확인 완료. 자동 노드의 화면 자판 부재 실패는 Simulator 전제 문제로 남음 |
| TEST-IPAD-TOUCH | covered | 핀치 전후 배율, 줄 선택 뒤 삭제한 문자열의 SHA-256 | `testTouchZoomAndLineSelection`, `testTypingReplacesSelection`; 실제 시뮬레이터 터치 | 최종 `run.CVzjUd`에서 터치 선택 해시·배율과 선택 교체 통과. 최종 캐럿 집중 반복 근거는 후속 절 참조 |
| TEST-IPAD-OPEN | covered | 느린 첫 열기·최신 열기, 교체 취소 뒤 편집 본문·미저장 유지 | `testSlowOpenKeepsUIResponsiveAndLatestDocument`, `testOpenCancelKeepsDocument`; 실제 앱, 첫 읽기 지연만 시험 인자로 대체 | 최초 UI-20261026 종료 0. 추가 전체 실행·단독 대조의 최신 판정은 아래 추가 검증 항목 참조. 실기기 수동(2026-10-26 SideStore, iPadOS 27.2, IPA 20261026) F05~F07 사용자 확인 완료 |
| TEST-IPAD-LIFECYCLE | covered | 미저장 두 문단 → 설정 앱 → 복귀, 본문·미저장 유지 | `testBackgroundReturnKeepsUnsavedDocument`; 실제 앱·서버 | 최초 UI-20261026 종료 0. 추가 전체 실행·단독 대조의 최신 판정은 아래 추가 검증 항목 참조 |
| TEST-IPAD-ROTATION | covered | 세로→가로→세로, 추가 입력·메뉴 접근 | `testRotationKeepsEditingAndMenus`; 실제 앱·회전 | 최초 UI-20261026 종료 0. 추가 전체 실행·단독 대조의 최신 판정은 아래 추가 검증 항목 참조 |
| TEST-IPAD-SAVE | covered | 네이티브 저장 취소 뒤 추가 입력, 오래된 저장 완료 통지 | `testExportCancelKeepsUnsavedDocument`; UI는 실제 UIDocumentPicker. `apps/ipad/Checks/save-contract-electron.cjs`는 다운로드/통지로 선택기 대체 | 최종 `run.CVzjUd`에서 실제 선택기 취소 뒤 본문·미저장 유지 및 추가 입력 통과. 집중 반복 근거는 후속 절 참조. 실기기 수동(2026-10-26 SideStore, iPadOS 27.2, IPA 20261026) F01·F02·F07 사용자 확인 완료 |
| TEST-IPAD-ROUNDTRIP | covered | 가상 한글·영문 → HWP/HWPX 저장→재열기, 독립 파서 본문 비교 | `apps/ipad/Checks/save-contract-electron.cjs`; 실제 Studio·어댑터·Python 파서, 선택기 대체. 명령: `apps/macos/node_modules/.bin/electron apps/ipad/Checks/save-contract-electron.cjs` | 최초 `output/ipad-tests-20261026/save-delivery.log` 및 후속 `output/editor-validation-20261026/verify-local.log`·`save-roundtrip.json`, 종료 0. HWP·HWPX 모두 savedText/reopenedText=`왕복 roundtrip`·clean=true. 실기기 수동(2026-10-26 SideStore, iPadOS 27.2, IPA 20261026) F01 HWP/HWPX 저장·재열기 사용자 확인 완료. 기기 저장 파일의 독립 파서 대조는 파일 미수신으로 미실행 |
| TEST-IPAD-TABLE | covered | 표 셀 입력·문단·선택 교체와 인접 셀 보존 | `testTableCellEditingPreservesNeighbor`; 실제 표 만들기·셀 이동·선택 교체 | 최초 UI-20261026 종료 0. 추가 전체 실행·단독 대조의 최신 판정은 아래 추가 검증 항목 참조. 실기기 수동(2026-10-26 SideStore, iPadOS 27.2, IPA 20261026) I08 사용자 확인 완료 |
| TEST-IPAD-KEYS | covered | 한컴 문단 이동·겹글쇠 날짜 삽입 | `testHancomHardwareKeys`; 기대값 유지. 시뮬레이터 typeKey가 수정키를 누락하는 실행을 관찰 | 최종 `run.CVzjUd`에서 화면 자판 키를 누를 수 없어 실제 수정키 동작에 도달하지 못함. 인계의 앱 앞단 수정키 유실 근거·반복 한계는 후속 절 참조. 실기기 수동(2026-10-26 SideStore, iPadOS 27.2, IPA 20261026) I02~I06 사용자 확인 완료. 진단에 물리 키 한글 조합 입력 기록, webErrors 0. Simulator typeKey 수정키 유실은 자동화 한계로 남음. 2026-12-08부터 Mac 키 입력(`apps/ipad/scripts/test-ui-host-keys.sh`)으로 실행해 3회 반복 통과, 전체 명령에서는 건너뜀 |
| TEST-IPAD-RECENT | covered | 저장 파일 재열기·최근 항목 재열기·파일 누락 안내 | `apps/ipad/Checks/scripts.test.mjs`의 TEST-IPAD-RECENT; 이름 목록 갱신·알려진 이름 요청·미등록 이름 거부. 추가 `testRecentDocumentReopensAfterRestart`는 실제 URL 열기·bookmark 저장·앱 재시작·다른 문서에서 재열기·파일 이동·읽기 거부 안내와 이전 본문 보존을 실행 | 이번 전체 UI 3회에서 로컬 bookmark 재시작·재열기·이동·권한 거부 통과. 실제 삭제·외부 공급자 권한은 미검증. 실기기 수동(2026-10-26 SideStore, iPadOS 27.2, IPA 20261026) F03~F06(재시작·이름 변경/이동·실제 삭제·오프라인) 사용자 확인 완료. 외부 공급자(OneDrive 등)·공급자 권한 거부는 미검증. 2026-12-08: 중간 문서를 kps-ai에서 footnote-01로 바꿈 — kps-ai 직후 전환은 WebContent 크래시라 `testSwitchRightAfterLargeDocument`로 따로 둠(Intel Mac x86_64 시뮬레이터의 JavaScriptCore WASM JIT 결함으로 판단해 x86_64 시뮬레이터에서는 건너뜀, arm64 미확인) |

수명·회전·파일 경로는 실기기 성능을 재현하지 않는다. 최신 판정(2026-10-27)은 필수 검증점 10개 중 covered 10개, missing 0개다. INPUT·KEYS·RECENT는 SideStore 실기기 수동 I01~I08·F01~F07 사용자 확인으로 covered로 올렸다(결과표·저장 파일은 미제출). 아래 자동화 결과는 Simulator 근거로 유지한다. 최종 전체 UI는 12/14 통과했으며 INPUT·KEYS는 화면 자판 전제 실패가 남는다. TOUCH·SAVE는 최종 추적 표지로 통과했다. RECENT의 로컬 네이티브 경로는 추가 검사로 통과했고, 실제 삭제·외부 공급자 경계는 남는다.

HWP/HWPX 왕복의 현재 범위는 본문이며 모든 서식의 동일성을 보장하지 않는다. 네이티브 저장 완료·보안 범위 북마크와 Chromium 통지 대체를 같은 근거로 취급하지 않는다.

## Studio 필수 검증점

확인 2026-10-26 · Mac · Docker Node 24.21.0. 원 요구·위험은 기존 `canvas-view-load-reselection.test.ts`, `undo-nested-cell-merge-offset.test.ts`의 결함 설명을 따른다. 실행 코드는 `editor/upstream.lock.json`의 `studioPatches`에 있는 Studio 패치에 포함하며 고정 원본과 기존 패치 순서를 유지한다. 기존 소스 가드를 보존한다.

| TEST-ID | 상태 | 대표 입력·관찰 | 수준·목적·경계 | 시험 파일·근거 |
|---|---|---|---|---|
| TEST-STUDIO-LOAD | covered | resolve/metrics 대기 중 epoch 또는 session 교체는 재시도, 새 적재·폐기 뒤 이전 적재의 렌더러·쪽·완료 통지 반영 차단 | unit, regression protection. 실제 loadDocument 메서드를 기존 balanced extractor로 추출해 실행. DOM·렌더러·폰트 준비는 제어 가능한 Promise로 대체 | `tests/canvas-view-load-behavior.test.ts`, focused.log 종료 0. 재시도 continue를 return으로 바꾸면 실패(mutation-load.log) |
| TEST-STUDIO-INLINE | covered | 인라인 글상자 전후 본문에 한글·영문·emoji 입력, scalar 캐럿·Undo/Redo·Undo 뒤 새 입력의 redo 폐기, HWP/HWPX 재열기 후 본문·개체 길이 차이 유지 | integration, regression protection. 실제 WasmBridge·CommandHistory·InsertTextCommand·WASM, DOM 글꼴 초기화만 생략 | `tests/edit-history-wasm.test.ts` body, focused.log 종료 0. scalar 길이를 UTF-16 길이로 바꾸면 실패(mutation-inline.log) |
| TEST-STUDIO-CELL | covered | 표 셀 혼합 문자열 분할·병합·Undo/Redo, 캐럿과 이웃 셀 보존, 두 형식 재열기 본문 확인 | integration, regression protection. 실제 WASM으로 가상 표 생성·편집 | `tests/edit-history-wasm.test.ts` cell, focused.log 종료 0 |
| TEST-STUDIO-NESTED | covered | 바깥 셀 둘째 문단 안 중첩 표에서 혼합 문자열 분할·병합·Undo/Redo, 안쪽 캐럿·이웃 셀·저장 왕복 보존 | integration, regression protection. copyControl/pasteInternalInCell로 실제 중첩 표 생성, 외부 샘플 불필요 | `tests/edit-history-wasm.test.ts` nested, focused.log 종료 0. 병합 길이를 바깥 셀에서 읽으면 실패(mutation-nested.log) |

실행: 고정 패치 적용 이미지에서 `node --test tests/canvas-view-load-behavior.test.ts tests/edit-history-wasm.test.ts`. 새 검사 11개 통과, 제외 0개. 자식 runner는 기존 방식대로 `--experimental-transform-types`를 사용하며 실제 WASM이 없으면 실패한다. 원시 근거는 Git 제외 `output/studio-regression-20261026/`에 있다. mutation 검사는 임시 컨테이너에서 대표 결함만 주입했으며 제품 소스에는 반영하지 않았다.

실제 CanvasKit·개인 글꼴 공급·화면 배치·iPad 키보드 입력은 이번 검사 경계 밖이다. 전체 패치 적용·Studio suite·native/NAS 빌드가 통과했다. 수치 커버리지는 측정하지 않았다.

Studio 전체 검증: `docker build --target editor-tested -t docwork-studio-regression:expanded .`, 종료 0. 패치/호스트 가드 18개 통과, Studio 1,922개 통과·실패 0개·기존 pkg-node 의존 검사 2개 제외(`full-suite.log`). 새 검사에는 제외가 없다. 이어 `docker build --target editor-native .`와 `docker build --target editor-nas .` 모두 종료 0(`build-native.log`, `build-nas.log`), TypeScript·Vite 두 프로필 빌드 통과. 생성물은 컨테이너에만 두고 앱 자원을 교체하지 않았다.

## 패치 스택 검증점

확인 2026-11-03 · Mac. 기존 CI의 `editor/tests/*.test.mjs`에 포함한다. 전체 적용·통합 검증과 복구 절차는 [패치 스택 관리](docs/patch-stack.md), 실행 결과는 정비 기록(비공개: `agent-memory projects/docwork/worklog/patch-stack-maintenance.md`)을 따른다.

| TEST-ID | 상태 | 대표 입력·관찰 | 수준·목적·경계 | 시험 파일·근거 |
|---|---|---|---|---|
| TEST-PATCH-INVENTORY | covered | lock과 실제 `.patch` 파일 집합 일치, 중복 등록·동일 내용 금지, 원본 SHA 형식 | integration, rule protection. 의미 중복·기능 보존은 별도 재적용·회귀로 확인 | `editor/tests/patch-stack.test.mjs` |
| TEST-PATCH-DOCKER | covered | WASM 이전 Docker COPY 목록과 lock의 Rust 목록·순서 일치 | integration, build protection. 실제 컴파일을 대체하지 않음 | `editor/tests/patch-stack.test.mjs` |

## 한글 2022 보류 기능(C그룹) 검증점

확인 2026-10-27 · Mac · Docker `docwork-toolchain:dev`. 기준은 검증 문서 5.11·5.12(비공개: `agent-memory projects/docwork/docs/hancom2022-windows-verification.md`)의 한글 2022 참조 파일(Git 제외 `output/hancom2022-verify/reference-20261026/`). 저장소 시험은 참조 파일 없이 같은 XML 조각·가상 문서로 만든다. NUMRESTART·D2EDIT·C4PAGES·C5PAGES는 요청 D 결과(검증 문서 5.15·5.16, `reference-20261027/`·`reference-20261027-recheck/`)로 판정했다(5.17). E1EDIT는 요청 E 결과(5.18·5.19, `reference-20261027-E/`·`reference-20261028-E-recheck/`)로 판정했다(5.20, 확인 2026-10-28).

| TEST-ID | 상태 | 대표 입력·관찰 | 수준·목적·경계 | 시험 파일·근거 |
|---|---|---|---|---|
| TEST-HANCOM-C1 | covered | C1 머리·본문 조각(삽입·삭제·글자 모양 변경·새 문단). 표지 구간, 빨간 글자·밑줄·취소선·변경 막대, 모두 적용·모두 취소 결과가 한글 결과 문서와 같음, HWPX 왕복, HWP 저장 손실 보고, 검토 메뉴 스냅숏 실행 | unit·integration, rule protection. 실제 HWPX 파서·직렬화기·SVG 렌더. 변경 하나씩 적용·기록 켜고 편집·셀 안 변경은 범위 밖 | `src/document_core/commands/track_changes.rs` 6개, `rhwp-studio/tests/track-changes-review.test.ts` 2개 |
| TEST-HANCOM-C2 | covered | C2-2 settings.xml 가짜 암호 검증, 설정·변경·해제 시 다른 설정 보존, 열기 암호 패키지 안 왕복, 읽기 전용 명령 차단, 열기 전 [암호 확인]·취소 시 새 문서 해제 | unit, rule·security protection. 대화상자 DOM·실제 파일 열기 UI는 소스 가드 | `src/document_core/commands/write_password.rs` 4개, `rhwp-studio/tests/write-password-readonly.test.ts` 5개 |
| TEST-HANCOM-C4 | covered | 구역 VERTICAL·VERTICALALL의 HWP·HWPX 왕복, 첫 열이 오른쪽에서 시작하고 같은 열에서 아래로 진행, 눕힘·세움 영문 회전 | integration, rule protection. 한글 그림 대조(열·표 위치 1px 안쪽)는 수동 근거. 다쪽 쪽 나눔·편집 캐럿은 범위 밖 | `src/renderer/layout/vertical_section.rs` tests 2개 |
| TEST-HANCOM-C5 | covered | 줄 32.88pt·글자 14.17pt 격자, 격자 사용 문단은 칸 간격·줄 격자 간격, 격자 미사용 문단은 줄 높이+간격 | integration, rule protection. C5-2 8줄 칸 대조는 수동 근거. 편집으로 다시 나눈 줄·쪽 나눔 높이는 범위 밖 | `src/renderer/layout/vertical_section.rs` grid_tests 2개 |
| TEST-HANCOM-C6 | covered | 세로 셀 `가 나` 피치 1.5em(공백 0.5em), 양쪽 정렬 비마지막 열은 남는 길이를 공백 뒤(없으면 글자 사이)에 나누고 끝 공백은 자리로 세지 않음 | integration·unit, rule protection. C6·B6 A1 한글 좌표 대조는 수동 근거 | `src/renderer/layout/table_cell_content.rs` `vertical_cell_space_is_half_em`·`vertical_justify_spreads_free_length` |
| TEST-HANCOM-AXIS1 | covered | 머리가 구역·단 정의뿐인 한글 HWPX 첫 문단의 줄 시작값은 같은 문서 HWP와 같다(para-001 둘째 줄 66) | unit, regression protection. 수정 전 74≠66 실패 확인. C5-1 한글 대조는 수동 근거. #5961·#7190 통합 시험 31개 통과(임시 대상) | `src/model/paragraph/tests.rs` `hancom_hwpx_first_paragraph_with_only_section_and_column_heads_is_on_hwp5_axis` |
| TEST-HANCOM-B2DROP | covered | 장식 글상자 설명이 `사각형입니다.`인 HWP(한글 2022 새 장식과 같은 모양)를 다시 열면 CTRL_DATA 종류값으로 3줄 장식이다 | unit, regression protection. 수정 전 `None` 실패 확인. 한글 B2-2 HWP·HWPX 글자 좌표 일치는 수동 근거(검증 문서 5.13) | `src/document_core/commands/drop_cap.rs` `hwp_drop_cap_is_recognized_by_ctrl_data_alone`(edit 패치) |
| TEST-HANCOM-C2RESTORE | covered | 한글 C2-2 쓰기 암호 문서에서 새 암호를 넣었다 되돌리면 원래 salt·hash로 `fxwrite1`만 통과, 없던 문서는 없음, 형식 아닌 정보는 거부 | unit, security protection. Studio 저장 취소 경로는 소스 단언 | `write_password.rs` `write_password_info_restores_previous_hash`, Studio `tests/write-password-readonly.test.ts` |
| TEST-HANCOM-C3 | covered | 한글 C3-3 `settings.xml` 암호문이 배포 키로 풀려 `DistributeInfo`(hash·noPrint·noCopy)가 나오고 해제 암호로는 실패. 배포 표시 있는 암호 HWPX는 암호 없이 열리고 일반 문서로 바꾸면 manifest 암호화·`hpf:distribution`·`DistributeInfo` 없이 저장, 표시 없는 같은 암호 HWPX는 열기 실패(암호 문서) | unit·integration, rule·security protection. 수정 전(열기 분기 끔) 실패 확인. 실물 C3 8개는 CLI 수동 근거(검증 문서 5.13). 열린 동안 인쇄·복사 제한은 사용자 결정으로 적용하지 않음 | `src/parser/hwpx/mod.rs` `hancom_distribution_settings_decrypts_with_distribution_key`, `write_password.rs` `distribution_hwpx_opens_and_saves_as_plain_document` |
| TEST-HANCOM-NUMRESTART | covered | 문단 번호 4문단 중 셋째에서 [새 번호로 시작](시작 5) 뒤 HWP·HWPX 저장·다시 열기에도 1·2·5·6. 셋째·넷째는 새 번호 정의를, 앞 두 문단은 원래 정의를 참조. HWPX 원본 paraHead는 해당 수준 start만 바뀜 | integration·unit, regression protection. 수정 전(변환 끔) HWP 다시 열기 1·2·3·4 실패 확인. 한글 D5 구조 대조(HWPX 필드 일치, HWP 필드 값 일치·레코드 172/230바이트)는 수동 근거(검증 문서 5.17). [문단 번호 모양] 대화상자 경로는 범위 밖(미확인) | `src/document_core/commands/formatting.rs` `numbering_restart_survives_hwp_and_hwpx_save`·`para_head_start_changes_only_the_named_level`(edit 패치) |
| TEST-HANCOM-D2EDIT | covered | 편집 문서에서도 칸·구조를 편집하지 않은 표와 손대지 않은 TAC 문단은 저장 형상을 믿는다: 표 뒤 본문 입력은 표를 편집한 것이 아니고, 칸 글자 입력·행 추가는 편집이다 | unit, regression protection(판정 기준만). 한글 D2 세 표본 22·1·8쪽 유지와 rhwp 표본 624개 편집 실험(입력 직후≠다시 연 쪽 수 18→13)은 수동 근거(검증 문서 5.17). 1382000·1130000은 요청 E로 판정(TEST-HANCOM-E1EDIT) | `src/model/paragraph/tests.rs` `docwork_session_touch_tracks_cell_and_structure_edits`(edit 패치) |
| TEST-HANCOM-E1EDIT | covered | 편집 문서에서도 편집이 닿지 않은 앞 문단은 저장 조판을 쓴다(표 뒤 저장 vpos 전방 이동·문단 안 저장 쪽 경계·문단 기준 그림 이월). 1382000 끝 문단 입력 직후 39쪽 유지(끝 문단114는 39쪽), pr-149 1쪽·16758113 5쪽 유지 | integration, regression protection. 수정 전 1382000 입력 직후 40 실패 확인. 한글 E1 39→39→39·E2 18·19쪽 경계는 수동 근거(검증 문서 5.18~5.20), rhwp 표본 624개 실험(입력 직후≠다시 연 쪽 수 13→7, 악화 0)도 수동. 1130000(E2)은 TEST-HANCOM-E2PAGES로 이 시험에 더함(2026-10-29) | `src/renderer/layout/integration_tests.rs` `docwork_end_typing_keeps_stored_layout_before_edit`(edit 패치) |
| TEST-HANCOM-E2PAGES | covered | E2(1130000) 열기·끝 입력 직후 315쪽. 표 조각 뒤 빈 문단은 저장 줄이 현재 흐름 위치(한 줄 공차)면 숨기지 않고(pr-1674 같은 이전 좌표계 잔재는 종전대로 숨김), 앞 빈 문단과 저장 vpos가 같은 빈 문단이 넘치면 전진 없이 그 쪽에 둔다 | unit·integration, regression protection. 표본 시험은 수정 전 314 실패(sweep 수정 전 값), 표본이 없는 Docker에서는 건너뜀. 한글 F1 315쪽 root 문단 쪽 차이 0·부록 표 쪽별 행 수 일치, rhwp 표본 sweep E2 외 쪽 수 변화 0, 규칙 발동 20개 문서 쪽 첫 항목 불변은 수동 근거(검증 문서 5.29). F2 입력 직후 쪽 경계는 미대조 | `integration_tests.rs` `docwork_end_typing_keeps_stored_layout_before_edit`, `typeset/paragraph/empty.rs` `docwork_stored_empty_tests` 2개(edit 패치) |
| TEST-HANCOM-K2-MASTERTAIL | covered | 구역 끝(본문 뒤)에 저장된 바탕쪽 목록은 확장 바탕쪽이 아니어도(18번째 값 4·5) 고친 구역을 HWP로 저장·다시 열어도 남는다 | unit, regression protection. 종전에는 빠져 한글 2022가 저장본을 열지 못함(요청 K2 HWP5 5개). 5개 저장본 레코드 수·구역 끝 바탕쪽 수 원본 일치는 수동 근거(검증 문서 5.34). 한글 2022 재열기는 미확인 | `serializer/body_text.rs` `edited_section_keeps_tail_master_pages`(edit 패치) |
| TEST-HANCOM-GRID4HU | covered | 한/글 2022 4 HU 폭 모델: 글자 전진폭 `b`·`s` 정수 격자, 공백 `⌊u/2⌋`, 줄 폭은 모든 글자 오른쪽 끝 최댓값, 격자 폭·상자 폭의 HWPUNIT 왕복 손실 없음. 함초롬바탕 실측 문턱 176건 중 165건이 1 HU까지 일치(수정 전 16건), 나머지 11건(가나·기호 폭 표)은 목록 고정 | unit·integration, regression protection. 실제 줄 나눔 경로(`reflow_line_segs`). H 146쪽·sweep 633개·G3는 수동 근거(검증 문서 5.48) | `composer/tests.rs` `hancom_measured_line_fit_thresholds`, `text_measurement.rs` `hancom_grid_advance_matches_model_table`·`hancom_grid_advance_survives_hwpunit_truncation`, `line_breaking.rs` `fit_width_uses_rightmost_glyph_end_with_negative_spacing`·`grid_spacing_trim_keeps_whole_hwpunits`(grid 패치) |
| TEST-HANCOM-GRIDEDGE | covered | 4 HU 격자 경계: 묶음 빈칸(U+00A0)은 공백과 같은 `⌊u/2⌋` 폭(9·11pt·장평 95%, `use_font_space` run 포함), 폭 0·자간 상쇄(−100%) 결과는 정확히 0 | unit, regression protection. 수정 전 각 시험 실패 확인(변경별 되돌림). sweep 631개 쪽 수·항목 변화 0은 수동 근거(검증 문서 5.51). NBSP의 줄 나눔 금지는 줄 나눔이 따로 지키며 이 시험 범위 밖 | `text_measurement.rs` `nbsp_uses_space_grid_width`·`hancom_grid_zero_advance_is_exact`(grid 패치) |
| TEST-HANCOM-SUBSTWIDTH | covered | 한/글 2022가 다른 글꼴로 그리는 글자의 폭: TrueType 선언 휴먼명조(TTF 없음, HFT로 안 그림, 신뢰 표 아님, 글자 모양의 영문 슬롯도 휴먼명조)의 영문은 한컴바탕 폭(영문 슬롯이 Times New Roman이면 한글 슬롯 run 구두점은 종전 폭), HY TTF 13개의 빈 `grave`는 한컴바탕 폭. HFT run·TrueType 명시 선택·윤곽 있는 글꼴은 종전 폭 | unit, regression protection. H 146쪽 쌍 19,018→19,469·나빠진 쪽 0과 W1 jubo 열기 6쪽(한/글 2022 요청 P)은 수동 근거(검증 문서 5.49·5.50) | `text_measurement.rs` `hft_human_myeongjo_latin_uses_hancom_batang_widths`·`hy_empty_grave_uses_hancom_batang_width`(grid 패치) |
| TEST-HANCOM-SUBSTPAINT | covered | 한컴바탕으로 잰 글자(보충 블록 대체·휴먼명조 영문·HY 빈 `` ` ``)는 HFT 굵게 추가분이 없고(보충 블록 대체, 요청 N1b 가는한 굵게 2500u) textRun `hancomBatangChars`로 표시해 Studio가 한컴바탕으로 그린다. 한컴바탕이 공급되지 않으면 종전 대체 순서 | unit, regression protection. N1b 22행 개선·악화 0, H 한/글 한컴바탕 글자 940/940 그리기 일치·쌍 19,469 유지는 수동 근거(검증 문서 5.51). 한/글이 다른 글꼴로 그린 34글자는 미해결 | `text_measurement.rs` `hft_bold_extra_skips_hancom_batang_substitute`·`hancom_batang_paint_marks_only_batang_measured_chars`(grid 패치), Studio `host-font-provider.test.ts` `missing faces request…`(fonts-studio 패치) |
| TEST-HANCOM-NEWFACE | covered | 새로 등록하는 HFT 이름의 글꼴 종류는 한/글 2022가 언어 슬롯마다 고르는 종류(요청 H1 47이름, 그 밖 HFT 이름은 모든 슬롯 HFT)이고 HWP·HWPX 저장 뒤 다시 열어도 남는다. 기존 문서의 글꼴 종류는 바꾸지 않는다 | unit·integration, regression protection. 휴먼명조 굵게 10pt `f` 376·`漢` 1000 HU. 한/글 2022 재열기는 미확인(요청 Q2) | `model/style.rs` `new_hft_face_names_are_saved_as_hft`, `font_replace.rs` `new_hft_faces_take_hancom_slot_types_and_survive_save`(grid 패치) |
| TEST-HANCOM-C4PAGES | missing | 세로쓰기 다쪽: 한글 VERTICAL 3쪽(01~14 / 15~45 / 빈 쪽)·VERTICALALL 4쪽, 문단마다 한 열, 본문은 표 왼쪽부터 | 편집기 두 방향 3쪽(01~13 / 14~34 / 34~45)·두 열 넘침·표와 겹침. 줄 나눔·쪽 나눔이 가로쓰기 기준(검증 문서 5.17) | 없음(미구현) |
| TEST-HANCOM-C5PAGES | missing | 격자 다쪽: 한글 줄 격자 4쪽·줄+글자 격자 6쪽, 셋째 문단 20자 입력 뒤 줄+글자 격자만 3→4줄 | 편집기 두 격자 2쪽·본문이 쪽 아래로 넘침. 쪽 나눔·줄 나눔이 격자를 모름(검증 문서 5.17) | 없음(미구현) |
| TEST-HANCOM-H-SUBST | covered | 폭 표에 없는 첫 글꼴은 문서 대체 글꼴(substFont, 체인 다음 이름)로 재고 CanvasKit도 그 글꼴을 요청해 그린다. 첫 글꼴이 있으면 바뀌지 않음 | unit, regression protection. 수정 전 실패 확인. 한글 H 146쪽 실제 앱 대조(이웃 글자 쌍 72.8→80.5%, 줄 시작 146/146 유지)는 수동 근거(검증 문서 5.27) | `text_measurement.rs` `missing_face_measures_with_document_substitute`, Studio `host-font-provider.test.ts` `missing faces request the document substitute face…`(fonts 패치) |
| TEST-HANCOM-H-ELLIPSIS | covered | `…`는 반각으로 누르지 않고 글꼴 제 폭(바탕·굴림·HY중고딕 1em) | unit, regression protection. 수정 전 실패 확인. 한글 25 face 실측은 수동 근거(5.27) | `text_measurement.rs` `ellipsis_keeps_font_advance` |
| TEST-HANCOM-H-MIDDOT | covered | TTF 선언·대체 없는 HY중고딕·HY견고딕·HY견명조의 `·`는 전각(1024/1024) | unit, regression protection. 수정 전 실패 확인. 글꼴 파일 윤곽·한글 1.0em은 수동 근거(5.27) | `text_measurement.rs` `hy_gothic_myeongjo_middle_dot_is_full_width_when_trusted` |
| TEST-HANCOM-H-ITALIC | unverified | CanvasKit 기울임 합성 기울기 1/3(한글 12문단 Tm 0.333) | 자동 시험 없음. 86·88쪽 화면 대조만 수동 근거(5.27) | 없음 |
| TEST-HANCOM-TRACE-SUBST | unverified | CanvasKit 글꼴 결정 추적은 첫 이름 글꼴이 없으면 그리기와 같이 체인 다음 이름(문서 대체 글꼴)으로 `resolved`를 적는다 | 렌더러 단위 시험 틀 없음. H 146쪽 실제 앱 추적에서 없는 이름 10개가 Haansoft Batang으로 기록됨은 수동 근거(검증 문서 5.29) | 없음 |
| TEST-FONT-COLLECT | covered | 글꼴 수집: 한컴 공유 폴더 `Shared\TTF\{Hwp,All}`·HBATANG/HDOTUM 수집, 실제 글꼴이 한컴바탕 이름을 가지면 함초롬 별칭 제거(없으면 유지), 같은 이름 실제 TTF가 있으면 HFT 변환본·공유 사본 제외, 같은 HFT 이름의 굵게·기울임 변환본은 유지 | unit(합성 글꼴, Mac·Linux), regression protection: 239ddc7의 HFT 변형 45 face 누락을 수정 전 실패로 확인(검증 문서 5.28) | `apps/macos/scripts/collect-fonts-check.py` |
| TEST-HANCOM-H-REMAIN | missing | 굵게 Tr2 선 굵기·휴먼명조 라틴·줄을 넘기는 공백 앞 글자 자간 제외·장평+자간 조합·HFT 이름의 [글꼴에 어울리는 빈칸] 공백·KoPub | 미구현(5.27, 5.31). HFT Type3 폭은 TEST-HANCOM-HFT-WIDTHS, 폭 표 밖 기호는 TEST-HANCOM-BLOCK-WIDTHS로 옮김 | 없음 |
| TEST-HANCOM-HFT-WIDTHS | covered | 한글이 HFT로 그리는 슬롯은 HFT 폭(변환 TTF hmtx, 비례 한글 HFT 7개·한양견명조/견고딕은 요청 J4 인쇄 폭)을 쓰고, 굵게 추가 전진은 공백·호환 자모를 뺀 모든 글자에 붙는다. [글꼴에 어울리는 빈칸] 공백은 문서 대체 체인에서 그리는 글꼴 값이다 | unit, regression protection. H 16,948→19,018쌍·J10 1,752→1,845·J1f 15,408→17,111은 수동 근거(5.31). 자료는 `tools/hancom_hft_widths.py`로 다시 만든다 | `docwork_glyph_widths.rs` `hft_widths_follow_hancom2022_type3_output`, `text_measurement.rs` `hft_bold_extra_skips_compat_jamo`, `style_resolver.rs` `use_font_space_reads_the_document_substitute_space`(fonts 패치) |
| TEST-HANCOM-HMK-TTF | covered | 휴먼고딕·안상수체 3·팸체 3·샘체 3은 HFT·TTF 선언과 무관하게 돋움으로 대체하지 않는다(한글 2022는 같은 이름 HMK TTF로 그림) | unit, regression protection. 한글 H 실제 앱 대조(안상수체 40~43→147~149/159 등)·G3 자모 글꼴은 수동 근거(검증 문서 5.30). HMK 굵게 추가 전진은 미확인(요청 J3) | `docwork_glyph_widths.rs` `hancom2022_bundled_hmk_faces_are_not_redirected_to_dotum`(fonts 패치) |
| TEST-HANCOM-BLOCK-WIDTHS | covered | 폭 표 밖 기호 블록 글자는 대체되지 않은 TTF면 자기 hmtx 폭, 글자가 없거나 대체된 이름이면 한컴바탕 폭(Ω 742/1024). 자료는 정렬돼 이진 탐색이 맞다 | unit, regression protection. H 재대조 16,323→16,948쌍·나빠진 쪽 0은 수동 근거(5.30). 자료는 `tools/hancom_glyph_widths.py`로 다시 만든다 | `docwork_glyph_widths.rs` `data_is_sorted_for_binary_search`·`hancom2022_draws_block_glyphs_like_request_h` |

## 코드 리뷰 개선 검증점(2026-11-03)

원 요구·기대 동작: Codex 전체 리뷰 1~9와 개선계획(Git 제외 `output/rhwp-audit-20261103-01a19ce1/IMPROVEMENT-PLAN.md`), 결과는 작업노트(비공개: `agent-memory projects/docwork/worklog/editor-consolidation.md`). 모든 행은 수정 전 코드에서 같은 시험이 실패함을 확인했다(되돌림 대조).

| TEST-ID | 상태 | 대표 입력·관찰 | 수준·목적·경계 | 시험 파일·근거 |
|---|---|---|---|---|
| TEST-EDIT-CELL-PASTE-OBJECT | covered | 셀 `a[수식]b`의 1·2·3 위치에 두 문단(HTML·내부 클립보드) 붙여넣기: 수식이 원래 글자 사이에 남고 캐럿 (1,1), HWPX 재열기 같음. 수식 든 클립보드도 위치 유지(리뷰 8) | integration, regression protection. 실제 WASM API. `split_at`이 분할 글자 바로 앞 개체 칸(8 code unit)을 새 문단 몫으로 빼지 않던 원본 결함 포함(본문 붙여넣기·Enter 공통 경로) | `wasm_api/tests.rs` `cell_multi_paragraph_paste_keeps_inline_equation_in_place`(grid 패치), 셀 경로 논리 오프셋은 `rhwp-inline-object-delete.patch` |
| TEST-NATIVE-CLOSE | covered | 네이티브 닫기: 새 문서 교체가 끝난 뒤에만 `documentClosed` 1회, 미저장 확인 취소는 통지·오류 0, 실패는 오류 표시·통지 0(리뷰 1) | unit, regression protection. `host.js`를 SDK import만 바꿔 실행, 브라우저 전역은 모의 | `editor/tests/native-host-close.test.mjs` |
| TEST-RESEARCH-SAVE | covered | 논문 카드 판정·단계·사유·추출 저장 실패 시 마지막 확정값 복원·집계 불변, 저장 중 편집 잠금, 성공 시 서버 응답값만 확정(리뷰 2) | unit, regression protection. 모의 DOM·`deps.json` | `web/scripts/research-save.test.mjs` |
| TEST-BUDGET-CSV-SCOPE | covered | 예산 CSV 끝에 출처·단위, 일부 조회면 `전체 100건 중 1건`, 연결 실패 보관본이면 주의문(둘 다 가능), 쉼표 든 칸은 CSV 인용(리뷰 3) | integration, regression protection. ASGI·모의 `Public.budget` | `tests/test_public.py` `test_budget_csv_footer_marks_partial_and_stale` |
| TEST-RESEARCH-STALE | covered | PubMed 검색·조회, KCI, OpenAlex 보강, NTIS 결과 중 하나라도 보관본이면 그 요청의 `stale` 참, 다음 정상 요청에서 거짓. 화면: 논문 가져오기·보강 안내, 법안·R&D 경고(법안 limited와 함께)(리뷰 4) | unit·integration, regression protection. 기간 만료·외부 실패를 모의 fetch로 재현 | `tests/test_research.py` `test_import_and_enrich_report_stale_cache_per_request`, `tests/test_public.py` `test_rnd_reports_stale_cache`, `web/scripts/research-status.test.mjs` |
| TEST-HWP-TRUNCATED | covered | HWP 레코드 머리·확장 길이·본문 잘림, 홀수 PARA_TEXT, 잘린 제어 코드, 압축 본문 조기 종료는 `ParseError`(리뷰 6) | unit, regression protection. 공개 rhwp 표본 626개 새 거부 0·본문 같음은 수동 근거 | `tests/test_parsers.py` `test_truncated_hwp_records_are_parse_errors` 외 2개 |
| TEST-HWPX-LIMITS | covered | HWPX 항목 수 10,000·압축 해제 합계 256MiB 경계 정확, 선언 크기를 속여도 읽기 상한, 웹 업로드는 413(리뷰 7) | unit·integration, specialized protection | `tests/test_parsers.py` `test_hwpx_entry_and_size_limits_are_exact`·`test_hwpx_read_is_capped_even_if_declared_sizes_pass`, `tests/test_web.py` `test_hwpx_archive_limit_is_413` |
| TEST-STUDIO-SDK-GATE | covered | Studio 회귀 명령이 `npm/editor/tests/*.test.mjs`(SDK 전송 기능 목록 등)도 실행(리뷰 9) | unit, regression protection | `editor/tests/patch-stack.test.mjs` "Studio 회귀 명령은 SDK 시험도 실행하고 SDK 패치가 그 기대 목록을 맞춘다(리뷰 9)", `editor/upstream.lock.json` `studioTests` |

## 수동 점검 후속 검증점(2026-11-04)

원 요구: Mac·iPad·NAS 웹 수동 점검 결과(Git 제외 `output/editor-manual-20261103/RESULTS.md`)와 사용자 요청. 결과는 작업노트(비공개: `agent-memory projects/docwork/worklog/editor-consolidation.md`).

| TEST-ID | 상태 | 대표 입력·관찰 | 수준·목적·경계 | 시험 파일·근거 |
|---|---|---|---|---|
| TEST-MAC-FS-PERMISSION | partial | Electron 권한 확인의 `requestingOrigin`은 `http://127.0.0.1:<포트>/`(끝 `/`)라 앱 origin과 정확히 같지 않다. 앱 주소 판정으로 허용해야 파일 시스템 API 읽기·쓰기가 거부되지 않는다(예전 최근 문서의 브라우저 핸들이 쓴다) | unit, regression protection. 실제 저장 대화상자 왕복은 수동 확인 대상 | `apps/macos/test/server.test.js` "Electron 권한 확인의 끝 / 붙은 origin" |
| TEST-NATIVE-CLOSE-FINISH | partial | 닫기(앱 명령·Studio 메뉴)는 빈 문서로 바뀐 뒤 macOS는 창을 닫고 iPad는 '열린 문서 없음' 화면을 띄운다 | unit, regression protection. Studio 쪽 연결은 `rhwp-host-close-studio.patch`, 실제 화면은 수동 확인 대상 | `editor/tests/native-host-close.test.mjs` |
| TEST-MAC-OPENED-FILE-SAVE | covered | 열기·저장 대화상자를 앱이 띄우고 문서마다 자기 파일에만 쓴다: 두 폴더의 같은 이름 문서, 다른 이름으로 저장한 뒤의 저장, 취소·다른 창이 연 파일 거절, 새 문서로 바뀐 창. 쓰기는 임시 파일→바꿔 넣기다. 링크로 열었으면 실제 파일을 바꾸고 원본 권한(600 등)을 유지하며, 쓰기 실패면 원본을 그대로 둔다 | integration(실제 `main.js`, macOS 대화상자만 대역)·unit, regression protection. 실제 대화상자로 같은 이름의 두 문서 열기·저장, 다른 이름으로 저장, 취소는 2026-12-11 사용자 확인 | `apps/macos/scripts/file-dialog-check.cjs`, `apps/macos/test/host-save.test.js`·`app-state.test.js`, `editor/tests/native-host-close.test.mjs`, Studio `tests/host-file-save.test.ts` |
| TEST-MEMO-BOX | covered | 메모를 쪽 오른쪽에 붙은 상자에서 대화상자 없이 쓰고 고치고 댓글을 단다. 폭과 색은 문서의 메모 모양(없으면 한/글 기본값)을 따르고, 블록이 없으면 캐럿 낱말에 붙음(한/글 2022 실측). 다른 곳을 누르면 반영하고 캐럿은 누른 자리에 남으며, 쓰던 메모는 저장·내보내기에 들어가고 빈 메모는 남지 않는다. 모든 메모 지우기는 댓글까지 지우고 되돌릴 수 있다 | integration(실제 앱 페이지), regression protection. 댓글 상자의 모양은 한/글 화면과 대조하지 않음 | `apps/macos/scripts/memo-check.cjs`, Studio `tests/memo-word.test.ts` |
| TEST-NATIVE-DROP-OPEN | partial | 편집 화면에 끌어다 놓은 문서: macOS는 파일 경로로 새 창에 열고(Studio iframe의 File에서 `webUtils.getPathForFile`로 경로를 얻음, Electron CDP 확인), 경로가 없거나 iPad면 이 화면에 연다. 이 화면에 연 문서는 바로 저장·재시작 복구 기준에서 뺀다 | unit, regression protection. 실제 끌어다 놓기는 수동 확인 대상 | `editor/tests/native-host-close.test.mjs` '끌어다 놓은 문서' |
| TEST-EQ-HYHWPEQ | covered | 수식을 한글 2022처럼 HyhwpEQ 글리프로 그린다: 글리프 코드(PUA·ASCII 함수 이름·대문자 전단 0.333)와 20pt 글자 원점이 요청 R1 한글 2022 PDF와 0.07em 안 | unit, regression protection(독립 기준: 한글 2022 PDF) | rhwp `src/renderer/equation/hyhwpeq.rs` 시험, `svg_render.rs` `hancom_2022_glyph_origins_20pt`(W13). 문서 단위 Mac 대조는 `output/eq-font-20261105/verify_eq_font.py`(검증 문서 5.54) |
| TEST-HFT-SUBSTITUTE | covered | HFT만 있는 휴먼명조의 TrueType 슬롯 한자는 함초롬바탕, 가나·원문자와 HFT 슬롯 `Ω`는 한컴바탕으로 재고 그리기 표시(요청 Q2) | unit, regression protection(독립 기준: 한글 2022 PDF) | rhwp `text_measurement.rs` `hancom2022_substitutes_hft_only_face_glyphs_like_request_q2`(W14). CanvasKit 실제 그림은 앱 수동 확인 대상 |
| TEST-HANCOM-BAND-ROW-SPLIT | covered | «쪽 경계에서 나눔» 표의 한 줄 선언 밴드 행이 이어지는 조각에서 쪽 끝(본문 아래 − 바깥 아래 여백 − 100HU)에서 잘리고 남은 선언 높이를 다음 쪽에 잇는다. 첫 줄(줄 간격 포함)과 안 여백이 안 들면 통째로 넘기고 본문 아래로 넘쳐 그리지 않는다(2026-11-12 긴 표 요청) | unit, regression protection(독립 기준: 한글 2022 PDF) | rhwp `integration_tests.rs` `docwork_rowbreak_single_line_band_row_splits_at_page_end`(W20, 합성 가로 표). 요청 문서 대조(가로 A4 14행 표 5쪽)는 쪽별 행 높이 ±14 HU·조각 아래 끝 0.25px. W21 위에서 빈 행으로 좁힌 판과 비교하면 표본 3개(편람 hwpx, issue6035 cgmp, issue6764 cbta)만 다르고 쪽 수는 같다. cgmp 42쪽 끝은 이 판이 한/글 2020 PDF 41쪽 끝과 같고, 나머지 둘은 두 판 모두 한/글 쪽 끝과 달라 판정 못 함. 회귀 12묶음 실패 목록은 두 판이 같다(Windows 한/글 2022 기준으로 고르기로 한 사용자 결정, 2022 PDF가 없는 표본은 2020·2024 PDF로 대신함) |
| TEST-MAC-PDF-ORIENT | covered | macOS 'PDF로 내보내기'가 가로 쪽 문서를 가로 PDF 쪽(842×595pt)으로 저장하고 한컴 글꼴을 넣는다(2026-11-12) | integration | `apps/macos/scripts/menu-save-check.cjs` 3번(실제 preload·print.html·`exportPdf`, 저장 대화상자는 경로 대역). 실제 저장 대화상자 조작·쪽 방향이 섞인 문서는 미확인 |
| TEST-HANCOM-LANDSCAPE-BLEED | covered | 가로 «나눔» 표의 반복 머리행 이어지는 조각에서 쪽 끝에 걸친 행을 본문 아래로 넘쳐 그리지 않는다: 셀에 저장 쪽 경계가 있는 행은 그 경계에서 나누고, 측정 높이가 셀 저장 줄 끝을 넘지 않는 행은 흡수하지 않는다(2026-11-12 요청 7·8쪽) | unit, regression protection(독립 기준: 한글 2022 PDF) | rhwp `integration_tests.rs` `docwork_rowbreak_landscape_rows_stay_inside_body`(W21, 합성 가로 표, 수정 전 2쪽 5행 715.6px > 본문 699.2px로 실패 확인). 요청 문서는 한글 2022와 같은 11쪽·쪽별 행 높이 ±20 HU·모든 쪽 표 아래 ≤694px. 표본 변화 6개: 본문 넘침 쪽 1342000 85→36, cbta 37→4, issue5828 12→0, 편람 hwp 89→78·hwpx 102→94. 통합 핀 이동 5건(편람 hwpx 부록 74→77로 정본에서 멀어짐, hwp 부록 편차 −3→0, 1342000 413→417 정본 415의 쪽 번호 고정 핀 3건), 정본 쪽 수 대조는 실패 없음. 8쪽 나뉜 행 조각 높이는 14,144 HU(한글 15,530) |
| TEST-CANVASKIT-COVERAGE-FALLBACK | covered | CanvasKit 화면이 문서 글꼴·NotoSansKR·D2Coding 모두에 없는 글자(반각 ｢｣ U+FF62·FF63, ‧ U+2027)를 함초롬바탕으로 그리고, 그런 글자가 있는 textRun이면 호스트 글꼴로 함초롬바탕을 요청한다(2026-11-12) | unit, integration | `rhwp-studio/tests/host-font-provider.test.ts` 'text beyond Hangul and Latin also requests the HCR Batang coverage fallback'(S35, 수정 전 실패 확인). 앱 화면은 Electron 캡처로 확인. PDF 출력 경로는 수정 전에도 정상 |

## NAS 웹앱 기능 검증점(2026-12-12)

원 요구: 사용자 요청 NAS 웹앱 기능 ①~⑤·⑧·⑨와 구현계획(Git 제외 작업 문서 `nas-webapp-impl-plan-1-5.md`). 모든 행은 기능 추가 전 코드에서 같은 시험이 실패함을 확인했다.

| TEST-ID | 상태 | 대표 입력·관찰 | 수준·목적·경계 | 시험 파일·근거 |
|---|---|---|---|---|
| TEST-WEB-TRASH | covered | 백업이 남았고 그 경로에 지금 파일이 없는 문서(앱에서 삭제·앱 밖에서 사라짐)만 최신순 목록, 항목은 삭제 시 만든 최신 백업. 그 백업으로 `If-None-Match: *` 복원하거나 밖에서 다시 만들면 목록에서 빠짐. 비로그인 401 | integration, regression protection. ASGI·가상 HWPX. 시작 화면·휴대폰 메뉴의 목록 표시·확인창은 수동 확인 대상 | `tests/test_web.py` `test_deleted_documents_list_only_files_now_missing`·`test_deleted_documents_leave_the_list_once_the_file_is_back` |
| TEST-WEB-INDEX-SUMMARY | covered | 상태별 건수·읽기 오류 사유 상위·마지막 전체 갱신(완료·중단, 유휴 큐는 기록 안 함, 재시작 시 진행 중 기록은 중단). 미색인 목록은 상태·경로순 처음 500건과 총건수. `/api/index/summary`가 작업 id 경로에 가려지지 않고(수정 전 404), 조회가 유휴 판정을 깨지 않음. 상태 줄 문구 | integration·unit, regression protection. ASGI·가상 문서. 화면 목록 표시는 수동 확인 대상 | `tests/test_web.py` `test_index_summary_counts_reasons_and_lists_problems`·`test_full_refresh_records_its_last_run`, `web/scripts/ui-helpers.test.mjs` `indexSummaryText` |
| TEST-WEB-AUTO-INDEX | covered | `HH-HH` 시간대 해석(자정 넘김, off·잘못된 값은 끔)과 지금이 속한 시간대 시작. 유휴 상태·시간대 안·시간대 시작 뒤 완료 기록 없음·마지막 시작 1시간 경과일 때만 낮은 우선순위 전체 갱신을 시작하고, 완료하면 그 밤에는 다시 시작하지 않음. 설정 없으면 끔. 전체 갱신 기록에 `scheduled` 표시. 취소·실패 후 이어지는 HWP 이관 갱신은 첫 이관 시작 뒤 이미 읽은 행을 다시 읽지 않음(수정 전 다시 읽음) | integration·unit, regression protection. ASGI·가상 문서, 시간대는 지금 한국 시각 기준. 사용자 요청에 양보하는 경로는 기존 유휴 큐 시험과 같은 코드. 실제 NAS 밤 실행·CPU 우선순위 효과는 수동 확인 대상 | `tests/test_web.py` `test_auto_index_window_parses_and_wraps_past_midnight`·`test_nightly_refresh_runs_once_inside_the_window`·`test_resumed_hwp_migration_rereads_only_rows_not_read_yet`, `web/scripts/ui-helpers.test.mjs` `indexSummaryText` |
| TEST-WEB-BILL-AUTO | covered | 관심 의안 확인은 한 건이 응답하지 않아도 나머지를 확인하고(수정 전 전체 중단) 확인 시각·방식·실패 건수를 남김. 확인 중 다시 요청하면 409. 자동 확인은 관심 의안이 없으면 요청·기록 안 함, 하루 한 번, 실패가 있으면 1시간 뒤 재시도. `/api/bills/watch/status` | integration·unit, regression protection. 고정 응답 픽스처. 메뉴 점·확인 시각 줄 표시는 수동 확인 대상 | `tests/test_public.py` `test_bill_check_goes_on_past_a_failed_bill_and_records_the_check`·`test_daily_bill_check_runs_only_when_due` |
| TEST-WEB-SEARCH-PAGE | covered | 파일명·파일명 정규식·본문·본문+경로·정규식·단어 검색 모두 `offset`으로 이어 보면 중복 없이 전부 나오고 마지막 `next_offset`은 없음. 형식 필터는 `.hwp`가 `.hwpx`를 포함하지 않고 경로로만 맞는 미색인 문서에도 적용. 수정일 필터는 한국 날짜 하루 전체 포함, 수정일 기록 없는 행 제외. 허용 밖 형식·날짜·역순 범위·음수 위치 400. 기간 시작일 계산(월말·윤년·한국 날짜 경계)과 표시 범위 문구 | integration·unit, regression protection. 쪽 크기는 시험에서 2건으로 낮춤. 고급 검색은 쪽마다 다시 계산(결과 보관 안 함). 목록 버튼·필터 선택 화면 배치는 수동 확인 대상 | `tests/test_web.py` `test_search_offset_pages_every_path`·`test_search_filters_by_extension_and_modified_date`, `web/scripts/ui-helpers.test.mjs` `periodStart`·`rangeLabel` |

## 앱 통합·하위 모듈 검증점

2026-10-26 실행에서 정의한 검증점이다. 실행 명령과 전파 범위는 [REGRESSION.md](REGRESSION.md), 판정 원본은 검증 기록(비공개: `agent-memory projects/docwork/worklog/editor-validation.md`)을 따른다. 아래 근거 칸은 정의 당시(2026-10-26) 실행 결과이며 현재 상태를 뜻하지 않는다. TEST-STUDIO-NODE-FORMAT은 같은 날 후속 수정 뒤 covered(6 pass·0 fail·0 skipped)가 됐다.

| TEST-ID | 정의 당시 결과·근거 | 경계·수준·목적 |
|---|---|---|
| TEST-EDITOR-ASSETS | covered. [공통 편집기 준비](editor/README.md#빌드와-준비). 초기 engine identity 불일치 차단 뒤 release 재생성·양 앱 자원 일치. 초기 `resources.log` 종료 1, `build-native.log`·`prepare-native.log`·`resources-final.log` 종료 0 | integration, rule protection. 실제 manifest·호스트·로컬 글꼴 목록 검사 |
| TEST-MAC-APP | covered. [macOS 실행 점검](apps/macos/README.md#실행-점검). 실제 main/preload/host 앱에서 가상 2×2 표 1쪽 표시·HWP/HWPX 생성. 독립 파서가 내보낸 HWPX의 가상 본문 확인. 인쇄 프레임의 로컬 글꼴 load 전부 성공. `mac-smoke/{smoke.json,screen.png,roundtrip.hwpx}`·`mac-smoke.log` 종료 0. 기존 edit-check를 가상 표 인자로 실행한 `mac-table-isolated.log` 종료 0: 결과 11개 중 행동 단언 10개·관찰 전용 1개·제외 0개 | integration, critical path, regression protection. 실제 CanvasKit·로컬 글꼴·앱 창. 입력은 기존 CDP 대체. 화면 육안 확인은 이 가상 문서에 한정 |
| TEST-NAS-STORAGE | covered. 웹 운영·저장 안내(비공개: `agent-memory projects/docwork/docs/docwork-web.md`), `checks/nas-smoke.py`의 저장·412 충돌·복원 판정. 가상 HWPX 원본 바이트 저장·재조회·갱신·낡은 hash 거절·이전 버전 복원 일치. `build-runtime.log`·`nas-smoke.log` 종료 0. 복구용 컨테이너·볼륨 보존, 자체 컨테이너 정지 | integration, regression protection. 실제 로컬 runtime·HTTP·Linux 볼륨. 가상 계정·문서, 운영 NAS/브라우저 UI 아님 |
| TEST-EDITOR-RUST | `docker build --target rust-tests --no-cache-filter rust-lib-tests,rust-tests -t docwork-rust:validation-fresh-20261026 .` 종료 0. `rust-fresh.log`: 라이브러리 3,946 passed·0 failed·13 ignored, 통합 9 passed·0 failed | 고정 원본·실제 Rust 새 실행. 13개는 기존 수동/진단용 ignored이며 이번 통과 수에 포함하지 않음. 상태 covered, 수준 integration, 목적 regression protection. 원본: `editor/rust-lib.mjs`, `editor/rust-integration.mjs` |
| TEST-STUDIO-NODE-FORMAT | fresh pkg-node 빌드 후 기존 `pending-char-shape.test.ts`, `mixed-char-format.test.ts` 실행. 표본을 고정 HEAD에서 복원한 뒤에도 종료 1, 런타임 2개 실패·가드 4개 성공·제외 0개. `pkg-node-with-sample.log`, `pkg-node-findings.json` | 실제 Node WASM. 빈 문서의 빈 선택 서식 뒤 Undo가 null 기대와 다름. 대기 서식 러너는 현재 bridge의 logicalToTextOffset을 구현하지 않아 본 검증에 도달하지 못함. 제품 결함과 시험 어댑터 미갱신을 구분. 상태 unverified, 수준 integration, 목적 regression protection. 원본: 고정 upstream tests의 두 파일 |
| TEST-MAC-PACKAGE | `npm run dist:mac --prefix apps/macos -- --dir -c.directories.output=<시험 출력>/packaged` 종료 0. 생성한 HwpEditor.app의 실제 실행 smoke 및 독립 파서 종료 0. `package-mac.log`, `package-smoke/`, `package-export.log` | 별도 출력의 x64 앱 bundle. 가상 표 1쪽·HWP/HWPX 생성·내보낸 HWPX 본문·화면 확인. 기존 설치 앱 교체·서명/배포·실제 macOS IME는 범위 밖. 상태 covered, 수준 integration, 목적 critical path, regression protection. 원본: apps/macos/README.md 실행 점검 |
| TEST-NAS-LIVE | 사용자 제공 HTTPS에서 health·로그인·문서/편집기 인증 전 401 확인. 사용자 직접 로그인 뒤 UI로 새 가상 문서 생성·HWPX/HWP 저장·재열기·HWP 수정 저장 성공. `nas-live-first-save.json`, `nas-artifacts.json`, `nas-independent-parser.log` | 실제 NAS·HTTPS·Studio·저장 API. 저장/재열기 sourceFormat·clean과 본문 확인, 저장 HWPX·수정 HWP·재내보낸 HWPX를 독립 Python 파서로 대조. 업무 문서 접근 없음. 상태 covered, 수준 integration, 목적 critical path, regression protection. 원본: agent-memory projects/docwork/docs/docwork-web.md·web/src/main.ts |
| TEST-NAS-LIVE-CONFLICT-RESTORE | 사용자 명시 승인 후 대상 파일·복원 버전 hash 재확인. 낡은 If-Match PUT은 412·현재 hash 무변경. 복원 POST 200·최초 바이트 hash 일치. UI 재열기 sourceFormat=hwp·clean·최초 본문 및 HWP/HWPX 독립 파서 일치. `nas-approved-conflict.json`, `nas-approved-restore.json`, `nas-approved-final.json`, `nas-approved-parser.log` | 실제 NAS의 승인한 가상 HWP 한 개만 변경. 최초 자동 승인 거부 뒤 사용자의 추가 승인으로 실행한 이력은 `nas-contract-approval.json`. 로컬 격리 NAS 근거와 구분. 상태 covered, 수준 integration, 목적 regression protection |

위 표와 iPadOS 표의 `UI-20261026`·`run.*` 표기는 2026-10-26 실행 이력을 가리킨다. 당시 명령·종료 코드·실패 재검증 서술은 이 파일에서 지웠고 비공개 docwork-archive(공개 저장소 이전 전 이력)의 `git show 67674e3:TESTS.md` "이번 실행 근거"부터 "실패 수정과 재검증"까지 네 절에 원문이 있다.

## 인터페이스와 수동 검증

SideStore 원격 실기기 시험의 설치·조작·제출 안내는 원격 검증 안내(비공개: `agent-memory projects/docwork/docs/ipad-remote-verification.md`)를 따른다. 2026-10-27 사용자가 실기기(iPadOS 27.2, IPA 20261026) I01~I08·F01~F07 전체 통과를 확인했다. 진단 1건(`diag-2026-10-26T150747Z.json`)은 webErrors 0·WebContent 종료 0. 결과표·저장 파일은 받지 않았다.

독립 개발되는 별도 서비스 계약 추가는 이번 범위 밖이다. 기존 `window.hwpHost`와 Studio 저장 프로토콜은 `host-adapter.js` 및 저장 계약 검사에서 실행하지만 공통 JSON Schema가 없으므로 기계 판독 계약의 완전성은 `unverifiable`이다.

| 경계 | 자동화가 대신하지 못하는 이유 | 수동 절차·판정 | 현재 근거 |
|---|---|---|---|
| TEST-IPAD-KEYS | 현재 환경에서 typeKey 수정키의 안정적인 전달을 확보하지 못함 | 실기기 가상 `a⏎b⏎c` → ⌥⇧↑ → ⌘K,D, 본문이 `a`, `c<오늘 날짜>`, `b`인지와 진단 키 경로 확인 | 실기기 I06 사용자 확인 통과(2026-10-27). 2026-12-08: Simulator에서 Mac 키 입력(`test-ui-host-keys.sh`)으로 3회 통과 — Magic Keyboard 실기기 확인을 대신하지 않음 |
| TEST-IPAD-RECENT | 로컬 북마크 재시작·이동·권한 거부는 자동 검사 통과. 실제 삭제와 외부 파일 공급자 보안 범위는 별도 미검증 | 가상 HWPX를 파일 앱에서 열기 → 앱 종료·재실행 → 최근 문서로 재열어 본문 확인 → 시험 사본 이동·누락 뒤 재열기 → 성공 또는 실패 안내·현재 미저장 문서 보존 확인. 실제 iCloud/외부 공급자 권한·오프라인 경계는 실기기 검사 | 실기기 F03~F06(로컬·iCloud, 실제 삭제·오프라인 포함) 사용자 확인 통과(2026-10-27). 외부 공급자·공급자 권한 거부는 미검증 |
| Magic Keyboard의 ⌘Z/⇧⌘Z/⌘A 반복 | XCUITest `typeKey`가 실제 `EditorWindow.sendEvent`를 통과하지 않는 경로가 있음 | 가상 문서에서 한글 두 문단 입력 후 undo/redo·전체 선택 반복, 진단 키 경로 확인 | 실기기 I02~I05 사용자 확인 통과(2026-10-27) |
| 화면 자판 스페이스바 트랙패드 | 실제 자판 제스처를 시뮬레이터에서 재현하지 못함 | 앞 문단까지 캐럿 이동 후 입력 위치 확인 | 실기기 I07 사용자 확인 통과(2026-10-27) |
| 메모리·발열·파일 공급자 권한 | 호스트 메모리·로컬 파일은 iPad와 다름 | 긴 가상 문서·여러 글꼴·실제 파일 앱 경로로 검사 | 파일 앱 로컬·iCloud 경로는 F01~F07로 확인. 긴 문서·메모리·발열·외부 공급자 권한은 미실행 |

## 유지 기준

시험 위치·표준 명령·CI가 바뀌면 해당 자산을 다시 확인한다. 결함·요구가 추가되면 관련 TEST-ID를 갱신한다. 실행하지 않은 검사와 다른 경계는 `covered`로 올리지 않는다. 이력은 `agent-memory projects/docwork/worklog/editor-consolidation.md`, 원시 결과는 Git 제외 `output/`에 둔다.
