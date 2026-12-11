# 한글 문서 편집기 (macOS Intel)

HWP·HWPX 문서를 열고 편집·저장하는 macOS 앱. 문서 엔진과 편집 화면은 오픈소스 rhwp 0.9.2(MIT)이고,
이 폴더는 그것을 macOS 앱으로 묶는 Electron 껍데기다.

본 제품은 한컴의 HWP 문서 파일(.hwp) 공개 문서를 참고하여 개발하였습니다. 자세한 고지는 [NOTICE.md](NOTICE.md).

## 기능

- 열기: `.hwp`(HWP 5.0), `.hwpx`(OWPML). Finder 두 번 클릭·Dock에 끌어 놓기·파일 메뉴
- 열기(파일 메뉴 ⌥O·Studio 화면의 열기)는 macOS 열기 대화상자를 쓴다(여러 개 선택 가능). 앱을 켜면 생기는 빈 창에 손대지 않았으면 그 창에 열고, 아니면 새 창에 연다. Finder 열기·끌어다 놓기도 같다
- 다시 열기: macOS 시스템 설정 '데스크탑 및 Dock › 앱 종료 시 윈도우 닫기'가 꺼져 있으면 종료 때 열려 있던 문서를 다음 실행에 다시 연다(앱 설정은 따로 두지 않음, `open-state.js`). 앱이 경로를 아는 문서만 대상이다: Studio 화면 안의 열기 단추·다른 이름으로 저장으로 연 위치는 빠진다
- 시작 화면: 문서 없이 앱을 켜면 문서 창 안에 새 문서·열기·최근 문서를 보인다(설정 '시작할 때'를 '빈 새 문서 열기'로 바꾸면 보이지 않음). Studio가 문서 복구 같은 대화상자를 띄우면 시작 화면을 닫는다
- 최근 문서: 앱이 경로를 아는 문서(열기·저장 대화상자, Finder, 끌어다 놓기)만 사용자 자료 폴더 `recent-documents.json`에 남긴다. 목록에 있는 경로만 다시 열며 없는 파일은 보이지 않는다
- 창 제목: 파일 이름과 파일 아이콘(제목 위에서 ⌘ 클릭하면 위치), 저장하지 않은 변경이 있으면 '— 편집됨'과 닫기 단추 안 점(macOS 표준)
- 설정(⌘,): 한 화면 설정 창 '한글 문서 편집기 설정'. 시작할 때, 최근 문서 개수(5·10·20)와 목록 지우기, 편집기 환경 설정 열기, 진단 실행. 바꾸면 바로 저장한다(`settings.json`). 화면 모드와 문서 다시 열기는 macOS 설정을 따르므로 두지 않는다
- 진단 실행(설정 창·Studio 도구 메뉴): 앱·편집기·글꼴 상태를 사용자 자료 폴더 `diagnostics/diag-<시각>.json`에 쓰고 Finder에 보인다. 문서 내용·이름·경로는 넣지 않는다
- 편집: 글자·문단 모양, 표, 그림, 도형, 머리말·꼬리말, 각주 등 rhwp Studio 편집 기능 전체
- 저장: HWP·HWPX. 연 파일과 다른 이름으로 저장한 파일은 ⌘S로 그 파일에 덮어쓴다(이름이 아니라 경로로 구별하고, 링크는 실제 파일을 바꾸며 권한을 유지, `host-save.js` `writeOpenedFile`). 저장 위치는 macOS 저장 대화상자로 고르며, 다른 창에서 열려 있는 파일에는 저장하지 않는다
- 문서 닫기: ⌘W(또는 Studio 메뉴). 미저장 확인 뒤 그 문서 창을 닫는다
- 끌어다 놓기: 편집 화면에 문서를 끌어다 놓으면 Finder 열기처럼 새 창에 연다(Dock 아이콘에 놓아도 같음)
- 메모: 입력 메뉴의 '새 메모'로 쪽 오른쪽 상자에 바로 쓴다. 상자의 글을 누르면 고치고, '댓글'로 댓글을 달며, 마우스 오른쪽 단추로 지운다. 다른 곳을 누르거나 Esc를 누르면 반영된다. 보기 메뉴의 '메모'에서 숨길 수 있다
- PDF 내보내기(⇧⌘E), 인쇄(⌘P)
- 상용구(한/글과 같은 쓰임): 블록을 잡고 Option+I(Windows Alt+I)로 등록, 준말을 치고 Option+I로 본말로 바꿈, 입력 메뉴의 '상용구 목록'(⌘F3)에서 넣기·지우기·파일 내보내기·가져오기. 글자 상용구는 글자만, 본문 상용구는 서식·표째 담는다. 목록은 기기마다 앱 안에 두고 기기 사이에는 내보낸 파일로 옮긴다. Windows 한/글 상용구는 `node scripts/import-hwp-autotext.mjs <...\HNC\User\Hwp\60> 상용구.json`으로 바꾼 뒤 가져온다
- 서식 유지: 줄바꿈·쪽 나눔은 엔진 내장 글꼴 정보로 계산하고, 화면은 앱에 넣은 글꼴과 CanvasKit으로 그린다.
  Windows와 macOS에서 같은 배치가 나오도록 하는 구조다(아래 "확인된 범위" 참고)

