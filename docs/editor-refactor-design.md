# 한글 편집기 리팩터링 설계서

- 작성 2026-11-10 · Mac · Claude Code. 확인 기준 커밋 `209590d`(main).
- 상태: R0~R6 실행됨(R2.4 `editor/patches/index.json`은 실행하지 않음, R4의 `packages/editor-host/`는 `packages/native-host/`가 됨). 아래는 설계 당시 기록이다.
- 진행: 단계별 진행 상태는 `agent-memory projects/docwork/worklog/editor-consolidation.md`의 현재 상태가 정본이다. 3절의 수치는 `209590d` 시점 값이며 이후 정리로 달라진다.
- 현행 구조의 정본은 `docs/design.md`, 패치 목록·절차의 정본은 `docs/patch-stack.md`다. 이 문서는 그 구조를 어떻게 정리할지와 그 이유만 다룬다.

## 1. 결론

편집기의 네 구성(rhwp 패치 공통 엔진, docwork 웹앱, macOS 앱, iPad 앱)과 "엔진은 한 번 빌드해 세 곳이 같은 `engineId`를 쓴다"는 원칙은 그대로 둔다. 구성 자체에는 문제가 없고, 문제는 구성요소 **사이의 경계가 코드가 아니라 주석·문서·사람의 기억으로 유지된다**는 데 있다.

정리 대상은 일곱 가지다.

1. 패치 스택이 기능 구조가 아니라 추가된 시간 순서로 쌓여 있고, 두 패치가 전체의 61.5%를 차지한다.
2. 원본을 고치는 방식이 세 가지(패치, 문자열 치환, 빌드 후 덮어쓰기)로 나뉘어 있다.
3. 패치 목록·도구 버전이 여러 파일에 반복되어 시험으로 일치를 맞추고 있다.
4. 앱과 Studio 사이의 호스트 계약이 명시되지 않았고, 같은 코드가 웹앱과 앱에 두 벌 있다.
5. macOS·iPad 로컬 서버 규칙이 두 언어로 따로 있고 "같게 유지"라는 주석으로만 묶여 있다.
6. 검사 스크립트가 앱 폴더에 흩어져 있고 관문 목록이 세 곳에 따로 있다.
7. 작업노트·검증 문서가 현재 상태와 이력을 섞어 담아 정본을 찾기 어렵다.

모든 단계는 동작을 바꾸지 않는 구조 변경이며, 단계마다 "변경 전후가 같다"는 증명 방법을 먼저 정한다(4절). 패치 스택 재구성은 최종 소스 트리의 바이트 동일성으로 증명한다.

## 2. 유지하는 것(동작 보존 경계)

리팩터링 중 아래는 바꾸지 않는다. 바꿔야 하는 일이 생기면 그것은 리팩터링이 아니라 별도 기능 변경으로 분리한다.

- 구성: rhwp 고정 커밋 + 패치 → WASM·SDK·Studio 공통 산출물 → `nas`·`native` 두 프로필 → 웹앱, macOS 앱, iPad 앱.
- 기준 원본: `editor/upstream.lock.json`의 `rhwpCommit`과 도구 버전. 리팩터링과 rhwp 원본 갱신을 같은 작업에 섞지 않는다.
- 패치를 모두 적용한 최종 소스 트리의 내용(패치 스택 재구성 단계에서는 바이트 단위로 같아야 한다).
- 공개 인터페이스: SDK의 `newDocument`·`exportWithReport`와 capability 이름(`docwork-new-document-v1`, `docwork-export-report-v1`), `window.hwpHost`의 메서드 이름과 반환값, `rhwpStudio.{fonts,recent,close,files,tools}` 등록 지점, Studio URL 인자(`hostSave=confirm`, `keyboard=hancom`, `chrome=embed`).
- 실패 동작: 열기·새 문서 취소 시 조용히 끝남, 저장 확인 실패 시 미저장 표시·복구본 유지, 준비 실패 시 기존 앱 자원 유지와 백업 복원.
- 기기에 남는 값: macOS 앱 ID·사용자 자료 경로·루프백 포트 범위, iPad 번들 ID·북마크·IndexedDB 이름, NAS의 `/rhwp/` 경로와 `/hancom-fonts/` 마운트.
- 보안 경계: CSP 문자열, 서비스 워커 차단, 경로 해석 규칙, preload·메시지 처리기의 최상위 프레임 검사.
- 산출물 검사: manifest의 파일 목록·크기·SHA-256 검사, 빠른 WASM 표시 파일 거부, 두 프로필의 `engineId` 일치.

## 3. 현황에서 확인한 문제와 개선 이유

수치는 모두 `209590d`에서 직접 센 값이다.

### 3.1 패치 스택이 시간 순서로 쌓여 있다

확인한 사실:

