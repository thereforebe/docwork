# 한글 편집기 iPad 시제품 (1단계)

iPad Pro 13"(M4)에서 rhwp Studio로 HWP·HWPX 문서를 여는 시제품. 설계는 [../../docs/apps/ipad-design.md](../../docs/apps/ipad-design.md) 9장 1단계.

본 제품은 한컴의 HWP 문서 파일(.hwp) 공개 문서를 참고하여 개발하였습니다. 고지는 [../macos/NOTICE.md](../macos/NOTICE.md)와 같다.
한컴 글꼴이 들어가므로 본인 기기에서만 쓰고 배포하지 않는다.

## 1단계 범위

| 들어 있음 | 아직 없음(단계) |
|---|---|
| 로컬 서버(127.0.0.1) + WKWebView + rhwp Studio + 한컴 글꼴 | 자동 저장(2단계) |
| 문서 열기: 문서 선택기(Studio 파일 메뉴), 파일 앱에서 편집 화면으로 끌어다 놓기, 내장 샘플(UI 시험 실행의 위쪽 막대에만), 파일 앱에서 "열기", Studio 최근 문서와 문서가 없을 때의 시작 화면 최근 문서(폴더 이름 함께 표시, 앱이 연 파일 위치를 이름별 북마크로 30개 기억해 바로 다시 엶. 이동한 파일은 북마크가 해소되면 재열고, 북마크 해소 실패면 안내 뒤 목록에서 뺌). 인쇄·PDF(2026-11-10): Studio "PDF로 저장"·⌘P·내보내기 메뉴 → 쪽마다 PDF를 만들어 공유 시트(인쇄·파일에 저장·보내기) | Studio "인쇄"(미리 보기 팝업 창). 앱이 팝업을 열지 않아 PDF로 저장 경로를 쓴다 |
| 원래 파일에 저장(⌘S): 파일 앱에서 연 문서(제자리 열기·문서 선택기·최근 문서)는 선택기 없이 원본에 씀. 연 뒤 다른 곳에서 바뀌었으면 덮어쓸지 물음(덮어쓰기/다른 곳에 저장…). 쓰지 못하거나 15초 안에 끝나지 않으면(연결이 끊긴 NAS 등) 내보내기 창으로 넘어감. 마지막 결과는 진단의 `lastInPlaceSave`(saved·declined·mismatch·timeout·failed <오류 도메인> <코드>, 시간 초과 뒤 늦게 끝난 쓰기는 saved late)에 남음. 샘플·사본으로 받은 문서와 새 문서는 복사본 저장. 내보내기 선택기로 저장하면 그 파일이 다음 ⌘S의 원본이 되고 최근 문서에 들어감(북마크를 만들 수 없는 위치면 최근 문서에 넣지 않고 다음 ⌘S도 선택기, 선택기로 저장한 직후 첫 ⌘S는 바깥 변경을 묻지 않음). 선택기·공유 시트를 닫으면 키보드 초점을 문서로 되돌림 | 여러 창 |
| 복사본으로 내보내기: HWPX(⌘S), HWP(⌥V), Studio 메뉴 저장 | |
| 단축키(한컴 공식 목록 기준, Ctrl은 ⌘): ⌥O 열기·⌘S·⌥V·⌘P·⌘W(문서 닫기: 미저장 확인 뒤 '열린 문서 없음' 화면, Studio 메뉴 닫기도 같음)·⌥⇧⌘D(진단). ⌘N·⌘M·⌘Q·⌘K·⌘G 겹글쇠 첫 키는 네이티브가 받아 Studio로 다시 보냄. 나머지(⌘Y 줄 지우기, ⌘O 문서 끼워 넣기 등)는 Studio `?keyboard=hancom` | |
| 손가락 탭으로 커서 이동, 두 번 탭으로 줄 선택, 길게 끌어 블록 선택, 핀치 확대/축소 | |
| 진단: 쪽 수·내보내기 시간·WebGL2·렌더러·글꼴·메모리·단축키 경로·웹 프로세스 종료 횟수 | |

손가락으로 글 위치를 짧게 탭하면 커서를 옮기고, 같은 곳을 빠르게 두 번 탭하면 화면에 보이는 해당 줄을 선택한다. 약 0.4초 누른 뒤 끌면 블록을 잡는다. 짧게 밀면 스크롤하고, 두 손가락을 벌리거나 오므리면 문서 배율을 바꾼다(화면 도구는 그대로). 실기기 검증 상태는 작업노트(비공개: agent-memory `projects/docwork/worklog/editor-consolidation.md`)가 원본이다.

## 구성