## 구성

| 경로 | 내용 |
|---|---|
| `main.js` | 앱 수명, 메뉴, Finder 열기, 권한, 닫기 확인 |
| `window-guard.js` | 앱 창·자식 창의 새 창·탐색 정책(인쇄 미리보기만 허용, 외부 주소는 기본 브라우저로) |
| `host-save.js` | 메뉴 명령 실행과 다운로드 저장의 호스트 쪽 처리 |
| `open-state.js` | 종료 때 열린 문서 목록 저장·다시 열기(사용자 자료 폴더 `open-documents.json`) |
| `app-state.js` | 앱 설정·최근 문서 목록 정리와 저장(`settings.json`·`recent-documents.json`) |
| `settings.html`, `settings.js`, `settings-preload.cjs` | 설정 창(⌘,) 화면과 그 창에만 여는 IPC |
| `server.js` | 127.0.0.1 정적 서버. rhwp SDK가 http(s) origin만 허용해서 필요 |
| `preload.cjs`, `../../packages/native-host/host.js` | 메뉴 명령·Finder 파일을 Studio로 전달 |
| `static/studio/` | rhwp Studio 빌드 결과(글꼴 포함, 외부 웹폰트 끔) |
| `static/sdk/` | `@rhwp/editor` SDK |
| `scripts/sync-studio.mjs` | 공통 manifest를 검사하고 두 앱 자원을 함께 준비 |
| `scripts/*-check.cjs` | Electron으로 앱을 띄워 돌리는 점검(편집·입력·글꼴·창·메뉴 저장 등, 아래 '실행 점검') |

## Mac에서 빌드 (Intel, macOS Tahoe)

준비물: Docker Desktop, Node.js 24.21.0. 저장소를 복제한 뒤 루트에서 실행한다.

```bash
npm run editor:native
npm run prepare:native
npm ci --prefix apps/macos
npm start --prefix apps/macos
npm run dist:mac --prefix apps/macos
```

결과는 `apps/macos/dist/`에 생성된다. 번들 ID `local.nightagain.hwp-mac`과 사용자 데이터 `~/Library/Application Support/한글 문서 편집기`를 유지한다. 설치본은 실행을 끝내고 기존 앱을 백업한 뒤 교체한다. 자료 폴더를 지우지 않는다.

서명하지 않은 앱이다. 같은 Mac에서 빌드한 앱은 바로 열린다. 다른 Mac으로 옮겨 "확인되지 않은 개발자" 경고가 나오면
시스템 설정 → 개인정보 보호 및 보안 → "그래도 열기"를 누른다.

## 실행 점검

문서를 열고 쪽 수·HWP/HWPX 저장을 확인한 뒤 화면을 PNG로 남기고 종료한다.

```bash
HWP_MAC_SMOKE=/tmp/hwp-smoke npx electron . static/studio/samples/biz_plan.hwp
```

`/tmp/hwp-smoke/smoke.json`(쪽 수·저장 크기·콘솔 기록), `screen.png`, `roundtrip.hwpx`가 생긴다. 패키징한 앱은 `HWP_MAC_SMOKE=... dist/mac/HwpEditor.app/Contents/MacOS/HwpEditor <문서>`로 같은 점검을 한다.

아래 점검 가운데 자동으로 도는 것은 저장소 폴더에서 묶음으로 돌린다(목록은 `editor/app-checks.mjs`, CI도 같은 명령). 결과를 내지 않고 끝나거나 앱이 부르는 IPC에 답하지 않으면 실패다. 어느 점검이든 화면 자원이 지금 소스로 만든 것이 아니면 시작하지 않는다(`npm run editor:native:fast`로 다시 만든다):