- 활성 패치는 51개(Rust 19, Studio 32), 합계 40,930줄이다. 이 중 `rhwp-hancom-edit.patch`(W10)가 12,263줄·90개 파일, `rhwp-hancom-2022-studio.patch`(S23)가 12,920줄·136개 파일로 둘이 25,183줄(61.5%)이다.
- W10은 한 패치가 명령(`document_core/commands` 20개 파일), 질의(`queries` 7), 조판(`renderer/layout` 9, `typeset` 7), HWPX 직렬화·파서(10), 그 밖의 직렬화 파일을 함께 고친다. S23은 `ui` 43, `engine` 22, `command` 15, `view` 10개 파일과 시험 다수를 함께 고친다.
- 같은 원본 파일을 여러 패치가 차례로 고친다. `input-handler-keyboard.ts` 10개, `rhwp-studio/src/main.ts` 9개(+문자열 치환 1회), `input-handler.ts` 9개, `wasm-bridge.ts` 9개, `mutation-method-registry.ts` 8개, `canvaskit-renderer.ts`·`commands/file.ts` 각 6개, Rust `text_measurement.rs`·`formatting.rs` 각 5개 패치.
- `docs/patch-stack.md`의 정비 판단에 "중간 패치를 고치면 후속 패치 재생성이 필요해 끝에 추가"가 반복된다(W14, W17 등). W13 이후 패치는 모두 이 이유로 끝에 붙었다.

개선이 필요한 이유:

- rhwp 원본을 갱신할 때 충돌이 나면 12,000줄 패치의 어느 기능이 깨졌는지 패치 단위로 알 수 없다. 기존 문서도 W10·S23을 "여러 목적 혼합, 별도 분리 설계·승인 필요"로 적어 두었다.
- 스택 순서가 "먼저 만든 것이 앞"이므로, 기능 하나를 고치려면 그 뒤에 온 무관한 패치까지 문맥 충돌을 확인해야 한다. 그 비용을 피하려고 끝에 덧붙이는 관행이 생겼고, 한 기능의 수정이 여러 패치에 흩어진다(글꼴 폭·격자는 W1·W3·W11·W12·W14에 걸친다).
- 패치가 원본 파일 본문에 직접 끼어드는 줄이 많을수록 원본 갱신 때 충돌 면적이 커진다.

### 3.2 원본을 고치는 방식이 세 가지다

확인한 사실:

- Rust·Studio 변경은 `git apply` 패치다.
- SDK·embed 변경은 `editor/patch-rhwp.mjs`가 9개 파일을 문자열 치환하고, 파일별 SHA-256(`SOURCE_HASHES`)으로 원본을 확인한다. 이 중 `rhwp-studio/src/main.ts`는 치환 뒤 다시 9개 패치가 고친다.
- `pipeline.mjs`의 `assets` 단계는 빌드 결과물을 다시 고친다(native는 `registerSW.js` 덮어쓰기, nas는 `index.html`의 스크립트 경로 치환).

개선이 필요한 이유:

- 같은 파일의 최종 내용을 알려면 치환 코드와 패치 9개를 순서대로 머릿속에서 합쳐야 한다. 패치 목록 문서와 통합 검사도 치환 단계를 "별도 1단계"로 따로 다뤄야 한다.
- 원본 커밋은 `checkout` 단계가 `rev-parse`로 이미 확인하므로 파일별 해시는 같은 사실을 두 번 확인한다. 원본을 갱신할 때는 해시 9개를 손으로 다시 계산해야 한다.
- 빌드 후 덮어쓰기는 패치 목록에 나타나지 않아, 프로필별 차이가 어디서 생기는지 lock과 패치만 봐서는 알 수 없다.

### 3.3 같은 정보가 여러 파일에 반복된다

확인한 사실:

- Rust 패치 19개 이름이 lock의 `wasmPatches`와 `Dockerfile`의 `COPY` 한 줄에 각각 적혀 있고, `editor/tests/patch-stack.test.mjs`가 둘의 일치를 검사한다.
- 도구 버전(Node 이미지 다이제스트, rustup 1.29.1과 SHA-256 두 개, Rust 1.93.1, wasm-pack 0.15.0)이 lock과 `Dockerfile`에 각각 적혀 있고 `check-toolchain.mjs`가 일치를 검사한다. lock을 읽어 설치하는 `pipeline.mjs toolchain` 동작이 이미 있지만 `Dockerfile`·CI·`editor/*.mjs` 어디에서도 호출하지 않는다. `pipeline.mjs rust-tests` 동작도 호출처가 없다(실제 Rust 시험은 `rust-lib.mjs`·`rust-integration.mjs`가 실행).
- `Dockerfile`에 "레거시 빌드 캐시 키 유지"용 `ARG RHWP_COMMIT`이 남아 있고, 실제 원본 선택은 lock만 쓴다.
- 패치의 목적·짝·의존은 `docs/patch-stack.md`의 손으로 쓴 표에만 있다. 표의 W·S 번호는 "정비 전 목록의 식별자"라서 이미 통합되어 없는 S11·S17 행이 남아 있고 lock의 실제 순서와 번호가 맞지 않는다.

