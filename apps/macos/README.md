# 한글 문서 편집기 (macOS Intel)

HWP·HWPX 문서를 열고 편집·저장하는 macOS 앱. 오픈소스 rhwp(MIT)의 문서 엔진과 편집 화면을 Electron으로 묶는다.

본 제품은 한컴의 HWP 문서 파일(.hwp) 공개 문서를 참고하여 개발하였습니다. 자세한 고지는 [NOTICE.md](NOTICE.md).

## 기능

- 열기: `.hwp`(HWP 5.0), `.hwpx`(OWPML). Finder 두 번 클릭·Dock에 끌어 놓기·파일 메뉴
- 열기(파일 메뉴 ⌥O·Studio 화면의 열기)는 macOS 열기 대화상자를 쓴다(여러 개 선택 가능). 앱을 켜면 생기는 빈 창에 손대지 않았으면 그 창에 열고, 아니면 새 창에 연다. Finder 열기·끌어다 놓기도 같다
- 다시 열기: macOS 시스템 설정 '데스크탑 및 Dock › 앱 종료 시 윈도우 닫기'가 꺼져 있으면 종료 때 열려 있던 문서를 다음 실행에 다시 연다(앱 설정은 따로 두지 않음, `open-state.js`). 앱이 경로를 아는 문서만 대상이다: Studio 화면 안의 열기 단추·다른 이름으로 저장으로 연 위치는 빠진다
- 시작 화면: 문서 없이 앱을 켜면 문서 창 안에 새 문서·열기·최근 문서를 보인다(설정 '시작할 때'를 '빈 새 문서 열기'로 바꾸면 보이지 않음). Studio가 문서 복구·암호 입력 같은 대화상자를 띄우면 시작 화면을 닫고, 거기서 연 문서가 열리지 않거나 열기를 취소하면 다시 보인다
- 최근 문서: 앱이 경로를 아는 문서(열기·저장 대화상자, Finder, 끌어다 놓기)만 사용자 자료 폴더 `recent-documents.json`에 남긴다. 목록에 있는 경로만 다시 열며 없는 파일은 보이지 않는다
- 창 제목: 파일 이름과 파일 아이콘(제목 위에서 ⌘ 클릭하면 위치), 저장하지 않은 변경이 있으면 '— 편집됨'과 닫기 단추 안 점(macOS 표준)
- 설정(⌘,): 한 화면 설정 창 '한글 문서 편집기 설정'. 시작할 때, 최근 문서 개수(5·10·20)와 목록 지우기, 편집기 환경 설정 열기, 진단 실행. 바꾸면 바로 저장한다(`settings.json`). 화면 모드와 문서 다시 열기는 macOS 설정을 따르므로 두지 않는다
- 진단 실행(설정 창·Studio 도구 메뉴): 앱·편집기·글꼴 상태를 사용자 자료 폴더 `diagnostics/diag-<시각>.json`에 쓰고 Finder에 보인다. 문서 내용·이름·경로는 넣지 않는다
- 편집: 글자·문단 모양, 표, 그림, 도형, 머리말·꼬리말, 각주 등 rhwp Studio 편집 기능 전체
- 저장: HWP·HWPX. 연 파일과 다른 이름으로 저장한 파일은 ⌘S로 그 파일에 덮어쓴다(이름이 아니라 경로로 구별하고, 링크는 실제 파일을 바꾸며 권한을 유지, `host-save.js` `writeOpenedFile`). 저장 위치는 macOS 저장 대화상자로 고르며, 다른 창에서 열려 있는 파일에는 저장하지 않는다
- 문서 닫기: ⌘W(또는 Studio 메뉴). 미저장 확인 뒤 그 문서 창을 닫는다
- 저장 실패: 까닭(빈 공간·권한·끊긴 디스크 등)을 알린 뒤 저장할 다른 위치를 묻는다. 그 저장까지 실패해도 알린다. 문서는 저장하지 않은 채 창에 남는다
- 문서 복구: 비정상 종료 뒤 창을 열면 자동 저장된 복구본을 묻는다. 다른 창에서 고치고 있는 문서는 후보에 넣지 않고, 여러 창이 같은 복구본을 물으면 먼저 고른 창만 복구한다
- 끌어다 놓기: 편집 화면에 문서를 끌어다 놓으면 Finder 열기처럼 새 창에 연다(Dock 아이콘에 놓아도 같음)
- 메모: 입력 메뉴의 '새 메모'로 쪽 오른쪽 상자에 바로 쓴다. 상자의 글을 누르면 고치고, '댓글'로 댓글을 달며, 마우스 오른쪽 단추로 지운다. 다른 곳을 누르거나 Esc를 누르면 반영된다. 보기 메뉴의 '메모'에서 숨길 수 있다
- PDF 내보내기(⇧⌘E), 인쇄(⌘P)
- 상용구(한/글과 같은 쓰임): 블록을 잡고 Option+I(Windows Alt+I)로 등록, 준말을 치고 Option+I로 본말로 바꿈, 입력 메뉴의 '상용구 목록'(⌘F3)에서 넣기·지우기·파일 내보내기·가져오기. 글자 상용구는 글자만, 본문 상용구는 서식·표째 담는다. 목록은 기기마다 앱 안에 두고 기기 사이에는 내보낸 파일로 옮긴다. Windows 한/글 상용구는 `node scripts/import-hwp-autotext.mjs <...\HNC\User\Hwp\60> 상용구.json`으로 바꾼 뒤 가져온다
- 서식 유지: 줄바꿈·쪽 나눔은 글꼴 공급과 무관하게 엔진 내장 폭 정보로 계산하고, 화면은 앱에 넣은 글꼴로 그린다