```bash
node editor/cli.mjs app-checks hancom2022   # 묶음을 빼면 전부
```

편집 점검(CDP로 한글 조합을 흉내 냄):

```bash
npx electron scripts/edit-check.cjs
```

```bash
npx electron scripts/typing-check.cjs static/studio/samples/kps-ai.hwp 30
```

앞의 것은 조합+Enter·Backspace·방향키·Home·공백과 실사용 시나리오(숫자·문장부호, 선택 뒤 덮어쓰기, 문단 중간 Enter, 되돌리기 뒤 이어 치기, 표 칸·Tab, 77쪽 문서 중간)의 문단 내용, 뒤의 것은 한글 입력 순서와 글자 단계별 처리·화면 반영 시간(`TYPING_PROFILE=1`이면 CPU 상위 함수)을 본다. 표 칸 시나리오는 표 시험 문서를 인자로 줄 때만 돈다(`npx electron scripts/edit-check.cjs <표 문서.hwpx>`, 첫 문단은 글이고 그 아래 표).

실제 macOS 한글 입력기 점검(같은 실사용 시나리오를 System Events 가상 키 코드로 빠르게 침): 실행하는 앱에 손쉬운 사용 권한이 필요하고, 화면이 잠기지 않은 상태에서 실행 중 키보드·마우스를 쓰지 않는다. 시험 창이 맨 앞이 아니면 키를 보내지 않는다.

```bash
npx electron scripts/ime-check.cjs <입력 소스 도구(tis)> <끝나고 되돌릴 입력 소스 ID> [표 문서.hwpx]
```

글꼴 표시 점검: 같은 문서를 글꼴 공급을 켠 창과 끈 창에 열어 쪽마다 맨 위 두 줄(한글·영문)의 화면 픽셀을 비교한다. 같으면 그 줄은 공급 글꼴이 아닌 대체 글꼴로 그려진 것이다(Studio 글꼴 결정 추적은 굵기·기울임 face가 여럿인 글꼴을 잘못 보고해 화면으로 판정).

```bash
npx electron scripts/font-check.cjs <쪽마다 시험 줄을 둔 문서> <출력 폴더> [쪽별 이름 목록.json]
```

상용구 점검(CDP 입력): 상용구 파일을 넣고 준말+Alt+I(글자·본문·표), 되돌리기, 블록 등록, 목록을 본다. 실제 입력기의 조합 중 Option+I는 `ime-check.cjs`의 '상용구 Option+I'.

```bash
npx electron scripts/autotext-check.cjs <import-hwp-autotext.mjs로 만든 상용구.json>
```

한컴 단축키·기본 용지 점검(CDP 키): ⌘Y 줄 지우기·⌘Z, ⌘N,T 표 만들기, 표 상용구(빈헤드) 뒤 캐럿이 실제 입력 줄에 있는지, 그 표(글자처럼 취급) 마지막 셀에서 →·↓가 표 바로 뒤로 나가는지, 빈 줄이 든 블록에 ⌘]·⌘Z가 듣는지, 편집 용지 가로를 "새 문서의 기본값"으로 저장한 뒤 새 문서·다시 읽은 뒤·본문 상용구 뒤에도 가로인지 본다.

```bash
npx electron scripts/hancom-check.cjs <상용구.json>
```

보안 경계 점검(두 서버 공통 CSP, 새 창은 인쇄 미리보기·하이퍼링크용 빈 창만, 외부 주소는 기본 브라우저로, 브리지는 최상위 호스트 페이지에만, 렌더러가 죽으면 다시 불러와 Studio '문서 복구' 창). 외부 주소는 실제로 열지 않고 기록만 한다:

```bash
npx electron scripts/window-check.cjs
```

오류 안내 패널·메뉴 저장 점검(코드 리뷰 R07·R08, 2026-10-18). 패널이 4가지 창 크기(iPad 폭 포함)에서 화면 안·맨 위·편집 영역 크기 불변인지, 메뉴 저장이 앱의 저장 대화상자로 고른 파일에 쓰는지, 그 파일에 쓰지 못할 때 다운로드가 끝나야만 저장 완료인지(저장 뒤 입력·취소는 미저장 유지), 가로 쪽 문서의 'PDF로 내보내기'가 가로 PDF 쪽(842×595pt)으로 나오는지(2026-11-12)를 본다. 저장 대화상자는 대역을 쓰므로 실제 대화상자 조작은 사람이 확인한다. `HWP_STATIC=<폴더>`로 다른 `static`을 점검할 수 있다:

```bash
npx electron scripts/error-panel-check.cjs
npx electron scripts/menu-save-check.cjs
```

열기·저장 점검(실제 `main.js`, macOS 대화상자만 대역). 두 폴더의 같은 이름 문서가 각자의 파일에만 저장되는지, 다른 이름으로 저장한 뒤의 저장이 새 파일에 가는지, 취소하거나 다른 창이 연 파일을 고르면 아무것도 쓰지 않는지를 본다:

```bash
npx electron scripts/file-dialog-check.cjs
```

메모 점검: 쪽 옆 상자의 모양과 입력·편집·댓글, 쓰던 메모가 저장에 들어가는지를 본다. `MEMO_SHOTS=<폴더>`면 화면을 남긴다:

```bash
npx electron scripts/memo-check.cjs
```

메뉴 명령은 `host-save.js`의 `runCommandInWindow`가 `executeJavaScript(…, true)`로 화면에서 실행해 메뉴 클릭의 사용자 활성화를 이어 준다(활성화 검사·CSP·IPC 보호는 그대로). 다운로드 저장은 `attachDownloadSave`가 `will-download`의 `done`이 `completed`일 때만 저장 파일의 크기·SHA-256을 Studio `notifySaved`로 알린다.

## 한컴 글꼴

한컴오피스 2022의 TTF와 HFT 변환본, Windows 글꼴(맑은 고딕·굴림/돋움·바탕/궁서·Calibri)을 `../../local/hancom-fonts/`에 넣었다(2026-10-29 Mac 확인: 359 face, 352파일 509MB). HFT 변환본 수집은 `node scripts/collect-hancom-fonts.mjs --hft <TTF 출력 폴더>`로 실행한다.
한컴 글꼴은 한컴오피스 사용권에 묶여 있으므로 이 앱은 본인 기기에서만 쓰고 배포하지 않는다.

- 수집: Windows에서 `node scripts/collect-hancom-fonts.mjs` → 글꼴 복사, `manifest.json`·`fonts.css` 생성
  - 대상: 함초롬(`HAN*`), 한컴바탕·한컴돋움(`HBATANG`·`HDOTUM`), 한양(`H2*`, `HYHWPEQ`), 한컴 고딕·산뜻돋움·말랑말랑·훈민정음, 휴먼(`HMF*`, `HMK*`), `HANWing2`, Windows `malgun*.ttf`·`gulim.ttc`·`batang.ttc`·`calibri*.ttf`·`times*.ttf`·`arial*.ttf`(한/글 문서가 흔히 씀. Microsoft 글꼴이므로 같은 이유로 본인 기기에서만 쓴다, 2026-10-16 사용자 결정, Times New Roman·Arial은 2026-10-22 추가)
  - 기본 폴더: `C:\Windows\Fonts`, 사용자 글꼴 폴더, 한컴오피스 2022 `HOffice120\Shared\TTF\{Hwp,All}`(한글이 설치 없이 직접 읽는 HMK*·HBATANG·HDOTUM, 요청 H). 앞 폴더 글꼴이 이미 가진 이름이면 공유 폴더 사본(`HMKMOLD`)과 HFT 변환본(`HFT-*`)은 넣지 않는다(한글도 TTF로 그림)
  - 옛 한컴 이름: 한컴바탕·Haansoft Batang은 `HBATANG`, 한컴돋움·Haansoft Dotum은 `HDOTUM`이 갖는다(2026-10-29 사용자 결정). 그 파일이 없을 때와 새바탕·새돋움만 함초롬(`HANBatang*`·`HANDotum*`)의 별칭으로 붙인다(`OLD_NAME_FILES`, 2026-10-22 결정). 2026-10-22 점검(표본 300개)에서 이 이름들이 글꼴 없이 Noto Sans KR로 그려진 문서는 한컴바탕 17·Haansoft Batang 8·한컴돋움 7·Haansoft Dotum 9개였다
  - HFT: 한컴 HFT 이름 209개 중 202개에 변환본이 있다(없음: HY둥근고딕·고딕·시스템 간자/약자·한글 풀어쓰기는 비트맵 전용 또는 원본 없음, 한양궁서 Oblique·한양중고딕 Italic은 별도 face 없음). '#'로 시작하는 이름은 영문·기호용 짝 글꼴, `…V`는 일본어 세로쓰기용, `…간자/약자`는 한자 전용이라 원래 한글·영문 글자가 없다
  - 1995년 한양 글꼴은 cmap 마지막 구간 값이 잘못돼(0xFFFF→65535) Chromium이 글꼴 전체를 거부한다. 앱에 넣는 사본만 그 값 하나를 표준값으로 고친다(원본 불변).