개선이 필요한 이유:

- 패치 하나를 추가할 때 lock, `Dockerfile`, 문서 표 세 곳을 고쳐야 하고, 하나를 빠뜨리면 시험이 잡거나(목록) 아무도 못 잡는다(문서 표).
- 쓰지 않는 코드가 `pipeline.mjs`에 있는데, 이 파일은 `engineId` 입력이라 손대면 전체 산출물을 다시 만들어야 해서 방치된다.

### 3.4 호스트 계약이 암묵적이고 코드가 두 벌이다

확인한 사실:

- `window.hwpHost`는 macOS `preload.cjs`와 iPad `host-adapter.js`가 각자 구현한다. 공용 `packages/native-host/host.js`는 선택 기능(`reopenRecent`, `saveOpenedFile`, `openDroppedFile`, `runDiagnostics`, `closeWindow`)을 `typeof` 검사로 알아낸다. 어떤 메서드가 필수이고 어느 앱이 무엇을 제공하는지 적은 곳은 코드 주석뿐이다.
- 취소 여부를 오류 문구로 판정한다. `'문서 열기가 취소되었습니다.'`가 Studio 원본, `host.js`, `host-adapter.js` 세 곳에, `'문서 생성이 취소되었습니다.'`가 `patch-rhwp.mjs`와 `host.js`에 문자열로 있다.
- Studio 내부 구현에 기대는 지점이 있다: 창 제목을 `' - rhwp-studio'` 접미사로 파싱(`followStudioTitle`), 자동 저장 복구본을 IndexedDB 이름 `rhwpStudioAutosave`·`drafts`로 직접 읽음(`__draftsSince`), 열기 입력을 `#file-input` id로 가로챔(`studio-hooks.js`).
- 웹앱은 공용 호스트를 쓰지 않고 SDK를 직접 쓴다(`web/src/main.ts`). 한컴 글꼴 공급자는 `web/src/hancom-fonts.mjs`의 `supplyPersonalFonts`와 `host.js`의 `supplyHancomFonts`가 같은 논리(목록 → `setProvider`의 `getSnapshot`·`readFace`·`subscribe`)를 따로 구현한다.

개선이 필요한 이유:

- 한쪽 앱에만 기능을 더하면 다른 쪽은 조용히 기능이 빠진 채로 동작한다. 계약 위반을 잡는 시험이 없다.
- 문구가 한 곳에서 바뀌면 취소가 오류로 표시된다. 세 곳 중 하나가 원본 Studio에 있어 원본 갱신 때 깨질 수 있다.
- 글꼴 공급 계약(`faceIndex` 처리, revision 불일치 오류 등)을 고칠 때 두 벌을 같이 고쳐야 한다.
- Studio 내부 의존 지점이 어디인지 목록이 없어 원본 갱신 때 확인할 항목을 모른다.

### 3.5 로컬 서버 규칙이 두 언어로 따로 있다

확인한 사실:

- CSP 13개 지시문, 차단 경로(`studio/sw.js`, `studio/registersw.js`), 경로 해석 규칙이 `apps/macos/server.js`와 `apps/ipad/HwpEditor/WebPathRules.swift`에 각각 있다. 두 파일 모두 "한쪽을 바꾸면 다른 쪽도 바꾼다"는 주석을 달고 있다.
- iPad 검사 3개가 `../../macos/server.js`의 `resolveRequest`를 불러 일부 교차 확인을 한다.

개선이 필요한 이유:

- 보안 경계가 주석 약속에 의존한다. CSP를 한쪽만 바꾸면 두 앱의 보안 수준이 달라지는데 이를 막는 검사가 CSP에는 없다.

### 3.6 검사 스크립트가 흩어져 있고 관문 목록이 세 곳에 있다

확인한 사실:

- `apps/macos/scripts/`에 제품용 도구(글꼴 수집·압축, 상용구 가져오기)와 Electron 검사 12개 이상(`hancom2022-check.cjs` 1,215줄 포함)이 섞여 있다. 검사 15개가 서버 띄우기·창 만들기 부트스트랩을 각자 반복한다. (2026-12-11부터 창·앱 데이터·Python·빌드 확인은 `check-env.cjs` 하나가 만든다. 서버 띄우기는 아직 각자 한다.)
- iPad 검사는 `apps/macos/node_modules/.bin/electron`과 `apps/macos/server.js`를 직접 참조한다. iPad 검사를 돌리려면 macOS 앱의 의존성 설치가 먼저 필요하다.
- 어떤 검사를 돌려야 하는지가 `editor/cli.mjs`의 `verify-local`(파일 이름 하드코딩), `REGRESSION.md`, `TESTS.md` 세 곳에 따로 적혀 있다(2026-12-11부터 Electron 점검 목록은 `editor/app-checks.mjs` 하나다).

개선이 필요한 이유:

- 검사가 앱 폴더에 있어 "이 검사는 엔진을 보는가, 앱 껍데기를 보는가"가 위치로 드러나지 않는다. 엔진 패치를 바꿨을 때 돌릴 검사를 찾기 어렵다.

