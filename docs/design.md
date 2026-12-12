# docwork 설계서

현재 소스에 반영된 기능의 설계를 한곳에 묶는다. 2026-09-30 저장소 분리부터 2026-11-10까지의 작업 중 지금 소스에 남아 있는 것만 다룬다(없어진 기능은 8장). 2026-11-08 Windows 요청 V로 문장 단위 대조(145건)를 받아 고쳤고, 한/글 바이너리 분석 결과와 어긋나는 서술은 2026-11-09 REA 확정사실을 따른다(5.61). 사용법·설치·운영 절차, 실측값·판정, 패치별 파일 목록은 아래 원본 문서가 정본이며 이 문서는 구조·규칙·결정 이유만 적는다.

| 주제 | 정본 |
|---|---|
| 저장소 구성·보안 모듈 경로 | `README.md`, `AGENTS.md` |
| 한/글 COM 일괄 변환 | `hwp-convert/README.md`, 검증 보고서는 agent-memory `projects/docwork/docs/hwp-convert/` |
| NAS 문서 작업실(서버·화면·배포) | `agent-memory projects/docwork/docs/docwork-web.md`, `agent-memory projects/docwork/worklog/docwork-web.md` |
| 편집기 빌드·패치 스택 | `editor/README.md`, `docs/patch-stack.md`, `editor/upstream.lock.json` |
| 한/글 2022 실측·판정 | `agent-memory projects/docwork/docs/hancom2022-windows-verification.md`(절 번호 5.N으로 인용) |
| HFT 글꼴 구조 | `agent-memory projects/docwork/docs/hft-hmksm-analysis.md` |
| macOS·iPad 앱 | `apps/macos/README.md`, `apps/ipad/README.md`, `docs/apps/ipad-design.md`, `docs/apps/security-responsiveness.md` |
| 시험·회귀 검사 | `TESTS.md`, `REGRESSION.md` |
| 다른 기기 적용 프롬프트 | `agent-memory projects/docwork/docs/handoff.md` |
| 진행 상태 | `agent-memory projects/docwork/worklog/*.md`의 현재 상태 |

## 1. 목적과 범위

- 한컴오피스 한글 문서(HWP·HWPX)와 PDF를 다루는 업무 도구 모음이다. 세 갈래로 나뉜다.
  1. **Windows 한/글 자동화**: 설치된 한/글 2022를 COM으로 움직여 일괄 변환한다.
  2. **NAS 문서 작업실**: 문서 폴더를 색인·검색하고 브라우저에서 HWP·HWPX를 열어 고친다. 법령·논문·R&D 과제·의안·예산·통계 같은 공공 자료 조회도 한다.
  3. **편집기**: rhwp(Rust 문서 엔진 + WASM + Studio 화면)에 패치를 얹어 한/글 2022와 같은 조판·저장을 목표로 하고, NAS 웹앱·macOS 앱·iPad 앱에 같은 산출물을 넣는다.
- 범위 밖: LLM·OCR·실시간 공동편집(2026-11-07 LLM 분석 제거, 스캔 PDF는 본문 없음으로 표시만 한다), 한/글 다른 버전 호환 판정, 실제 업무 문서 처리 결과의 저장소 보관.

## 2. 공통 원칙

- **업무자료와 도구 분리.** 입력·결과는 사용자 지정 폴더나 Git 제외 `input/`·`private/`·`output/`·`work/`·`local/`에 둔다. 한컴 글꼴·변환 글꼴·업무 문서는 Git에 넣지 않는다. `tools/audit_git_documents.py`가 커밋 전(`.githooks/pre-commit`)과 CI에서 추적 문서를 검사한다(허용 픽스처 1개).
- **경로 계산.** 설치 위치를 하드코딩하지 않는다(PowerShell `$PSScriptRoot`, Python `__file__`). 한글이 든 `.ps1`은 UTF-8 BOM으로 저장하고 PowerShell 5.1·7에서 검사한다(CI는 pwsh 구문 분석과 BOM 확인, 5.1은 수동).
- **정답은 한/글 2022 실측.** 조판·글꼴·저장 판정은 Windows 한/글 2022(12.0.0.4605)에서 만든 저장본·PDF·COM 값과 대조한다. Mac은 입력 생성기·해시를 담은 요청 묶음을 만들고, Windows 세션이 결과 묶음을 돌려준다. 정적 계산값이나 구현 결과로 기대값을 정하지 않는다. REA(한컴 바이너리 분석)는 보조 근거로만 쓰고 파생 사실만 기록한다(5.35). REA 확정사실과 설계서가 어긋나면 확정사실을 따른다(사용자 2026-11-10, 5.61). 확정사실이 '확인되지 않음'으로 둔 것은 실측 근거를 유지하되 그 한정을 함께 적는다.
- **원본은 고치지 않고 패치로 얹는다.** 편집기 엔진 원본은 `editor/upstream.lock.json`의 rhwp `rhwpCommit`으로 고정하고 lock 순서의 패치로만 바꾼다. 생성물(`.generated/`, 앱의 `static`·`web`)은 직접 고치지 않는다.
- **배포는 병합으로 일어난다.** `main`은 PR로만 바뀐다(ruleset). 병합 → CI → `nas-deployer`가 Mac에서 이미지를 빌드해 NAS에 교체한다. 그래서 제품 코드 push는 검증 뒤 사용자 승인으로 한다.