- 압축: `~/docwork/.venv/bin/python scripts/compress-hancom-fonts.py static/hancom-fonts ../../output/hft/woff2-<새 이름>`으로 새 폴더를 만든다(`fonttools[woff]` 필요). TTF는 WOFF2로, TTC와 30MiB를 넘는 TTF는 그대로 복사하며 메트릭·문자표·이름을 재검증한다. 기존 출력 폴더는 거부하고 원본은 바꾸지 않는다. 앱에 반영할 때 기존 `static/hancom-fonts`를 휴지통으로 옮긴 뒤 새 폴더를 그 자리에 옮긴다. 저장·전송 크기만 줄며 압축 해제 뒤 상주 메모리 감소를 보장하지 않는다. 30MiB 기준은 CanvasKit의 FreeType이 풀었을 때 그보다 큰 WOFF2를 열지 못해서다(HBATANG, 검증 문서 5.28).
- 화면: `static/host.js`가 Studio의 호스트 글꼴 공급자(`rhwpStudio.fonts.setProvider`)에 목록을 등록한다. 문서가 쓰는 글꼴만 필요할 때 읽는다.
- 인쇄·PDF: `preload.cjs`가 Studio의 `print.html`에 `fonts.css`를 붙인다. Studio는 인쇄 전에 `document.fonts.ready`를 기다린다.
- PDF로 내보내기(2026-11-12): macOS 인쇄 창은 쪽 방향을 따르지 않고 기본 용지(A4 세로)에 가로 쪽을 돌려 찍는다. 그래서 `preload.cjs`가 인쇄 미리보기 창이 아닌 `print.html`의 `window.print()`를 가로채 화면 HTML을 메인 프로세스로 넘기고, `host-save.js`의 `exportPdf`가 보이지 않는 창에서 `printToPDF({ preferCSSPageSize: true })`로 쪽마다 Studio가 정한 크기·방향의 PDF를 만들어 저장 대화상자로 저장한다(iPad `PrintPDF.swift`와 같은 방식). 이 경로는 macOS 인쇄 창을 열지 않으므로 Studio PDF 안내 문구('대상 → PDF로 저장')는 Mac에서 맞지 않는다. 인쇄(⌘P)는 그대로 macOS 인쇄 창을 쓴다.
- 줄바꿈·쪽 나눔은 글꼴 공급과 무관하게 rhwp 내장 폭 정보로 계산한다.
- rhwp는 한컴 대체표대로 일부 HFT 이름을 TTF 이름으로 바꿔 그린다(`산세리프`→Calibri, `신명 태그래픽`→HY그래픽, `양재 튼튼B`→양재튼튼체B). Calibri는 Windows 글꼴로 넣고, 나머지 두 이름은 `collect-hancom-fonts.mjs`의 `RHWP_TTF_TARGETS`가 같은 디자인 HFT 변환본의 별칭으로 붙인다(다른 글꼴이 그 이름을 가지면 그 글꼴을 쓰고 별칭을 뗀다)
- 글꼴 없이 빌드하려면 `../../local/hancom-fonts/` 폴더를 휴지통으로 옮긴다. 그러면 Noto·나눔·Pretendard 등으로 대체해 그린다.

## 확인된 범위 (2026-10-15, Windows 11에서 실행)