### 3.7 iPad 화면 제어기 하나에 책임이 모여 있다

확인한 사실:

- `EditorViewController.swift`는 926줄이며 화면, 서버·페이지 복구, 열기, 최근 문서, 저장, 단축키, 진단(약 190줄), 인쇄·PDF, 웹 메시지, 다운로드, 대화상자, 문서 선택기를 한 클래스가 맡는다. 이미 `// MARK`로 경계가 표시되어 있다.
- 순수 판단을 떼어 낸 `SaveRules.swift`(34줄)·`WebPathRules.swift`(92줄)는 `swiftc` 단독 시험이 있다.

개선이 필요한 이유:

- 제어기 안에 남은 판단(복구 여부, 저장 확정, 메시지 출처 검사)은 시뮬레이터 UI 시험으로만 확인할 수 있어 느리고 CI에서 돌지 않는다.

### 3.8 문서가 현재 상태와 이력을 섞어 담는다

확인한 사실:

- `agent-memory projects/docwork/worklog/editor-consolidation.md`는 177,170바이트이고 그중 `## 현재 상태`가 155,832바이트(88%)다. 이 절에 날짜별 확인 기록 79건이 있고 그중 36건이 2026-10-26 이전이다. 공통 지침은 현재 상태에 "지금 유효한 사실만" 두고 14일 지난 날짜별 기록은 지우도록 한다.
- `docs/patch-stack.md`의 제목은 "2026-11-03 정비 검토"인데 현행 패치 목록 역할을 한다. 한 문서에 현행 목록, 그날의 검증 기록, Git 이력 검토, 절차가 함께 있다.
- `TESTS.md`(58,324바이트)는 필수 검증점과 날짜별 실행 근거를 함께 담는다. `agent-memory projects/docwork/docs/hancom2022-windows-verification.md`는 293,819바이트다.

개선이 필요한 이유:

- 세션을 이어받을 때 "지금 무엇이 유효한가"를 찾으려면 15만 바이트를 읽어야 한다. 읽는 비용 때문에 건너뛰면 대체된 서술을 근거로 작업하게 된다.
- 현행 사실과 과거 기록이 섞이면 문서와 실제 상태의 불일치를 찾기 어렵다.

## 4. 보존 증명 방법

단계마다 아래 중 해당하는 증명을 변경 전과 후에 같은 방법으로 실행한다. 결과가 다르면 그 단계는 완료가 아니다.

- **트리 동일성(패치 재구성용).** 같은 고정 원본을 두 폴더에 받아 변경 전 스택과 변경 후 스택을 각각 전부 적용하고(문자열 치환 단계 포함) 경로·바이트·실행 권한·추가/삭제 파일을 비교한다. 차이는 0이어야 한다. 2026-11-03 통합 때 쓴 절차(`docs/patch-stack.md` "앞으로의 수정·검증·복구 절차" 3번)와 같다. 지금은 `output/` 아래 일회성 스크립트로만 했으므로 반복 실행할 수 있게 한 명령으로 만든다(R0).
- **산출물 동일성.** 트리가 같으면 Studio·SDK·WASM 산출물의 파일 목록과 SHA-256이 같아야 한다. `engineId`는 패치 경로·빌드 스크립트 해시의 조합이라 구조를 바꾸면 달라지는 것이 정상이며, manifest의 `files` 항목만 비교한다. 빌드가 바이트 단위로 재현되지 않는 파일이 있으면 그 파일은 트리 동일성과 회귀 시험으로 대신 판정한다(재현성 여부는 미확인, R0에서 먼저 잰다).
- **기존 회귀 관문.** `node --test editor/tests/*.test.mjs web/scripts/*.test.mjs apps/ipad/Checks/scripts.test.mjs`, `docker build --target rust-tests .`, `docker build --target studio-node-tests .`, `npm run editor:nas`, `npm run editor:native`, `npm run verify:local`, `python3 tools/audit_git_documents.py`.
- **앱 계약 시험.** 호스트·서버 정리 단계는 기존 `apps/macos/test/*.test.js`, iPad `Checks/`의 Swift·Electron 검사, `checks/ipad-ui`를 변경 전후에 실행한다.
- **실기기·입력기.** Linux·Electron 검사는 WKWebView·실제 한글 입력기·저장 대화상자를 확인하지 못한다. 패치 재구성은 트리 동일성으로 대신하고, 앱 코드 단계(R4·R6)는 `TESTS.md`의 iPadOS 필수 검증점 중 해당 항목을 수동으로 확인한다.

## 5. 목표 구조

폴더 배치는 지금 것을 유지하고 아래만 바꾼다.