## 3. 저장소 구성

| 경로 | 역할 | 실행·검사 |
|---|---|---|
| `hwp-convert/` | 한/글 COM 일괄 변환, 보안 모듈 등록(Windows) | PowerShell, `verification/` 회귀 스크립트·보고서 |
| `tools/HancomSecurityModule/` | (Git 제외) 공식 파일 경로 보안 모듈 DLL을 두는 자리 | `hwp-convert/Register-HwpSecurityModule.ps1` |
| `tools/*.py` | HFT 분석·변환, 한컴 폭 표 생성, Git 문서 감사, NAS 설정 ZIP | `tests/test_*.py`(pytest) |
| `src/docanalyzer/` | 문서 파서(HWP5·HWPX·PDF), NAS 서버(FastAPI·SQLite 색인·저장·외부 자료) | `pytest -q`(실시간 외부 호출 `live` 제외) |
| `web/` | NAS 화면(Vite·TypeScript), 편집기 임베드 | `npm run build`, `node --test` |
| `editor/` | rhwp 고정·패치 적용·WASM·Studio 빌드·산출물 manifest | `editor/cli.mjs`, `editor/tests/*.test.mjs` |
| `packages/native-host/` | 두 앱이 공유하는 `window.hwpHost` 다리와 CSP 셸 | `prepare:native`가 앱 자원으로 복사 |
| `apps/macos/` | Electron 앱(Intel x64) | `npm test`, 스모크(`HWP_MAC_SMOKE`), `dist:mac` |
| `apps/ipad/` | WKWebView 앱(iPad Pro 13" M4) | Swift 검사, XCUITest(`npm run test:ipad`), 서명 없는 IPA |
| `checks/` | NAS 이미지 저장 스모크, iPad UI 시험 | CI·`test:ipad` |
| `.github/`·`.githooks/` | CI, 커밋 전 문서 감사 | `ci.yml`, `pre-commit` |
| `Dockerfile`·`compose.yaml` | WASM·Rust 시험·Studio 시험·웹 런타임 다단계 빌드, NAS 서비스 | CI, `nas-deployer` |

## 4. 구성요소 설계

### 4.1 한/글 COM 일괄 변환(`hwp-convert/`)

- `Convert-Hwp.ps1`: `HWPFrame.HwpObject`로 `.hwp/.hwpx`를 `.hwpx`·`.pdf`로 바꾼다. 방식 `Hwp2Hwpx`·`Hwp2Pdf`·`Hwpx2Pdf`, 결과가 있으면 `Skip`·`Overwrite`.
- `-DeleteSource`는 변환 성공 뒤 원본을 휴지통 없이 삭제하므로 `-WhatIf`로 먼저 본다(원본 해시가 바뀌었거나 수정 시각을 못 옮긴 파일은 보존). 암호 문서는 건너뛰고 건수를 보고한다. 결과는 임시 파일에 쓴 뒤 교체한다.
- 결과 파일에 원본 수정 시각을 그대로 둔다(2026-10-03). 정렬·백업 도구가 변환본을 새 문서로 오인하지 않게 하기 위함이다.
- 무인 실행은 한/글의 파일 접근 확인 창이 막으므로 공식 보안 모듈을 등록한다. `Register-HwpSecurityModule.ps1`이 DLL SHA-256을 고정값과 대조하고 기존 값을 `output/hancom-security/registration-backups/`에 백업한 뒤 DLL 전체 경로를 HKCU에 쓴다. `-VerifyOnly`도 한/글 COM의 `RegisterModule`로 적용을 확인한다. 레지스트리 값이 전체 경로라 저장소를 옮기면 다시 등록한다.
- 시간 초과·복잡 문서·확장 입력 회귀는 `verification/`의 스크립트와 보고서가 근거다.

### 4.2 분석 도구(`tools/`)

- **HFT 글꼴.** `hft_inspect.py`(HMKSM.HFT 구조·윤곽 읽기, 쓰기 없음), `hft_convert.py`(HFT → 개인용 OTF/WOFF), `hft_build.py`(윤곽 묶기), `hft_hint.py`(격자 맞춤), `hft_orient.py`(윤곽 방향), `hnc_code.py`(유니코드 → 한컴 문자 코드). 결과 글꼴은 사용자 기기에만 두고 Git·배포 묶음에 넣지 않는다. 구조와 대조 범위는 `agent-memory projects/docwork/docs/hft-hmksm-analysis.md`.
- **폭 표 생성기.** `hancom_hft_widths.py`·`hancom_glyph_widths.py`·`hyhwpeq_advances.py`가 사용자 기기의 한컴 글꼴에서 글자 폭을 읽어 rhwp 패치용 Rust 표를 만든다. 패치에는 숫자 표만 들어가고 글꼴 파일은 들어가지 않는다.
- **감사·포장.** `audit_git_documents.py`(현재·과거 추적 검사, `--history`), `package_nas.py`(NAS `compose.yaml` 변경용 ZIP, 코드 배포는 nas-deployer).

### 4.3 NAS 문서 작업실(`src/docanalyzer/`, `web/`)

- **파서.** `parse_document`가 확장자로 나눈다. HWP5는 olefile로 본문 스트림을 읽고, FileHeader의 암호(0x02)·배포용(0x04) 비트가 있으면 본문 추출을 거부한다(2026-11-07). HWPX는 ZIP 압축 폭탄 한도(`check_archive_limits`)를 먼저 검사하고, manifest에 항목별 `encryption-data`가 있으면(암호·배포용) 본문 추출을 거부한다. PDF는 pypdf 텍스트이고, 빈 암호로 열리는 인쇄·복사 제한 PDF는 읽는다(AES 복호화에 `pypdf[crypto]`의 cryptography 필요, 2026-11-14).
- **서버.** FastAPI 앱 하나(`create_app`)에 비밀번호 해시 로그인·세션 쿠키, 폴더 목록, 색인(작업 단위·파일별 시간 제한 `TimedParser`, 사용자 요청이 5분 없을 때 도는 유휴 큐: 밤 시간대 전체 갱신 하루 한 번 → 큰 파일 대기열)·검색, 문서 본문 읽기·저장·업로드·삭제와 이전 버전, 정적 화면을 둔다. 저장은 버전을 남기고(문서마다 최신 20개, `KEEP_VERSIONS`) 검증한 텍스트만 색인한다.
- **외부 자료.** 법제처 법령, PubMed·KCI·OpenAlex 논문, NTIS R&D, 국회 의안, 열린재정 예산, KOSIS 통계를 각 클라이언트가 가져오고 `RemoteCache`로 캐시한다. 키는 환경 변수(`compose.yaml`)로만 받는다. 논문은 프로젝트 단위로 가져와 CSV로 내보내고, 의안과 법령은 관심 목록으로 추적하고 하루 한 번 자동 확인하며(법령은 법령ID로 시행예정·현행 판만 조회해 새 판의 공포와 시행을 각각 알림), 통계표는 저장해 증거로 쓴다. 시험은 고정 응답 픽스처로 하고 실시간 호출은 `live` 표지로 뺀다.
- **화면.** `web/`(Vite·TypeScript)가 문서 검색·법령·논문·R&D·의안·예산·통계 화면과 편집기 임베드(`createEditor`)를 맡는다. HWP·HWPX 편집은 브라우저의 rhwp WASM이 한다(서버는 바이트만 저장).
- **운영 경계.** 호스트 게시 주소는 `DOCWORK_BIND_IP`(기본 127.0.0.1):8787, 실행 사용자는 `DOCWORK_UID:GID`(필수, 이미지 기본 1000), 읽기 전용 루트·`cap_drop: ALL`·메모리 2 GB, 쓰기는 문서·자료 볼륨과 tmpfs `/tmp`(noexec)뿐이다. 개인 NAS 글꼴은 사용자가 공급한다.

### 4.4 편집기 빌드(`editor/`)

- **고정과 순서.** `upstream.lock.json`이 rhwp 커밋, 도구 버전(Node 24.21.0, Rust 1.93.1, wasm-pack 0.15.0), Rust·SDK·Studio 패치 순서, 프로필(nas·native)의 유일한 원본이다.
- **파이프라인.** `pipeline.mjs`가 원본 커밋 확인 → Rust 패치(`git apply --check`·적용) → WASM → SDK 패치·SDK 시험 → Studio 패치 → Studio 시험 → 프로필별 Studio 빌드·자원 묶음 순으로 실행한다. `artifacts.mjs`가 파일 목록·해시로 manifest와 `engineId`를 만든다.
- **두 프로필.** `build nas`(base `/rhwp/`, HwpCtrl 제외)와 `build native`(base `./`, HwpCtrl 포함, 앱용). 엔진 ID는 같다. `prepare`가 native 산출물을 두 앱 자원(`apps/macos/static`, `apps/ipad/web`)으로 옮기고 `check-native`가 해시로 일치를 확인한다. Xcode 빌드도 같은 검사를 먼저 한다.
- **Docker 층.** Rust 패치 목록과 도구만 받는 초기 층을 따로 두어 Studio 패치만 바뀌면 WASM·Rust 시험 층을 다시 만들지 않는다(2026-11-05, CI 사용량 절감).
- **로컬 명령.** `verify-local`은 pytest·편집기·웹·앱 시험과 Swift/Electron 검사를 묶는다. `--fast`(`editor:native:fast`)는 화면 확인용 WASM이며 배포·앱 설치를 막는 표시 파일을 남긴다.

### 4.5 앱(`packages/native-host/`, `apps/`)

- **공유 다리.** `window.hwpHost`가 열기·저장·닫기·최근 문서·글꼴 공급·진단을 앱에 넘긴다. 앱 틀(2026-11-23): 호스트 페이지가 문서 없을 때 시작 화면(새 문서·열기·최근 문서)과 오류 안내를 그리고, macOS는 `startScreen`·`setEdited`(미저장 표시)·`getRecentDocuments`로 시작 화면 여부·창 제목 '— 편집됨'·최근 문서를 앱과 주고받는다. 앱 설정·화면 모드는 시스템 설정과 겹치는 것을 두지 않는다(HIG, `apps/macos/README.md`). Studio 쪽은 S12(S17 통합)·S19·S26~S30 패치가 호스트 저장 확인·저장 세대·닫기·드롭 열기를 연결한다.
- **macOS.** Electron이 `127.0.0.1` 루프백 서버(47823부터 빈 포트 10개 시도)로 Studio를 띄우고, 열기·저장 대화상자를 앱이 띄워 문서마다 파일 경로를 알고 그 파일에 저장한다(S28). 번들 ID `local.nightagain.hwp-mac`, 사용자 자료 `~/Library/Application Support/한글 문서 편집기` 유지. 서명하지 않는다.
- **iPad.** WKWebView + 루프백 서버, `WebPathRules`·`SaveRules`로 탐색·저장 경로를 제한하고 외부 링크는 Safari로 넘긴다. 서명 없는 IPA를 만들어 Sideloadly로 설치한다. iOS 입력(조합·Return·공백·트랙패드·핀치)은 S2·S13·S16·S21이 맡는다. 인쇄·PDF(2026-11-10): iOS WKWebView에는 `window.print`가 없어 Studio 인쇄 화면(`print.html`)이 쪽 SVG가 든 HTML을 넘기고, 네이티브가 화면 밖 웹뷰(0.75배 확대 = CSS px→pt)에서 쪽마다 `createPDF`로 떠 PDFKit으로 합친 뒤 공유 시트(인쇄·파일에 저장)를 띄운다. 쪽 크기는 Studio가 정한 mm 크기 그대로이고 글꼴은 앱의 한컴 글꼴 `fonts.css`(macOS 인쇄와 같은 파일)다. Studio 미리 보기는 팝업 창이라 열지 않는다. macOS·NAS는 브라우저 인쇄 창에서 PDF로 저장한다(macOS 동작 사용자 확인 2026-11-10).
- **보안·반응성 과제.** 입력 기록 상한, 파일 I/O 메인 스레드 분리, 서버 요청 경계 등은 `docs/apps/security-responsiveness.md` R01~R10이 목록이다.

## 5. 편집기 기능 설계(rhwp 패치 스택)

패치별 파일·의존·정비 판단은 `docs/patch-stack.md`. 여기서는 기능 묶음별로 무엇을 왜 바꾸는지만 적는다.

### 5.1 편집 동작

- **논리 위치.** 본문 붙여넣기·상용구 삽입·인라인 개체 삭제·셀 붙여넣기가 화면 길이가 아니라 표·개체 제어를 포함한 논리 위치로 동작한다(W6~W9, S15·S18). 물리 길이와 논리 위치를 섞으면 표 뒤 입력이 엉뚱한 곳에 들어간다(5.57 점검 항목 W1, 패치 번호 아님).
- **상용구.** 본문 추출·삽입 API(W4·W8)와 메뉴·저장·한도·실패 복원(S8, S11은 S8로 통합), iOS 세션 처리(S21). 본문 상용구는 표 칸·글상자 안에서도 넣는다(W17·S34, 2026-11-10): 서식표 이식은 본문 경로와 같고 끼워 넣기는 표 칸 붙여넣기 경로(`pasteDocumentInCellByPath`)를 쓴다. 위치를 먼저 검증해 실패하면 서식표를 바꾸지 않는다. 표 칸 안 블록의 등록은 종전처럼 글자 상용구만이다.
- **한/글 방식 편집.** 단축키·메뉴·새 문서 설정(S14), 선택 붙여넣기(S22), 한/글 2022 명령·대화상자·그리기 묶음(S23 계열 `rhwp-edit-*-studio`), 표 꼭짓점 선택(S20), Mac IME 탐색(S5).

### 5.2 저장 형식 맞춤(W10 계열 `rhwp-edit-*`, 5.1~5.22)

- 한/글 2022가 만든 저장본과 같은 구조를 쓴다. 근거는 기능 목록(P1 파일 쓰기·P2 형식 요소·P3 평문 동작, §3)과 요청 B~F 실측.
  - 바탕쪽 구역 속성(양쪽·홀수·둘 다 상위 3비트), 각주 있는 쪽의 미주는 다음 쪽(5.2~5.4).
  - HWP `BORDER_FILL` 9개를 한/글 원본과 바이트 같게(5.6), 무늬 채우기 그리기(5.9).
  - C1 HWPX 변경 추적(`trackChanges`·`charTcId`), C2 쓰기 암호(대화상자 실측 각 5자 이상 — 바이너리에서 길이 제한 코드는 확인되지 않음, 저장 취소 시 복원; `ModifyPasswordInfo`는 PBKDF2-HMAC-SHA1·SHA-256 전처리 없음·16바이트, 쓰기 1,024회, 확인은 저장된 salt·반복 횟수로 재계산), C3 배포용 HWPX 열기(ODF AES-256-CBC, 시작 키 SHA-256 → PBKDF2; 반복 횟수·salt·키 길이는 manifest 선언값을 읽고 한/글이 쓰는 값은 1,024회. 열람 암호는 OpenHwp에서 찾은 17바이트 상수로 표본 16항목이 풀린 것이 근거이며, 한/글 바이너리에서 이 문자열을 ODF 키 입력으로 쓰는 참조는 확인되지 않았다 — 5.13 정정, 5.61), C4 세로쓰기, C5 줄 격자 `ceil((줄 높이+간격)/격자)`, C6 세로 셀 공백 0.5em(5.12).
  - [새 번호로 시작]을 HWP·HWPX 저장·파서에 반영(`numbering_restart`, 5.17).
  - 표 뒤 입력의 저장 줄 위치 흐름(5.20).
- 검증: 60항목 자동 재검증 60·0·0(5.7), 재저장 비교는 바이트(5.6 B5 `BORDER_FILL`)와 COM 값·쪽 그림 픽셀(5.8).

### 5.3 글꼴과 글자 폭(W1~W3, W11, W12, S1·S4·S6·S24·S25)

- **HFT.** 한/글 전용 HFT 글꼴은 측정 face(폭 표)와 화면 face(공급 글꼴)를 나눈다(W3). 새 HFT face의 종류를 보존하고(W2), 언어 슬롯별 face ID 배열을 쓴다(W5·S10). 호환 자모 U+3131~3163은 한컴 코드 0x3521~0x3553로 바탕 대체(S24, 5.24).
- **한컴 공유 TTF.** 한컴바탕·한컴돋움은 함초롬 별칭이 아니라 한/글 2022 `Shared\TTF\All`의 원본을 쓴다(5.28, 사용자 결정). 수집 도구 `apps/macos/scripts/collect-hancom-fonts.mjs`.
- **폭 출처.** 수집 TTF의 `hmtx`를 숫자 표로 고정한다(5.30). 굵게 폭은 HFT 굵게 표가 있으면 그 값만 쓰고, 없으면 1/20 em 추가(W11, 2026-11-07 이중 가산 제거). 한/글은 고른 글꼴 파일에 이미 든 효과를 요청 효과에서 빼고 남은 굵게에 HFT em 단위 정수 `(em+10)÷20`을 더한다(5.61). 편집기는 1/20 em 실수라 1 HFT 단위 미만 차이가 있다.
- **4 HU 폭 모델(W12, 5.41~5.48).** 한/글 줄 나눔은 글자 폭을 4 HU 격자 정수로 다룬다. 공백 `b = 사사오입(⌊u/2⌋ × 장평/100)`, 자간은 정수 폭에 곱하고, 줄 폭은 글자 오른쪽 끝의 최댓값이다. 1차 범위는 R1~R6, R18~R43(탭 조합·표 병합·다단 등)은 관찰만 했다. H 관문 19,469/20,285쌍(5.49). 이 모델은 실측 근거이며, REA는 한/글 본문 4 HU 계산의 진입 함수를 특정하지 못했고 HFT 폭의 1,000 단위 환산과 같은 단계라고 판명되지 않았다(5.61).
- **줄 폭 문턱(5.57 ⑤).** `T = max_{j≥1}(Σ_{m<j} adv_m + end_j)` — 줄 첫 글자의 끝만 빼고, 구역 첫 문단도 틀 경로로 나눈다(W12).
- **휴먼명조 규칙(5.50).** 영문 슬롯이 다른 글꼴이어도 휴먼명조 계열 측정 규칙을 쓰는 조건(`latin_slot_metric_family`).
- **글자 출력(5.51).** NBSP·폭 0 글자, HFT 이름 종류의 슬롯별 규칙(F3).
- **메뉴 글꼴 조합(W15·S33, 5.57 ④·5.58 T1).** 메뉴에서 고른 이름은 7슬롯에 같은 이름을 넣지 않고 이름별 face 조합(휴먼명조·가는한·신명조·신명 세명조·양재 이니셜)을 넣는다. 도구 상자·글자 모양·스타일 대화상자·다음/이전 글꼴이 같은 API를 쓴다.
- **호스트 글꼴.** 굵기·기울임 근접 face 선택(S4), 글꼴 메뉴(S6), CanvasKit 글꼴 수명·GL 컨텍스트 재사용(S3·S7), 입력 중 인접 쪽 글꼴 검색 지연(S9).

### 5.4 대체 글꼴 그리기(W14, S32, 5.54·5.59 ⑦)

- HFT만 있는 글꼴(휴먼명조·가는한 등)의 TrueType 슬롯 한자는 함초롬바탕, 그 밖 글자와 HFT의 그리스·키릴은 한컴바탕으로 재고 그린다. 레이아웃이 글자별로 정하고 CanvasKit·Canvas2D·SVG가 같은 결과를 쓴다. 표시 문자열이 따로 있는 run과 PUA 전개 run은 대체하지 않는다.

### 5.5 수식(W13, S31, 5.54·5.57)

- 수식을 HyhwpEQ 글리프(PUA·대문자 합성 기울임)로 그리고 크기·간격을 요청 R1에 맞춘다(첨자 0.68 em, Σ 1.8 em, 저장 상자 폭 가로 배율 제거). 전부 대문자 그리스 명령(`GAMMA` 등)은 첫 글자 대문자 이름으로 찾고, `cdot`은 U+22C5이며 이항 간격을 두지 않는다.
- 수식 격자(W19, 5.62): 한/글은 HYhwpEQ 수식 글자 크기(96dpi px)를 가장 가까운 짝수 ppem으로 반올림하고 글리프 전진폭을 그 ppem의 정수 px(75 HU)로 놓으며 `~`는 반올림 전 크기의 0.5em이다. 편집기도 같은 규칙이라 U2 26식 글리프 위치가 ±6 HU 안이다(수정 전 최대 1005 HU). 여러 글자 한 묶음 안의 글자 위치는 렌더러가 브라우저 전진폭으로 이어 그려 반올림하지 않는다.

### 5.6 쪽 나눔과 줄 위치(W16, 5.59)

- **한/글 규칙.** 줄은 정수 HU로 `본문 높이 > vertpos + textheight`일 때만 그 쪽에 둔다(같으면 다음 쪽). 마지막 줄의 줄 간격·문단 아래 간격은 넣지 않고, 쪽·단 첫 줄의 문단 위 간격은 넣는다.
- **적용 범위.** 새로 조판하는 글자만 구역(`fresh_text_only_section`: 저장 줄 정보 없음, 글자·서식 제어만, 또는 빈 문단의 자리차지 표 하나)에만 엄격 규칙(안전 여유 0)을 쓴다. 개체가 있는 구역은 조판 추정과 배치의 차이(21~28 px)를 가리는 300 HU 여유를 유지한다. 한/글 저장본은 저장 줄 위치를 쓰는 경로로 이미 맞으므로 바꾸지 않는다.
- **줄 위치 사슬(F1).** 문단 간격·줄 간격을 바꾸면 그 문단부터 입력·문단 나누기와 같은 사슬 재계산을 한다(문단 경계 = 앞 아래 간격 + 뒤 위 간격). 세로와 무관한 변경은 저장 줄 위치를 건드리지 않는다. 스타일 적용 경로는 제외.
- **새 문서(F2).** 새 문서는 빈 서식의 저장 줄 정보를 버려 새 재조판 구역이 된다. 다시 열 때 줄 정보가 빈 문단도 배치(layout)가 조판(typeset)과 같은 구역 판정으로 쪽 위 간격을 유지한다.
- **쪽 끝 단독 자리차지 표(W18, 5.62).** 빈 문단에 단독으로 걸린 문단 기준 세로 0·쪽나눔 없음 표: `flowWithText="0"`이면 표를 앵커 쪽에 두고 본문 아래로 넘쳐 그리며, `"1"`이면 앵커 + 바깥 여백 포함 높이 ≤ 본문 높이(등호 수용)일 때만 그 쪽이고 아니면 표만 다음 쪽 맨 위로 보내고 뒤 문단이 이 쪽을 채운다(한/글과 같음, U1 71행 모두 같음). 다른 배치(분할 허용·세로 오프셋·여러 개체)는 실측이 없어 종전 규칙이다.

## 6. 검증 체계

- **실측 요청 주기.** Mac이 `output/hancom2022-verify/request-<기호>-<날짜>/`(입력 생성기·README·`SHA256SUMS.txt`·Windows 지시문)를 만들고, Windows 세션이 `reference-<날짜>-<기호>/`(결과·`summary.json`·`MAC-HANDOFF.md`·`DOC-DRAFT.md`)와 zip·`.sha256`·`delivery-receipt.json`을 돌려준다. Mac은 해시 대조 뒤 편집기와 대조해 검증 문서에 절을 더한다. 요청 B~U가 이 방식이다.
- **경로별 대조.** 같은 입력을 세 경로(한/글 저장본 열기, 줄 정보 제거 뒤 열기·재저장, 편집기 입력)로 잰다.
- **관문.** 실측 줄 폭 문턱 176건, H 관문(4 HU 모델 쌍), 저장 줄 정보 경로 sweep 631문서 쪽 수·항목 변화 0(전체 sweep 633건 중 9건은 이전부터 ERR), 줄 정보 제거 sweep의 본문 넘침, S3·T3 79건, 수식·메뉴 probe.
- **단계마다 재검증(작업 관례, 정의 문서 없이 작업노트 실행 기록이 근거).** probe 재대조 → 독립 diff 리뷰 → Docker `rust-tests`(lib·통합)·`npm run editor:native`(Studio 시험)·`studio-node-tests`·`prepare`+`check-native`·`node --test editor/tests/*.test.mjs` → 앞 단계 probe 재실행 → 검증 문서·작업노트 → 감사 → 로컬 커밋. 결함 시험은 수정 전 실패·수정 뒤 통과를 확인한다.
- **CI.** 모두 GitHub 호스팅 실행기다(공개 저장소, self-hosted 없음). `changes`(ubuntu): 문서(md·LICENSE·`docs/`)만 바뀌었는지 판정하고, 그러면 `test`는 저장소 규칙 단계(문서 추적 감사·`repo-rules`·`patch-stack` 시험·`CLAUDE.md`·BOM)만 돌고 나머지 작업은 job `if`로 건너뛴다(건너뛴 작업은 성공으로 보고). `changes`가 실패하면 출력이 비어 모두 실행한다. 문서만 바뀐 main push는 `paths-ignore`로 실행을 만들지 않는다(nas-deployer가 최근 실행 20개만 보기 때문). `test`(ubuntu): 문서 추적 감사, `CLAUDE.md` 연결 파일 검사, pytest, Node 시험(편집기·웹·iPad 스크립트), `editor:nas`, `studio-node-tests`, 런타임 이미지와 NAS 저장 스모크, PowerShell 문법(pwsh)·BOM. `rust`(ubuntu): `rust-tests`. `rust-lint`(ubuntu): 원본 rhwp CI와 같은 clippy 세 명령을 `-D warnings`로(`rust-lint`), 명령마다 matrix 작업(root·wasm·workspace)으로 나눠 동시에 돌고 각 결과를 캐시에 남긴다. `native`(ubuntu): `editor:native`·`prepare:native` 자원을 만들어 아티팩트로 넘긴다. `macos`(macos-latest): `npm test --prefix apps/macos`와 Electron 화면 점검, 점검을 matrix 작업 둘(app·long, 목록은 `editor/app-checks.mjs`)로 나눠 동시에 돈다. 실행기가 모자라 셋 이상으로 늘리지 않는다. 각 작업의 디스크 비우기는 뒤에서 돌려 다른 단계를 막지 않는다.

## 7. 남은 것

- **push 차단 항목 해소(2026-11-10, 5.62).** U1 쪽 끝 자리차지 표(W18)와 U2 수식 글리프 격자(W19)를 고쳤다. 남은 작은 차이: 저장 줄 정보 경로에서 넘친 `flowWithText="0"` 표의 위끝이 한/글보다 위 바깥 여백(283 HU)만큼 위다.
- **미검증(필요 환경).** iPad 실기기 입력·파일 제공자, 실제 호스트 글꼴의 픽셀 비교, 한/글 편집 UI 조작(수식 대화상자 등), 4 HU 모델 R18~R43 범위, 한/글 다른 버전.
- **REA 확정사실에서 나온 미검증(5.61).** C2 쓰기 암호 해시 입력이 한/글에서는 ANSI 문자열 슬롯이라 비ASCII 암호는 편집기(UTF-8)와 다를 수 있다(ASCII만 실측 일치). 배포용 HWPX의 `BinData` 항목 처리(ZipCrypto 분기)는 그림 든 표본으로 확인하지 않았다. 시작 키가 SHA-1로 선언된 ODF 암호 HWPX는 편집기가 거부한다.
- **앱 과제.** `docs/apps/security-responsiveness.md` R01~R10.

## 8. 이력 요약

- **2026-09-30** `claude-workspace`에서 한컴·PDF 도구를 분리해 저장소를 만들었다(`hwp-convert/`, `tools/HancomSecurityModule/`, 문서 감사·CI·훅). Windows·Mac 이관 검증.
- **2026-10-03** 변환본에 원본 수정 시각 보존.
- **2026-10-08 이후** 프로젝트 설정 정리, 라이브러리 사본 제거(olefile은 의존성으로). 확장 순서는 NAS 문서 작업실(10-10) → macOS·iPad 앱(10-15) → 공통 편집기 `editor/`(10-18).
- **2026-10-23~11-08** 한/글 2022 실측 대조(검증 문서 5.1~5.60): 저장 형식 → 글꼴·폭 → 4 HU 모델 → 수식·대체 글꼴 → 줄 폭 문턱·메뉴 글꼴 → 쪽 끝.
- **없어진 것.** docanalyzer CLI·LLM 분석·`.env.example`(2026-11-07), Codex `hwp-mcp` 고정 설정(2026-10-08 제거, `.codex/config.toml` 2026-11-08 삭제), 보고서 작성 지침(2026-11-03)·보고서 작업노트(2026-11-05) 이관, `docs/hancom2022-compat-design.md`(2026-11-08, 이 문서로 통합), 변환 스크립트 과거 사본·진단 라이브러리 사본(2026-10-08), Process Monitor 묶음(2026-10-23). 기록은 Git 이력에만 있다.

## 9. 빌드·배포 흐름

1. 패치 수정 → `npm run editor:native`(engineId 출력) → `npm run prepare:native` → `node editor/cli.mjs check-native`.
2. macOS 시험용: `npm ci --prefix apps/macos`(처음 한 번) → `npm run dist:mac --prefix apps/macos` → `apps/macos/dist/`(dmg·zip, 서명 없음). `predist:mac`이 자원 일치를 먼저 검사한다.
3. iPad 시험용: 서명 없는 archive(Xcode가 빌드 전에 manifest·hash로 공통 자원 일치 검사) → `apps/ipad/build/HwpEditor.ipa` → Sideloadly 설치.
4. NAS: PR 병합(`main` push 이벤트) → CI → `nas-deployer`가 Mac에서 빌드·NAS 교체(`agent-memory projects/docwork/docs/docwork-web.md` 'NAS 배포'). 상태 확인은 Mac 터미널 `cat /opt/nas-deployer/status/status.json`(sudo 불필요. 갱신 지연 시 판단과 대체 명령은 nas-deployer README '상태 확인').