| 파일 | 역할 |
|---|---|
| `HwpEditor/AppDelegate.swift` | 앱·장면 시작, 파일 앱에서 넘어온 문서, 백그라운드 시 서버 정지 |
| `HwpEditor/EditorViewController.swift` | WKWebView 화면, 서버·페이지 복구, 단축키, 상태 프로퍼티 |
| `HwpEditor/EditorViewController+*.swift` | 같은 클래스의 extension: `Open`(열기·최근 문서), `Save`(원래 파일·복사본 저장), `Diagnostics`(진단), `Print`(인쇄·PDF), `Reload`(로컬 서버 시작·웹 화면 다시 불러오기), `WebMessages`(웹 메시지), `Navigation`(탐색·다운로드·대화상자·파일 선택기) |
| `HwpEditor/LoopbackServer.swift` | 127.0.0.1 정적 서버(NWListener, 포트 47823~47832) |
| `HwpEditor/WebPathRules.swift` | 요청 경로 규칙(macOS `server.js`와 동일) |
| `HwpEditor/SaveRules.swift` | 저장 계약의 순수 규칙(`Checks/saverules/`가 시험) |
| `HwpEditor/host-adapter.js` | 호스트 페이지에 `window.hwpHost` 제공(Electron preload 대신) |
| `HwpEditor/studio-hooks.js` | Studio의 열기·단축키·인쇄를 네이티브로 돌림(인쇄 화면은 쪽 SVG가 든 HTML을 넘김) |
| `HwpEditor/PrintPDF.swift` | 인쇄 화면 HTML을 화면 밖 웹뷰에 그려 쪽마다 PDF로 떠서 합침(0.75배 확대로 PDF 쪽 = 인쇄 화면 mm 크기, 앱의 한컴 글꼴 `fonts.css` 적용) |
| `Info.plist` | `.hwp`·`.hwpx` 문서 형식, 로컬 네트워크 허용, 파일 앱 공유 |
| `web/` | 루트 `prepare:native`가 검증된 `.generated/native`에서 만든다(Git 제외) |
| `Checks/` | 경로 규칙(Swift), 저장 규칙(`saverules/`)·서버 수명(`loopback/`) Swift 점검, 저장 계약 Chromium 점검(`save-contract-electron.cjs`), 주입 스크립트(Node), Chromium 통합 점검, iOS 입력 경로 점검(`ios-input-electron.cjs`: iPad 사용자 에이전트로 "abc"→Enter→"def"가 두 문단인지, `HWP_IOS_TIMING=1`이면 입력 처리 시간) |
| `HwpEditor/Assets.xcassets` | 앱 아이콘(1024px 한 장, `scripts/make-icon.swift`로 생성) |
| `scripts/` | 웹 자원 준비·검사(`sync-web.sh`·`check-web.sh`), 시뮬레이터 UI 시험(`test-ui.sh`, 하드웨어 키는 `test-ui-host-keys.sh`, 시험 본문 `checks/ipad-ui/`) |

## Mac에서 할 일

준비: docwork를 복제하고 Docker Desktop·Node.js 24.21.0·Xcode를 설치한다. 루트에서 공통 자원을 준비한다.

```bash
npm run editor:native
npm run prepare:native
```

1. `npm run verify:local`로 Swift 경로·저장 규칙, loopback 서버, Node·Chromium 검사를 실행한다. Chromium 검사는 WebKit을 대체하지 않는다.
2. Xcode는 빌드 전에 manifest·파일 hash·현재 호스트/글꼴·공통 원본과의 일치를 검사한다. 실패 시 생성물을 고치지 말고 루트에서 `npm run prepare:native`를 다시 실행한다.
3. 시뮬레이터용 빌드(컴파일 오류 확인, 서명 불필요):
   ```bash
   cd apps/ipad && xcodebuild -project HwpEditor.xcodeproj -scheme HwpEditor -configuration Debug -destination 'generic/platform=iOS Simulator' build 2>&1 | tail -40
   ```
4. 시뮬레이터 실행: `open HwpEditor.xcodeproj` → 실행 대상 "iPad Pro 13-inch (M4)" → ▶. 샘플 문서를 열고 진단을 누른다. 위쪽 막대(열기·샘플·내보내기·진단)는 `-HWPDiagText` 실행에서만 보인다. 평소 실행은 막대와 하드웨어 키보드 입력 보조 줄을 숨기며 진단은 Studio 도구 메뉴 '진단 실행' 또는 ⌥⇧⌘D다.
5. 서명 없는 IPA 만들기:
   ```bash
   cd apps/ipad && xcodebuild -project HwpEditor.xcodeproj -scheme HwpEditor -configuration Release -sdk iphoneos -archivePath build/HwpEditor.xcarchive archive CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY="" 2>&1 | tail -20
   ```
   ```bash
   cd apps/ipad && for x in build/Payload build/HwpEditor.ipa; do [ -e "$x" ] && mv "$x" "$HOME/.Trash/hwp-ipad-$(basename "$x")-$(date +%Y%m%d%H%M%S)"; done; mkdir -p build/Payload && cp -R build/HwpEditor.xcarchive/Products/Applications/HwpEditor.app build/Payload/ && (cd build && zip -qry HwpEditor.ipa Payload) && ls -lh build/HwpEditor.ipa
   ```
   이전 `Payload`·IPA는 휴지통으로 옮긴다. 기존 IPA에 `zip`을 다시 실행하면 지워진 파일이 IPA에 남기 때문이다.