```
editor/
  upstream.lock.json        순서·도구·프로필의 정본(유지)
  patches/
    wasm/<영역>/*.patch     Rust 패치. 영역: api, format, fonts, equation, pagination
    sdk/*.patch             지금의 patch-rhwp.mjs 치환을 패치로 옮긴 것
    studio/<영역>/*.patch   Studio 패치. 영역: host, input, render, features, hancom
    index.json              패치별 id·영역·목적·짝·필수 검증 관문(문서 표의 원본)
  pipeline.mjs, artifacts.mjs, native.mjs, cli.mjs   (역할 유지)
packages/
  editor-host/              웹앱·앱이 함께 쓰는 것: 글꼴 공급자, 호스트 계약 정의
  native-host/              앱 두 곳이 쓰는 호스트 페이지(유지)
  native-host/web-rules.json  CSP·차단 경로·경로 해석 시험 벡터
checks/
  editor/                   엔진·Studio를 보는 Electron 검사와 공용 하네스
apps/macos, apps/ipad       앱 껍데기와 그 앱만의 검사
```

계층과 소유 경계:

- **엔진 계층**(`editor/`): 원본 고정, 패치 적용, 빌드, 산출물 검사. 원본을 고치는 방법은 패치 하나뿐이다. 프로필별 차이는 lock의 `profiles`와 빌드 환경 변수로만 만든다.
- **호스트 계약 계층**(`packages/`): Studio와 그것을 품는 쪽 사이의 약속. 필수·선택 메서드, 반환값, 취소 판정, 글꼴 공급자, 서버 규칙이 여기 한 곳에 있다.
- **앱 계층**(`web/`, `apps/macos`, `apps/ipad`): 파일 열기·저장·창·메뉴 등 플랫폼 기능. 계약 계층만 참조하고 서로를 참조하지 않는다.
- **검사 계층**(`checks/`, 각 폴더의 `tests`): 보는 대상에 따라 위치를 정한다. 엔진을 보면 `checks/editor`, 앱 껍데기를 보면 그 앱 폴더.

패치 영역(안). 영역은 "함께 고쳐지고 함께 검증되는 단위"로 잡는다. lock의 순서는 영역 순서를 따르고 영역 안에서는 의존 순서를 따른다.

- Rust: `api`(상용구·붙여넣기·인라인 개체·언어별 글꼴 ID 등 편집 명령과 WASM API), `format`(HWP·HWPX 저장 형식 맞춤), `fonts`(글자 폭·HFT·격자·대체·메뉴 글꼴), `equation`(수식 글리프·격자), `pagination`(쪽 끝·단독 표).
- Studio: `host`(저장 확인·닫기·최근 문서·드롭·진단 등 앱 연결), `input`(iOS 입력·Mac IME·한글 단축키·트랙패드), `render`(CanvasKit·HFT 화면·글꼴 요청·수식 그리기), `features`(상용구·클립보드·인라인 개체·표 선택), `hancom`(한글 2022 명령·대화상자).
- W10·S23은 위 영역으로 나눈다. 정확한 절단선은 R3의 첫 작업(파일·함수별 소유 목록 작성)에서 정한다. 이 설계서는 두 패치의 본문 25,183줄을 줄 단위로 읽지 않았으므로 영역 배정은 대상 파일 경로 통계에 근거한 안이다.

## 6. 단계별 계획

각 단계는 독립적으로 승인·실행·되돌리기가 가능하다. 한 단계가 끝나 관문을 통과한 뒤 다음 단계로 간다. 공용 패치 스택을 바꾸는 단계(R2·R3·R7)는 `AGENTS.md`의 패치 스택 규칙대로 동작 동일성 검증 결과를 붙여 사용자 승인을 받는다.

### R0. 기준선 고정

- 할 일: 트리 동일성 비교를 한 명령으로 만든다(고정 원본 받기 → 지정한 lock·패치 폴더로 전체 적용 → 파일별 SHA-256·모드 목록 출력). 현재 스택의 목록을 `output/`에 기준선으로 저장한다. 같은 스택을 두 번 빌드해 산출물이 바이트 단위로 재현되는지 잰다.
- 이유: R2·R3·R7의 합격 판정 수단이다. 수단 없이 재구성을 시작하면 "같다"를 주장할 근거가 없다.
- 완료 조건: 같은 스택을 두 번 적용한 목록이 일치한다. 재현되지 않는 산출물 파일 목록이 기록된다.
- 되돌리기: 추가한 명령 삭제. 제품 영향 없음.

### R1. 문서 정리(코드 변경 없음)

- 할 일: `agent-memory projects/docwork/worklog/editor-consolidation.md`의 `## 현재 상태`를 지금 유효한 사실만 남기고, 14일 지난 날짜별 기록은 지운다(Git 이력에 남는다). `docs/patch-stack.md`를 현행 목록과 절차만 남기고 2026-11-03 검증 기록·Git 이력 검토는 `agent-memory projects/docwork/worklog/patch-stack-maintenance.md`로 옮기거나 지운다. `TESTS.md`는 필수 검증점만 남기고 날짜별 실행 근거는 작업노트로 옮긴다.
- 이유: 3.8. 이후 단계의 작업자가 현재 상태를 짧은 시간에 읽을 수 있어야 한다.
- 완료 조건: 현재 상태 절이 한 화면 분량이고 각 줄에 확인일·기기가 있다. 지운 서술 중 다른 문서가 가리키던 것은 링크가 살아 있다. `workstate.mjs`로 폐기 표현 잔존을 확인한다.
- 주의: 다른 세션의 진행 중 줄은 소유 확인 전에는 고치지 않는다.