## 빌드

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

## 점검

`node editor/cli.mjs app-checks`가 자동 점검을 모두 돌린다. 뒤에 `--log`를 붙이면(`app-checks edit --log`) 점검마다 화면에 시킨 일, IPC, 콘솔 메시지를 시각과 함께 `output/app-checks/<시각>/<점검>.log`에 남긴다. 멈춘 점검은 ✔ 없이 ▶만 있는 줄에서 기다린 것이다. `npm run verify:local`은 늘 켜고 `output/verify-local/<시각>/`에 검사마다 돌린 시험의 이름을 남긴다. 걸린 시간은 Node는 시험마다, Python은 느린 20개를 적는다. Node 시험이 멈추면 마지막 ✔ 다음 시험이 기다린 것이다. 점검 하나만 직접 돌릴 때는 `DOCWORK_CHECK_LOG=<있는 폴더>`를 준다. CI는 늘 켜고, 실패하면 결과물 `app-checks-<묶음>`으로 올린다. 사람이 인자를 주고 돌리는 점검은 `editor/app-checks.mjs`의 `MANUAL_CHECKS`에 까닭과 함께 있고, 사용법은 각 스크립트 머리말에 있다. 시험이 보지 않는 것은 [TESTS.md](../../TESTS.md)에 있다.

패키징한 앱은 `HWP_MAC_SMOKE=<폴더> dist/mac/HwpEditor.app/Contents/MacOS/HwpEditor <문서>`로 연다. 쪽 수·저장 크기·콘솔 기록(`smoke.json`), 화면, 다시 저장한 문서를 폴더에 남기고 끝난다.

## 한컴 글꼴

한컴 글꼴은 한컴오피스 사용권에, 맑은 고딕·굴림·바탕·Calibri 등은 Microsoft 사용권에 묶여 있다. 그래서 이 앱은 본인 기기에서만 쓰고 배포하지 않는다. 글꼴은 Git 밖 `local/hancom-fonts/`에 두고 `npm run prepare:native`가 두 앱에 넣는다. 폴더가 없으면 Noto·나눔·Pretendard 등으로 대신 그린다.

1. 수집(Windows): `node scripts/collect-hancom-fonts.mjs`. 대상과 이름 규칙은 스크립트 주석에 있다.
2. 압축: `python scripts/compress-hancom-fonts.py <원본 폴더> <새 폴더>`(`fonttools[woff]` 필요).
3. 반영: 기존 `local/hancom-fonts/`를 휴지통으로 옮기고 새 폴더를 그 자리에 둔 뒤 `npm run prepare:native`.

한컴 HFT 이름 209개 가운데 202개에 변환본이 있다. HY둥근고딕·고딕·시스템 간자/약자·한글 풀어쓰기는 비트맵 전용이거나 원본이 없고, 한양궁서 Oblique·한양중고딕 Italic은 따로 된 face가 없다.