6. Sideloadly로 `build/HwpEditor.ipa` 설치 → iPad 설정에서 개발자 모드 켜기·개발자 앱 신뢰(설계 7.2).
7. (대안) Xcode로 실기기에 직접 설치: Xcode › Settings › Accounts에 Apple ID를 넣고 HwpEditor 타깃 Team을 Personal Team으로 고른 뒤
   ```bash
   xcodebuild -project HwpEditor.xcodeproj -scheme HwpEditor -configuration Debug -destination "id=<iPad UDID>" -derivedDataPath build/DeviceData -allowProvisioningUpdates build
   ```
   ```bash
   xcrun devicectl device install app --device <기기 ID> build/DeviceData/Build/Products/Debug-iphoneos/HwpEditor.app
   ```
   무료 계정 서명은 7일 뒤 만료되므로 그때 다시 설치한다. 무료 개발자 프로필로는 기기에 앱을 3개까지만 설치할 수 있다(SideStore로 설치한 앱 포함). 번들 ID는 `local.nightagain.hwpeditor2`(팀 `U6NSN46A6V`). 진단 파일은 `xcrun devicectl device copy from --domain-type appDataContainer --domain-identifier local.nightagain.hwpeditor2 --source Documents/diagnostics ...`로 가져온다.

   SideStore로 설치한 앱을 Xcode 빌드로 업데이트할 때는 기기의 실제 번들 ID를 먼저 확인한다. 2026-10-17 연결 iPad의 HwpEditor는 `local.nightagain.hwpeditor2.U6NSN46A6V`였고, 기본 ID로 설치하면 별도 앱으로 계산돼 3개 제한에 걸렸다. 위 빌드 명령에 `PRODUCT_BUNDLE_IDENTIFIER=local.nightagain.hwpeditor2.U6NSN46A6V`를 추가하면 기존 앱·데이터를 유지해 업데이트할 수 있었다. 다른 기기는 `xcrun devicectl device info apps --device <기기 ID>` 결과를 따르며, 실행·진단 복사에도 같은 실제 ID를 쓴다. 프로젝트의 기본 ID는 바꾸지 않는다.

   Xcode 설치판은 SideStore와 다른 인증서(`Apple Development: …`)로 서명된다. 처음 실행할 때 iPad가 인터넷에 연결돼 있지 않으면 '앱을 확인할 수 없음 — 개발자의 신뢰 여부를 확인하려면 인터넷 연결 필요'가 뜬다. 인터넷에 연결한 뒤 설정 › 일반 › VPN 및 기기 관리 › 그 개발자 › '앱 확인'을 누른다([Apple 지원 118254](https://support.apple.com/en-us/118254)). 이 화면에서 앱을 지우면 앱 안 데이터도 지워진다.

명령이 실패하면 출력 마지막 부분을 붙여 주면 고친다.

## iPad 시험 항목(설계 8장 위험 1·4·5·6)

샘플 `biz_plan.hwp`(6쪽), `kps-ai.hwp`(77쪽)로 한다. 각 항목 뒤 진단(⇧⌘D)을 실행한다.

| # | 시험 | 확인할 것 |
|---|---|---|
| 1-a | 화면 키보드로 본문에 "한글 입력 시험" 입력·백스페이스 | 자모 조합, 커서 위치, 키보드가 편집 위치를 가리지 않음 |
| 1-b | Magic Keyboard(한글 자판)로 같은 입력, 표 셀 안에서도 | 같은 결과 |
| 1-c | 입력 중 한/영 전환, 방향키·⌘←/→ | 커서 이동 |
| 1-d | 화면 키보드 스페이스바를 길게 누른 채 좌우·상하로 끌기(방금 친 글자 밖·앞 문단까지) | 문서 캐럿이 따라 움직임. 손을 떼고 바로 입력하면 이동한 자리에 들어감(docwork 9차 `rhwp-ios-trackpad-studio.patch`; 시뮬레이터는 이 제스처를 만들지 못해 실기기에서만 확인. 안 되면 진단(⇧⌘D) 파일의 `trackpad`에 입력 요소 안 캐럿 변화가 남음) |
| 4-a | 편집 중 ⌘S, ⌥V, ⌥O, ⌘P | 각각 HWPX 내보내기, HWP 내보내기, 열기, PDF로 저장(공유 시트). 진단의 `shortcutHits`에서 `keyCommand`/`webHook`/`window`(⌘S는 2026-10-25부터 창에서 먼저 받음, `AppDelegate.swift` `EditorWindow`) 중 어느 쪽이 받았는지 |
| 4-b | ⌘Z, ⇧⌘Z, ⌘C, ⌘V | Studio의 실행 취소·복사·붙여넣기. ⌘Z·⇧⌘Z는 창에서 받아 Studio keydown으로 보낸다(`shortcutHits` `window:undo`·`window:redo`). `가나다` Return `라마` 지움 ⌘Z 뒤 두 문단 유지 |
| 5 | 77쪽 문서 끝까지 스크롤, 확대·축소 | 끊김, 발열, 진단의 `webContentTerminations`가 0인지 |
| 6 | 한컴 글꼴 문서 여러 개를 차례로 열기 | 함초롬바탕·HY헤드라인M으로 표시되는지, 웹 화면 재시작 알림이 없는지 |
| 8 | 다른 앱으로 갔다가 돌아오기 | 문서가 그대로 있는지 |

진단 결과 파일: 파일 앱 › 나의 iPad › HwpEditor › `diagnostics` › `diag-*.json`. 이 파일을 보내 주면 결과를 판정한다. 파일에는 문서 이름 대신 이름의 SHA-256 앞 16자리(`documentHash`)를 적는다(이름은 진단 알림에만 보임). 웹 오류 문구(`webErrors`)에 든 문서 이름은 `<문서>`로 바꾼다.
웹 화면 콘솔은 Mac Safari › 개발자 메뉴 › 해당 iPad에서 볼 수 있다(설계 7.3). 웹 검사기는 진단 실행에서만 켜진다: Xcode 스킴의 실행 인자 `-HWPInspectable`(검사기만) 또는 `-HWPDiagText`(검사기 + 진단에 입력 이벤트·문단 글자 포함, 시험 전용). 평소 실행은 입력 원문을 기록하지 않는다. Debug 빌드의 `-HWPFirstOpenDelay <초>`는 첫 열기의 파일 읽기를 늦춰 느린 파일 공급자를 흉내 낸다(UI 시험용).

웹 화면이 다시 시작되면(메모리 부족 등으로 웹 프로세스 종료, 백그라운드 뒤 포트 변경) 이전 화면에서 생긴 Studio 자동 저장본(마지막 변경 약 10초 뒤 저장)이 있으면 원본을 다시 넘기지 않고 Studio의 '문서 복구' 창에서 고르게 한다. 없으면 마지막으로 연 원본을 다시 연다. 포트가 바뀌면 이전 주소의 복구본은 그 주소로 다시 열릴 때만 보인다. 내보내기·Studio 메뉴 저장은 파일 선택기에서 실제로 저장했을 때만 미저장 표시와 복구본을 정리한다(취소하면 그대로 남음).

## Windows에서 확인한 것 (2026-10-15)

- `Checks/scripts.test.mjs`(Node): 어댑터의 문서 대기·base64 왕복(내장/대체 경로)·0바이트 거부, 훅의 파일 입력·물리 키 단축키·인쇄 가로채기 — 5개 통과
- 저장 계약(2026-10-18, 코드 리뷰 R02·R03·R06): 앱의 ⌘S·네이티브 저장은 Studio 명령(`file:save` 등)을 거치므로 암호·손실 확인 대화상자를 건너뛰지 않는다(날것 내보내기 `__exportRaw`는 점검 전용). 저장이 끝나면 `markSaved`가 저장 파일의 크기·SHA-256으로 Studio `notifySaved`를 불러, 저장 뒤 더 친 글자나 다른 문서면 미저장·복구본을 남긴다. 일치한 저장 내용은 복구 기준(`lastLoaded`)이 되어 다른 이름으로 저장 뒤 웹 재시작이 처음 읽은 문서로 되돌아가지 않는다. 취소·실패는 아무것도 바꾸지 않는다. `Checks/save-contract-electron.cjs`(Chromium, WebKit 아님)가 오래된 저장·모르는 파일·선택기 취소·다른 문서·HWP/HWPX 암호(없이 안 열림, 맞는 암호로 열림, 암호 입력 취소는 무변경)를 본다. 실제 iPad 저장 선택기·웹 재시작 복구는 실기기 확인이 필요하다.
- `LoopbackServer`는 시작마다 세대를 올려 중지 뒤 늦게 오는 ready·재시도가 서버를 다시 켜지 못하게 한다.
- `Checks/harness-electron.cjs`(Chromium): 어댑터 + 공유 `host.js` + Studio에서 `ready`→`title` 순서, base64 문서 열기 6쪽, HWPX 내보내기 — 통과
- 확인 안 됨: Swift 컴파일, Xcode 프로젝트 열기, WKWebView 실제 동작(Windows에서 불가)

## Mac에서 확인한 것 (2026-10-15, macOS 26.7.1·Intel·Xcode 26.5)

- 1번 경로 규칙 점검 통과. 점검 파일 이름을 `Checks/main.swift`로 바꿈(여러 파일을 함께 컴파일하면 최상위 코드는 `main.swift`에만 허용됨).
- 2번 정적 파일 복사 통과(`web/` 459MB).
- 3번 시뮬레이터 빌드 통과(`BUILD SUCCEEDED`, 코드 경고 0건).
  - 수정: `callAsyncJavaScript(..., in: nil, in: .page)`가 async 버전이 아니라 완료 핸들러 버전(`completionHandler` 기본값 `nil`)으로 해석돼 반환값이 버려졌음. async 버전의 레이블인 `contentWorld: .page`로 고침. 고치기 전에는 내보내기가 항상 실패하고 진단 결과가 비었을 것이다.
- 시뮬레이터 런타임: iOS 26.5, 기기 종류 "iPad Pro 13-inch (M4)"(8GB) 있음.
- 4번 시뮬레이터 실행(iOS 26.5, iPad Pro 13-inch (M4) 8GB, 2026-10-15) 통과:
  - 시작 시 Studio와 빈 새 문서 표시, 서버 `http://127.0.0.1:47823`
  - 샘플 메뉴 13종 표시. `biz_plan.hwp` 6쪽(230ms), `kps-ai.hwp` 77쪽(745ms), `BlogForm_BookReview.hwp` 1쪽 열림. 제목줄에 문서 이름 반영(웹→앱 `title` 메시지)
  - 한컴 글꼴 표시: 함초롬바탕·HY헤드라인M·휴먼명조, 진단 `hostFonts` 38개 활성
  - 내보내기 메뉴 → 파일 앱 선택기 → "한글 편집기" 폴더에 저장: `biz_plan.hwpx` 17,314B(HWPX 압축 구조 정상), `biz_plan.hwp` 28,160B(`Hangul (Korean) Word Processor File 5.x`)
  - 저장한 두 파일을 "열기"로 다시 열기: 둘 다 6쪽
  - 진단: `webError` 없음, `webContentTerminations` 0, `webErrors` 0건, WebGL2 사용, 렌더러 `canvaskit`. 77쪽 문서 HWPX 433,944B(163ms)·HWP 416,768B(195ms)
  - 수정: 진단 요약 알림에 렌더러 진단 전체가 들어가 아래 줄(웹 프로세스 종료·저장 위치)이 밀려나 보이지 않았음. 알림에는 `effectiveBackend`만 표시하도록 고침(전체는 JSON에 남음)
  - 시뮬레이터 한계: `appAvailableMemoryMB` 0, `physicalMemoryMB`는 호스트 Mac 값. 메모리 판정(위험 5·6)은 실기기에서 한다
  - 관찰: `BlogForm_BookReview.hwp` 표 셀에서 줄바꿈된 둘째 줄이 다음 줄과 겹쳐 보임. macOS 앱에서도 같은지는 확인 안 함
- 5번 서명 없는 IPA(2026-10-15) 통과: `** ARCHIVE SUCCEEDED **`, `build/HwpEditor.ipa` 213MB(압축 해제 481MB, 144개 항목, `unzip -t` 오류 없음, SHA-256 d533ff3c…648b. 2026-10-15 휴먼명조 별칭 반영 후 재생성본은 25366bd8…81a0)
  - 구조: 최상위는 `Payload/HwpEditor.app` 하나(`__MACOSX`·`.DS_Store` 없음). 앱 안은 `HwpEditor`, `Info.plist`, `PkgInfo`, `host-adapter.js`, `studio-hooks.js`, `web/`
  - 바이너리: `Mach-O 64-bit executable arm64`(240KB), 서명 없음(`code object is not signed at all`, `_CodeSignature`·`embedded.mobileprovision` 없음). Sideloadly가 서명을 붙인다
  - Info.plist: `local.nightagain.hwpeditor`, 표시 이름은 `CFBundleName` "HwpEditor"(사이드로딩 도구가 표시 이름을 Apple App ID 이름으로 보내는데 Apple이 한글을 거부해 2026-10-15에 `CFBundleDisplayName`을 뺌), `MinimumOSVersion` 17.0, `UIDeviceFamily` [2](iPad), `DTSDKName` iphoneos26.5, `UIFileSharingEnabled`·`LSSupportsOpeningDocumentsInPlace`·`NSAllowsLocalNetworking` 켜짐, HWP·HWPX 문서 형식 등록
  - 웹 자원: 당시 `web/`이 macOS 자원과 `diff -rq` 일치. 한컴 글꼴 파일 37개(TTC 1개 포함, 408MB), Studio 51MB(`rhwp_bg` WASM 11MB, CanvasKit WASM 7MB), 샘플 14개
  - 앱 아이콘이 없어 홈 화면에는 기본 아이콘으로 보인다(1단계 범위 밖)
- 확인 안 됨: 한글 입력(화면 키보드·하드웨어 키보드)·단축키(시험 1·4, 시뮬레이터 조작 도구로 수정키 입력 불가), 5~6번(Sideloadly 설치), 실기기 동작.

## 실기기·입력 확인 (2026-10-16, iPad Pro 13 M4·iPadOS 27.2, Xcode 직접 설치)

- 사용자 신고: 줄바꿈 뒤 입력이 앞 줄로 돌아감, 반응이 느림. 원인과 수정은 docwork `editor/patches/studio/rhwp-ios-input-studio.patch`(iOS 입력 묶음을 Enter·Backspace·방향키·탭·공백에서 끝냄, contentEditable이 넣는 U+00A0 공백을 일반 공백으로), `rhwp-canvaskit-keep-fonts-studio.patch`(편집마다 Typeface를 지우고 WOFF2를 다시 풀던 것 제거).
- 실기기 진단 `inputLatencyMs`(새 문서): 화면 반영 중앙값 612 → 29ms, p90 768 → 40ms, 입력 처리기 1~2ms.
- 시뮬레이터 WebKit UI 시험(`analysis/hft/out/ipad-ui-harness`, `testTypingAfterReturnAndDelete`, 실행 인자 `-HWPDiagText`로 진단에 문단 포함): "abc⏎def⌫⌫x⏎가나 다" → `["abc","dx","가나 다"]`, 공백 0x20.
- 시뮬레이터 WebKit UI 시험 `testHancomHardwareKeys`(2026-10-19, iPad Pro 13-inch (M4) 시뮬레이터, `checks/ipad-ui/EditorUITests.swift`): XCUITest `typeKey`로 하드웨어 키보드 수정키를 WKWebView에 보내 "a⏎b⏎c" → ⌥⇧↑ → ⌘K,D가 `["a","c<오늘 YYYY년 MM월 DD일>","b"]`. 한글 2022 단축키의 iPad 키 경로 확인용이며 Magic Keyboard 실기기 확인을 대신하지 않는다.
- Chromium iPad 사용자 에이전트 점검(`Checks/ios-input-electron.cjs`) 6개 시나리오 통과(수정 전 6개 모두 틀림).
- 앱 아이콘: `HwpEditor/Assets.xcassets`(파란 배경·흰 문서·"한", `scripts/make-icon.swift`).

## WebKit 자동 검사

공통 자원 준비 후 실제 앱을 대상으로 전용 시뮬레이터의 가상 문서·진단만 사용한다. 실행 방법은 아래 '자동 검사 확대'를 따른다. 기존 실기기 데이터에는 실행하지 않는다.

샘플 쪽 수, 문서 교체 취소, 느린 열기 순서, Return·삭제·터치·키보드 경로를 검사한다. 문단·배율·선택·미저장 상태는 `-HWPDiagText` 진단을 읽어 자동 판정한다. 소프트웨어 한글 키보드 검사는 시뮬레이터에 두벌식 키보드를 추가하고 하드웨어 키보드 연결을 끈 상태에서 실행한다. 스페이스바 트랙패드·Magic Keyboard·실제 파일 공급자 권한과 기존 사용자 데이터 유지는 실기기에서 확인한다.

## 자동 검사 확대

저장 왕복 검사는 저장소의 `.venv`에 설치한 `docanalyzer` 파서를 함께 사용한다(`DOCWORK_PYTHON`으로 Python 실행 파일 지정 가능).

시험 자산·TEST-ID·실행 근거와 남은 검증은 저장소 [TESTS.md](../../TESTS.md)가 원본이다.

- 입력·편집: 한글 조합과 문단 나누기, Undo·Redo 반복, 새 입력 뒤 redo 폐기, 표 셀 입력과 인접 셀 보존.
- 화면·수명: 핀치의 실제 배율 변화, 두 번 탭한 줄의 선택·삭제, 회전 뒤 추가 입력, 백그라운드 복귀 뒤 본문·미저장 상태 유지.
- 문서·저장: 교체 취소 뒤 편집한 본문 유지, 저장 선택기 취소 뒤 미저장 유지, HWP·HWPX 저장/재열기 본문 일치, 최근 문서 재열기와 누락 안내.

최근 문서 네이티브 검사는 `testRecentDocumentReopensAfterRestart`다. 복사한 가상 표본을 실제 URL로 열고, 앱 재시작·다른 문서에서 재열기·파일명 이동·읽기 권한 거부와 기존 본문 보존을 검사한다. 실제 파일 삭제·외부 파일 공급자 권한은 별도 확인한다.

### 실행

`npm run verify:local`은 기존 로컬 통합 검사다. 실제 WKWebView 시뮬레이터 회귀 검사는 별도 명령으로 실행한다.

```bash
xcrun simctl list devices available
HWP_SIMULATOR_UDID=<시험 전용 iPad 시뮬레이터 ID> npm run test:ipad
# 특정 시나리오만 실행
HWP_SIMULATOR_UDID=<같은 ID> npm run test:ipad -- -only-testing:EditorUITests/EditorUITests/testExportCancelKeepsUnsavedDocument
```

먼저 공통 자원을 준비하고(`npm run prepare:native`), 시험 전용 시뮬레이터의 언어를 한국어로 설정하고 두벌식 한글 키보드를 추가한다. Simulator의 I/O → Keyboard에서 Connect Hardware Keyboard를 꺼 화면 자판이 나오게 한다. 기존 사용자 데이터가 있는 시뮬레이터·앱에 실행하지 않는다. 테스트가 미저장 복구본을 버리며, 진단에 가상 입력 문자를 남긴다. 실기기 실행은 시험용 앱을 프로젝트 번들 ID(`local.nightagain.hwpeditor2`)로 따로 설치하므로, 평소 쓰는 앱이 같은 ID면 실행하지 않는다(`xcrun devicectl device info apps --device <기기 ID>`로 확인).

실행기는 자원 일치를 검사하고 전체 19개를 순차 실행하며, 매번 새 `output/ipad-ui/run.*/tests.xcresult`에 결과를 남긴다. 진단 문자열과 실패 화면을 XCTest 첨부로 보존한다. 종료 코드가 0이어도 TESTS.md에 명시된 실기기 경계를 통과한 것으로 해석하지 않는다.

`testHancomHardwareKeys`는 전체 명령에서 건너뛰고(skip), Mac 키 입력으로 따로 실행한다. XCTest `typeKey`는 이 시뮬레이터에서 ⌘·⌥·⇧를 빠뜨려(2026-10-26·12-08 반복 확인) 쓰지 않는다.

```bash
HWP_SIMULATOR_UDID=<시험 전용 ID> bash apps/ipad/scripts/test-ui-host-keys.sh
```

이 스크립트는 Simulator를 다시 시작하고 하드웨어 키보드를 연결한 뒤, 시험이 준비 파일을 쓰면 osascript로 ⌥⇧↑·⌘K·D를 보낸다. 실행 동안 Simulator의 ⌘K(Toggle Software Keyboard) 단축키를 바꿔 두고, 끝나면 단축키와 하드웨어 키보드 연결을 되돌린다. 실행하는 앱의 손쉬운 사용 권한과 화면 잠금 해제가 필요하고, 시험 중 다른 창을 앞으로 가져오면 키가 그 창으로 간다. Simulator의 Send Keyboard Input to Device(가로채기)를 켜면 합성 키가 기기에 닿지 않는다. 확인 2026-12-08: 3회 반복 3회 통과, 이어서 `testKoreanSoftwareKeyboard` 3회 통과. 화면이 잠긴 동안에는 Simulator 창이 열리지 않아 두 방식 모두 실패한다.

단축키 검증은 실기기에서 문단 이동·날짜 삽입 결과와 진단 키 경로를 함께 확인한다.

원본 저장 시험 4개(#43 기기 확인 1·4·6·7·8: 연속 저장, 바깥 변경 확인, 암호 문서, 받은 사본·샘플의 내보내기)도 전체 명령에서 건너뛰고 파일 앱 위치를 정해 따로 실행한다.

```bash
HWP_SIMULATOR_UDID=<시험 전용 ID> bash apps/ipad/scripts/test-ui-save.sh
```

기본 위치는 '나의 iPad'다. 여기서는 시험이 받은 사본을 열어 내보내기 선택기로 그 위치에 저장한 파일을 열기 선택기로 다시 연다. 파일 공급자가 Mac에서 직접 만든 파일을 목록에 올리지 않기 때문이다(이미 있는 파일의 내용 변경은 반영됨). iCloud·SMB는 Mac 쪽 폴더에 만든 파일이 동기화로 목록에 올라오므로 창구로 바로 만든다. 샘플은 `HWP_SAVE_SAMPLE`(`apps/ipad/web/studio/samples`의 파일, 기본 `biz_plan.hwp`, HWPX면 HWPX로 저장)로 고른다. 시험 파일 `save-*.hwp`는 위치에 남으므로 파일 앱에서 지운다. 다른 위치는 `HWP_SAVE_DIR`(그 위치의 Mac 쪽 폴더)과 `HWP_SAVE_PICKER`(선택기에서 누를 이름들, `/`로 구분)를 주고 실행한다. 시험은 위치 폴더의 파일과 샘플을 스크립트가 띄운 Mac 쪽 창구(`scripts/save-host.py`, HTTP)로 읽고 쓴다. 실기기의 시험 실행 앱이 Mac 파일을 직접 읽지 못해서이며 시뮬레이터도 같은 길을 쓴다.

실기기는 `HWP_DEVICE_UDID`(`xcrun xctrace list devices`의 ID)를 주고, Mac에서도 보이는 위치(iCloud Drive 폴더, Mac에 연결한 SMB 공유)를 `HWP_SAVE_DIR`·`HWP_SAVE_PICKER`로 지정한다. iPad와 Mac이 같은 네트워크에 있어야 하며(창구 주소는 Mac `en0`, 다르면 `HWP_SAVE_HOST_IP`), 첫 실행에서 시험 실행 앱의 로컬 네트워크 허용 알림을 시험이 누른다. 무료 개발자 프로필은 앱 3개까지라 시험용 앱과 시험 실행 앱(`local.nightagain.hwpeditor.uitests.xctrunner`) 두 칸이 필요하다. 위치마다 시험 폴더 이름을 달리한다(선택기가 마지막에 연 폴더에서 열리면 폴더 이름으로만 '이미 그 폴더'를 판정함). 실행 전 준비: Xcode › Settings › Accounts에 Apple ID, iPad 설정 › 개발자 › UI 자동화 켬(없으면 `Timed out while enabling automation mode`), VPN 앱 끔(켜 있으면 창구 요청이 -1009), 자동 잠금 '안 함'(잠기면 시험 실행 앱이 시작하지 못하고 멈춤). 시험 실행 앱은 화면 앞에 있을 때만 로컬 네트워크 허용을 물어, 시험이 그 앱을 잠시 앞으로 불러 허용을 누른다. 실기기에서는 시험 실행 앱의 파일을 `app.open`으로 넘기지 못해 받은 사본 시험(`testCopiesSaveThroughExport`)은 건너뛴다.

```bash
HWP_DEVICE_UDID=<기기 ID> HWP_SAVE_DIR="$HOME/Library/Mobile Documents/com~apple~CloudDocs/hwp-save-ui" HWP_SAVE_PICKER="iCloud Drive/hwp-save-ui" HWP_SAVE_WAIT=180 bash apps/ipad/scripts/test-ui-save.sh
HWP_DEVICE_UDID=<기기 ID> HWP_SAVE_DIR=/Volumes/<공유>/<폴더> HWP_SAVE_PICKER="<서버 주소>/<공유>/<폴더>" HWP_SAVE_WAIT=60 bash apps/ipad/scripts/test-ui-save.sh
```

확인 2026-12-16: 시뮬레이터 '나의 iPad'에서 4개 통과, 2회 반복. 같은 날 시뮬레이터에서 iCloud Drive는 켠 뒤에도 목록이 내려오지 않았고(공급자 `needs-auth`), SMB '서버에 연결'은 Mac에서 열리는 NAS에도 '연결 중'에서 멈춰 두 위치는 기기에서 확인한다. 확인 2026-12-17 실기기(iPad Pro 13 M4, iPadOS 27.2.1): iCloud Drive 폴더와 SMB 공유(선택기 '공유됨'의 서버 주소)에서 연속 저장(두 번째는 앱 전환 뒤 ⌘S)·바깥 변경·암호 3개 통과, SMB 연속 저장은 HWPX(10쪽)·큰 HWP(77쪽)도 통과. 받은 사본 시험은 실기기에서 건너뜀. 77쪽 문서는 열 글자 반영에 1초 넘게 걸려, 입력 직후 앱을 전환하면 남은 글자가 사라진 적이 있다(시험은 입력 뒤 5초 기다림).

`-HWPDiagText` 실행에서만 문단과 시험 상태(배율·선택·미저장)를 진단 알림에 제공하고 '되돌리기 시험'·'다시 실행 시험' 단추를 표시한다. 이 단추는 네이티브 처리 함수를 확인하며, Magic Keyboard의 실제 키 전달을 검증하지 않는다. 같은 시험 모드에서만 현재 캐럿을 '시험 캐럿' 접근성 요소로 노출하므로, 진단창을 닫고 키보드·문서가 재배치된 뒤에도 현재 위치를 읽는다. `-HWPNoAnimations`는 앱 애니메이션을 끈다(`launchBlank`로 시작하는 시험). 켜 두면 실기기에서 XCUITest가 키마다 캐럿 깜박임·빛 효과가 끝나기를 60초씩 두 번 기다리며(`App animations complete notification not received`) 작성 시험이 몇 시간씩 걸렸다(확인 2026-12-21, 끈 뒤 대기 0회).