### R2. 패치 메타 일원화와 적용 방식 단일화

- 할 일:
  1. `editor/patches/`를 `wasm/`·`studio/` 하위 폴더로 나누고 lock의 이름을 상대 경로로 바꾼다. `Dockerfile`의 패치 이름 나열을 `COPY editor/patches/wasm/ ...` 폴더 복사로 바꾼다. Studio 패치만 바뀌면 WASM 층 캐시가 유지되는 성질은 그대로다.
  2. `patch-rhwp.mjs`의 9개 파일 치환 결과를 `sdk/` 패치로 옮기고 적용 순서는 지금과 같게(Rust 패치·WASM 빌드 뒤, Studio 패치 앞) 둔다. `SOURCE_HASHES`와 치환 코드를 지운다. 원본 불일치는 `checkout`의 커밋 확인과 `git apply --check`가 잡는다.
  3. `pipeline.mjs assets`의 빌드 후 덮어쓰기 두 건을 그대로 두되 lock `profiles`에 항목으로 드러내거나, Studio 빌드 설정으로 옮길 수 있는지 확인한다(가능 여부 미확인. 안 되면 주석과 `index.json`에 기록만 한다).
  4. 패치별 id·영역·목적·짝(예: W13–S31)·필수 관문을 `editor/patches/index.json`에 두고 `docs/patch-stack.md`의 표는 여기서 생성한다. `patch-stack.test.mjs`는 lock과 `index.json`의 일치를 검사한다.
  5. 도구 설치를 이미 있는 `pipeline.mjs toolchain`으로 바꾼다. lock에서 `toolchain`만 뽑는 단계를 `wasm-lock`처럼 따로 두어 패치 목록 변경이 도구 설치 층을 무효화하지 않게 한다. `ARG RHWP_COMMIT`과 호출처 없는 `rust-tests` 동작을 지운다. `FROM`의 Node 이미지 다이제스트는 Dockerfile 문법상 lock에서 읽을 수 없으므로 중복으로 남기고 `check-toolchain.mjs`가 계속 검사한다.
- 이유: 3.2, 3.3.
- 보존 증명: R0의 트리 동일성(차이 0). 전체 회귀 관문. `engineId`는 달라지므로 두 프로필과 앱 자원을 다시 만든다.
- 위험: Docker 캐시 키가 바뀌어 첫 CI 빌드가 전체 빌드가 된다(2026-11-05 기록상 `test` 작업 약 42분). `ARG RHWP_COMMIT` 제거도 캐시를 한 번 무효화한다.
- 되돌리기: 한 커밋 역변경. 패치 내용은 바뀌지 않으므로 자료 손실 없음.

### R3. W10·S23 분리와 영역 순서 정렬

- 할 일:
  1. W10·S23의 hunk를 파일·함수 단위로 훑어 기능별 소유 목록을 만든다(어느 기능이 어느 파일·API·시험을 소유하는지). 이 목록이 분리안이며 사용자 승인 대상이다.
  2. 고정 원본 + 선행 패치 상태에서 기능 단위로 diff를 다시 만든다. 패치를 손으로 hunk 편집하지 않는다.
  3. 영역 순서(5절)로 lock을 재배열한다. 재배열로 문맥이 달라지는 패치는 같은 방법으로 다시 만든다.
- 이유: 3.1. 원본 갱신 때 충돌을 기능 단위로 좁히고, 한 기능의 수정을 그 기능의 패치 안에서 끝낼 수 있게 한다.
- 보존 증명: R0의 트리 동일성(차이 0)이 유일한 합격 기준이다. 추가로 "하나씩 빼고 적용" 검사로 각 패치가 실제 변화를 갖는지 확인한다.
- 하지 않는 것: 개수를 줄이기 위한 병합, 분리와 동시에 하는 코드 수정, 원본 갱신.
- 위험: 작업량이 가장 크다. W10과 S23을 한 번에 하지 않고 W10 → 검증·승인 → S23 순으로 한다. 진행 중에는 다른 패치 작업과 충돌하므로 스택을 고치는 다른 세션이 없을 때 한다.
- 되돌리기: 분리 전 패치 폴더와 lock을 Git 커밋과 `git bundle`로 보존하고 역변경한다.

### R4. 호스트 계약 명시와 중복 제거