- `biz_plan.hwp` 6쪽: 열기·화면 표시·HWPX 저장 후 재열기 6쪽
- `form-002.hwpx` 10쪽: 열기·HWPX 저장 후 재열기 10쪽
- 한컴 글꼴: 화면에서 함초롬바탕·HY헤드라인M으로 그려짐(화면 캡처 비교), 인쇄 화면에서 31개 글꼴 계열 모두 읽힘
- Mac 추가 확인(2026-10-15): 77쪽 열기·HWP/HWPX 저장, 휴먼명조 표시, HFT 패치 WASM으로 새 HFT 종류 저장·기존 글꼴 레코드 보존. HCI·BT 영문 글꼴 치환과 전체 HFT 화면 일치는 남아 있다(상태 원본: 비공개: agent-memory `projects/docwork/worklog/editor-consolidation.md`).
- Mac 확인(2026-10-16): 패키징 앱(`HwpEditor.app`) 77쪽 열기·HWP/HWPX 저장·인쇄 글꼴 230개 로딩. 편집 점검 5개 시나리오 통과. 한글 입력: 새 문서 30자 2.3초(화면 반영 p90 24ms), 77쪽 문서 글자 단계 처리 평균 17ms·반영 중앙값 64ms(수정 전 861ms·1,753ms)
- Mac 확인(2026-10-16 오후): 편집 점검 11개 시나리오 통과(실사용 6개 추가). 실제 한글 입력기 키 코드 입력은 새 문서·77쪽 문서 문장 입력만 통과(실사용 시나리오는 화면 잠금으로 미실행). HFT 이름 209개를 글꼴 메뉴 경로로 적용·저장하면 208개가 HWPX·HWP 모두 HFT 종류로 저장(휴먼옛체는 한컴 TTF로도 설치되는 이름이라 의도대로 TTF). 화면: 변환본이 있는 202개 모두 글꼴에 있는 한글·영문을 공급 글꼴로 그림(rhwp 대체표 대상은 별칭·Calibri로, 필기는 합본으로 해결. 변경 전후 209·48·9·77쪽 문서의 쪽 수·쪽 SVG 글자 좌표 동일). 12개 글꼴×보통·굵게·기울임·굵은기울임 48쪽 중 46쪽 공급 글꼴(남은 2쪽은 영문 전용 글꼴의 한글 줄)
- 상용구 실제 입력기(2026-10-16): 입력기가 Option+I를 글자로 넣어(한글 조합 중 'i', 영문 자판 데드 키 'ˆ') 처음엔 바뀌지 않던 것을 고쳐 조합 중·확정 뒤·영문 자판·되돌리기 통과. 입력 소스 전환(한영)은 자동 시험으로 믿을 만하게 재현되지 않아 결과만 기록한다
- 실제 macOS 한글 입력기(2026-10-16, `ime-check.cjs` 가상 키 코드): 처음 실행에서 조합 중 ←·↑·Shift+←가 두 칸 움직이고 조합 중 ⌘Z로 글자가 깨지는 버그를 찾아 고침(위 패치). 수정 뒤 15개 통과 — 숫자·문장부호, 쌍자음, 조합 중 지우기, 문단 중간 Enter, 선택 덮어쓰기, 되돌리기, 조합 중 ←·↑·Tab, 한영 전환, 표 칸·Tab, 77쪽 중간, 빠른 입력(초당 약 53타로 문장 3번, 새 문서·77쪽 모두 누락·순서 꼬임 없음)
- ○ 글꼴 지정(2026-10-17): 사용자가 ○에 휴먼명조를 지정할 수 없다고 알림. `kps-ai.hwp`에서 휴먼명조는 한글 목록 8번, 기호 목록 8번은 함초롬바탕이라 툴바(전체 언어)로 지정하면 ○(기호 언어)만 함초롬바탕이 됐음. 수정 뒤 툴바 경로(⌘A→휴먼명조)로 ○의 7개 언어 글꼴 모두 휴먼명조, HWP·HWPX 저장 왕복 유지, 화면에서 ○를 공급 글꼴로 그림(화소 비교). 쪽 SVG 77·209쪽 불변, 편집 11개·상용구 점검 통과
- 확인 안 됨: 사용자가 직접 치는 실제 사용(가상 키 코드는 사람 입력과 시점이 다를 수 있음), 한글 2022 출력(PDF)과의 전체 화면 일치, Finder 연결, 인쇄·PDF 대화상자 결과물

## rhwp 갱신

고정 커밋·도구 버전·패치 순서는 저장소 루트의 `editor/upstream.lock.json`이 원본이다. 공통 WASM과 SDK를 Docker에서 빌드한다. 이 앱의 `static/` 전체는 생성물이므로 직접 수정하거나 Git에 넣지 않는다.

```bash
# docwork 루트
npm run editor:native
npm run prepare:native
node editor/cli.mjs check-native
```

NAS는 `npm run editor:nas`로 별도 프로필을 만든다. 두 프로필은 같은 엔진 ID를 쓰며 URL base와 HwpCtrl 포함 여부만 다르다. 앱 호스트 변경은 `packages/native-host/`에, 엔진 변경은 `editor/`에 한다. 자세한 명령·검증·복구는 [공통 편집기 안내](../../editor/README.md)를 따른다.