- 할 일:
  1. `packages/editor-host/`에 글꼴 공급자 하나를 두고 `web/src/hancom-fonts.mjs`와 `host.js`의 `supplyHancomFonts`가 그것을 쓴다. 목록 읽기(404 처리 방식이 서로 다름: 웹은 `null` 반환 뒤 canvas2d 선택, 앱은 조용히 건너뜀)는 각자 두고 `setProvider`에 넘기는 객체 생성만 공유한다. `native.mjs`의 `HOST_FILES`와 manifest 필수 파일에 새 파일을 더한다.
  2. `window.hwpHost` 계약을 한 파일에 적는다: 필수(`onLoadFile`, `onCommand`, `setTitle`, `__command`), 선택(`closeWindow`, `saveOpenedFile`, `openDroppedFile`, `reopenRecent`, `runDiagnostics`, `documentClosed`), 각 반환값. 두 어댑터를 같은 계약 시험에 통과시킨다(메서드 존재·형·반환값). `host.js`의 `typeof` 검사는 그대로 둔다.
  3. 취소 판정을 `host.js` 한 곳에 두고 iPad 어댑터는 그 함수를 부른다(지금도 `__notifySaved`가 `window.__hwpNotifySaved`를 부르는 것과 같은 방식). 문구 자체는 바꾸지 않는다.
  4. Studio 내부 의존 지점(제목 접미사, IndexedDB 이름, `#file-input`, 취소 문구)을 계약 파일에 "원본 갱신 때 확인할 항목"으로 나열하고, 각 항목이 고정 원본에 실제로 있는지 보는 시험을 `patch-studio` 단계 시험에 더한다.
- 이유: 3.4.
- 보존 증명: 기존 `apps/macos/test`, `web/scripts/*.test.mjs`(글꼴 시험 포함), iPad `Checks/` 전부, `verify:local`. 수동: 두 앱에서 열기 취소·새 문서 취소가 오류 없이 끝나는지, 글꼴 넣은 빌드에서 한컴 글꼴이 표시되는지.
- 위험: iPad 어댑터는 문서 시작 시 주입되어 `host.js`보다 먼저 실행된다. 취소 판정을 호출하는 시점(`__deliver`의 catch)은 `host.js` 로드 뒤지만, 로드 전 호출 가능성을 시험으로 확인한다.
- 되돌리기: 커밋 역변경 후 `prepare:native`.

### R5. 서버 규칙 단일 원본과 검사 정리

- 할 일:
  1. `packages/native-host/web-rules.json`에 CSP 지시문 목록, 차단 경로, 경로 해석 시험 벡터(입력 경로 → 허용/거부·결과 경로)를 둔다. `server.js`의 시험과 iPad `Checks/main.swift`가 같은 파일을 읽어 각자 구현을 검증한다. CSP 문자열은 두 구현이 이 파일의 값과 같은지 시험한다. 런타임 구현은 각 언어에 그대로 둔다.
  2. 엔진·Studio를 보는 Electron 검사를 `checks/editor/`로 옮기고 서버 띄우기·창 만들기를 공용 하네스 하나로 모은다. `electron`은 루트 개발 의존성으로 두어 iPad 검사가 `apps/macos/node_modules`를 참조하지 않게 한다. 앱 껍데기 검사(창, 메뉴 저장 등)는 `apps/macos`에 남긴다.
  3. `verify-local`은 파일 이름 대신 폴더 단위로 실행한다. 오래 걸리거나 로컬 글꼴이 필요한 검사는 폴더를 나눠 선택 실행으로 둔다. `REGRESSION.md`는 "무엇을 바꾸면 어느 폴더를 돌리는가"만 적고 파일 목록은 적지 않는다.
- 이유: 3.5, 3.6.
- 보존 증명: 옮기기 전후에 같은 검사 집합이 같은 결과를 낸다(검사 이름·통과 수 비교). CSP 문자열은 변경 전 값과 바이트 비교.
- 위험: 루트에 의존성을 두면 `package-lock.json`이 하나 더 생긴다. 받아들이기 어려우면 2번의 의존성 이동은 빼고 폴더 이동만 한다.

### R6. iPad 화면 제어기 분할

- 할 일: `EditorViewController.swift`를 지금의 `// MARK` 경계대로 같은 모듈의 extension 파일로 나눈다(열기·최근 문서, 저장, 진단, 인쇄, 웹 메시지, 탐색·다운로드). 접근 수준만 필요한 만큼 조정한다. 분할 뒤, 화면 없이 판단만 하는 부분(재시작 복구 여부, 메시지 출처 검사)을 `SaveRules`처럼 순수 함수로 떼어 `swiftc` 단독 시험을 붙인다.
- 이유: 3.7.
- 보존 증명: Xcode 빌드, `Checks/`의 Swift·Electron 검사, `checks/ipad-ui`, `TESTS.md`의 iPadOS 필수 검증점 수동 확인. 1차(파일 이동)와 2차(순수 함수 추출)를 다른 커밋으로 나눠 1차는 코드 본문 변경이 없음을 diff로 보인다.
- 위험: Xcode 프로젝트 파일(`project.pbxproj`) 수정이 필요하다. 실기기 확인 전에는 완료로 적지 않는다.

### R7. 원본 접점 축소(선택, 기능별로 따로 승인)

- 할 일: 패치가 원본 파일 본문에 넣은 docwork 전용 코드를 docwork 전용 모듈(이미 있는 `src/renderer/docwork_glyph_widths.rs`와 같은 방식)로 옮기고, 원본 파일에는 호출 한두 줄만 남긴다. 대상은 여러 패치가 겹치는 파일(3.1의 목록)부터.
- 이유: 3.1의 세 번째 항목. 원본 갱신 때 충돌 면적을 줄이는 유일한 방법이다.
- 보존 증명: 최종 트리가 달라지므로 트리 동일성을 쓸 수 없다. 전체 Rust·Studio 회귀와 해당 기능의 한글 2022 실측 관문(`agent-memory projects/docwork/docs/hancom2022-windows-verification.md`의 관련 절)을 변경 전후에 실행해 결과가 같아야 한다.
- 실행 방식: 한꺼번에 하지 않는다. 그 기능을 다음에 고칠 일이 생겼을 때 그 패치만 옮긴다. R3이 끝난 뒤에만 한다.

### 권장 순서와 의존

R0 → R1 → R2 → R3(W10) → R3(S23) 순으로 하고, R4·R5·R6은 패치 스택과 무관하므로 R1 뒤 아무 때나 할 수 있다. R7은 R3 뒤에만 한다. 한 번에 한 단계만 진행한다(같은 파일을 고치는 세션을 동시에 두지 않는다).

## 7. 하지 않는 것

- 네 구성의 통합·교체(예: 웹앱이 `native-host`를 쓰게 하기, 두 앱을 한 프레임워크로 합치기). 웹앱은 여러 문서 탭·서버 저장이라는 다른 책임이 있어 SDK를 직접 쓰는 지금 방식이 맞다.
- 패치 스택을 rhwp 포크 저장소로 옮기기. 고정 커밋 + 패치 방식은 원본과의 차이를 저장소 안에서 검토할 수 있게 해 준다.
- 리팩터링 도중의 rhwp 원본 갱신, 기능 추가, 오류 수정. 발견한 결함은 기록하고 별도 작업으로 한다.
- 공유된 Git 이력의 재작성.
- 캐시 최적화나 개수 감소를 이유로 한 패치 병합.

## 8. 위험과 확인하지 못한 것

- W10·S23의 본문을 줄 단위로 읽지 않았다. 5절의 영역 배정과 R3의 분리 가능성은 대상 파일 경로 통계와 `docs/patch-stack.md`의 서술에 근거한다. 실제로는 한 hunk가 두 기능에 걸쳐 깨끗이 나뉘지 않을 수 있으며, 그 경우 그 부분은 공유 기반 패치로 남긴다.
- 산출물이 바이트 단위로 재현되는지 확인하지 않았다(R0에서 잰다).
- `pipeline.mjs assets`의 빌드 후 덮어쓰기를 Studio 빌드 설정으로 옮길 수 있는지 확인하지 않았다.
- `apps/macos/main.js`(316줄), `LoopbackServer.swift`, `web/src/main.ts`의 편집기 외 부분, `agent-memory projects/docwork/docs/hancom2022-windows-verification.md` 본문은 구조 파악 수준으로만 읽었다.
- 각 단계의 소요 시간은 추정하지 않았다. R3은 다른 단계 전체보다 클 가능성이 높다.
- R2·R3은 `engineId`를 바꾸므로 push하면 NAS 이미지 입력이 바뀌어 운영 배포로 이어질 수 있다. 실행 전 `agent-memory projects/docwork/docs/docwork-web.md`의 'NAS 배포'와 자동 배포 상태를 확인한다.

## 9. 근거자료

- 패치 목록·순서·도구: `editor/upstream.lock.json`
- 패치별 목적·의존·정비 판단, 재구성 절차: `docs/patch-stack.md`
- 빌드 파이프라인: `editor/pipeline.mjs`, `editor/patch-rhwp.mjs`, `editor/artifacts.mjs`, `editor/native.mjs`, `editor/cli.mjs`, `Dockerfile`
- 호스트 계약: `packages/native-host/host.js`, `apps/macos/preload.cjs`, `apps/macos/host-save.js`, `apps/ipad/HwpEditor/host-adapter.js`, `apps/ipad/HwpEditor/studio-hooks.js`
- 서버 규칙: `apps/macos/server.js`, `apps/ipad/HwpEditor/WebPathRules.swift`
- 웹앱 연동: `web/src/main.ts`, `web/src/hancom-fonts.mjs`
- 현행 구조 설명: `docs/design.md` 4.4·4.5절, `editor/README.md`
- 검증 관문: `TESTS.md`, `REGRESSION.md`, `.github/workflows/ci.yml`
- 수치(패치 줄 수, 파일별 패치 겹침 수, 문서 크기, 날짜별 기록 수)는 2026-11-10 `209590d`에서 `wc`·`grep`으로 센 값이다.
