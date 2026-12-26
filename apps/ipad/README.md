# 한글 편집기 iPad 앱

iPad Pro 13"(M4)에서 rhwp Studio로 HWP·HWPX 문서를 여는 앱.

본 제품은 한컴의 HWP 문서 파일(.hwp) 공개 문서를 참고하여 개발하였습니다. 고지는 [../macos/NOTICE.md](../macos/NOTICE.md)와 같다.
한컴 글꼴이 들어가므로 본인 기기에서만 쓰고 배포하지 않는다.

## 기능

| 들어 있음 | 아직 없음 |
|---|---|
| 로컬 서버(127.0.0.1) + WKWebView + rhwp Studio + 한컴 글꼴 | 자동 저장 |
| 문서 열기: 문서 선택기(Studio 파일 메뉴), 파일 앱에서 편집 화면으로 끌어다 놓기, 내장 샘플(UI 시험 실행의 위쪽 막대에만), 파일 앱에서 "열기", Studio 최근 문서와 문서가 없을 때의 시작 화면 최근 문서(폴더 이름 함께 표시, 앱이 연 파일 위치를 이름별 북마크로 30개 기억해 바로 다시 엶. 이동한 파일은 북마크가 해소되면 재열고, 북마크 해소 실패면 안내 뒤 목록에서 뺌). 인쇄·PDF: Studio "PDF로 저장"·⌘P·내보내기 메뉴 → 쪽마다 PDF를 만들어 공유 시트(인쇄·파일에 저장·보내기) | Studio "인쇄"(미리 보기 팝업 창). 앱이 팝업을 열지 않아 PDF로 저장 경로를 쓴다 |
| 원래 파일에 저장(⌘S): 파일 앱에서 연 문서(제자리 열기·문서 선택기·최근 문서)는 선택기 없이 원본에 씀. 연 뒤 다른 곳에서 바뀌었으면 덮어쓸지 물음(덮어쓰기/다른 곳에 저장…). 쓰지 못하거나 15초 안에 끝나지 않으면(연결이 끊긴 NAS 등) 내보내기 창으로 넘어감. 마지막 결과는 진단의 `lastInPlaceSave`(saved·declined·mismatch·timeout·failed <오류 도메인> <코드>, 시간 초과 뒤 늦게 끝난 쓰기는 saved late)에 남음. 샘플·사본으로 받은 문서와 새 문서는 복사본 저장. 내보내기 선택기로 저장하면 그 파일이 다음 ⌘S의 원본이 되고 최근 문서에 들어감(북마크를 만들 수 없는 위치면 최근 문서에 넣지 않고 다음 ⌘S도 선택기, 선택기로 저장한 직후 첫 ⌘S는 바깥 변경을 묻지 않음). 선택기·공유 시트를 닫으면 키보드 초점을 문서로 되돌림 | 여러 창 |
| 복사본으로 내보내기: HWPX(⌘S), HWP(⌥V), Studio 메뉴 저장 | |
| 단축키(한컴 공식 목록 기준, Ctrl은 ⌘): ⌥O 열기·⌘S·⌥V·⌘P·⌘W(문서 닫기: 미저장 확인 뒤 '열린 문서 없음' 화면, Studio 메뉴 닫기도 같음)·⌥⇧⌘D(진단). ⌘N·⌘M·⌘Q·⌘K·⌘G 겹글쇠 첫 키는 네이티브가 받아 Studio로 다시 보냄. 나머지(⌘Y 줄 지우기, ⌘O 문서 끼워 넣기 등)는 Studio `?keyboard=hancom` | |
| 손가락 탭으로 커서 이동, 두 번 탭으로 줄 선택, 길게 끌어 블록 선택, 핀치 확대/축소 | |
| 진단: 쪽 수·내보내기 시간·WebGL2·렌더러·글꼴·메모리·단축키 경로·웹 프로세스 종료 횟수 | |

손가락으로 글 위치를 짧게 탭하면 커서를 옮기고, 같은 곳을 빠르게 두 번 탭하면 화면에 보이는 해당 줄을 선택한다. 약 0.4초 누른 뒤 끌면 블록을 잡는다. 짧게 밀면 스크롤하고, 두 손가락을 벌리거나 오므리면 문서 배율을 바꾼다(화면 도구는 그대로).

## Mac에서 할 일

준비: docwork를 복제하고 Docker Desktop·Node.js 24.21.0·Xcode를 설치한다. 루트에서 공통 자원을 준비한다.

```bash
npm run editor:native
npm run prepare:native
```

1. 시뮬레이터용 빌드(컴파일 오류 확인, 서명 불필요):
   ```bash
   cd apps/ipad && xcodebuild -project HwpEditor.xcodeproj -scheme HwpEditor -configuration Debug -destination 'generic/platform=iOS Simulator' build 2>&1 | tail -40
   ```
2. 시뮬레이터 실행: `open HwpEditor.xcodeproj` → 실행 대상 "iPad Pro 13-inch (M4)" → ▶. 샘플 문서를 열고 진단을 누른다. 위쪽 막대(열기·샘플·내보내기·진단)는 `-HWPDiagText` 실행에서만 보인다. 평소 실행은 막대와 하드웨어 키보드 입력 보조 줄을 숨기며 진단은 Studio 도구 메뉴 '진단 실행' 또는 ⌥⇧⌘D다.
3. 서명 없는 IPA 만들기:
   ```bash
   cd apps/ipad && xcodebuild -project HwpEditor.xcodeproj -scheme HwpEditor -configuration Release -sdk iphoneos -archivePath build/HwpEditor.xcarchive archive CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY="" 2>&1 | tail -20
   ```
   ```bash
   cd apps/ipad && for x in build/Payload build/HwpEditor.ipa; do [ -e "$x" ] && mv "$x" "$HOME/.Trash/hwp-ipad-$(basename "$x")-$(date +%Y%m%d%H%M%S)"; done; mkdir -p build/Payload && cp -R build/HwpEditor.xcarchive/Products/Applications/HwpEditor.app build/Payload/ && (cd build && zip -qry HwpEditor.ipa Payload) && ls -lh build/HwpEditor.ipa
   ```
   이전 `Payload`·IPA는 휴지통으로 옮긴다. 기존 IPA에 `zip`을 다시 실행하면 지워진 파일이 IPA에 남기 때문이다.
4. Sideloadly로 `build/HwpEditor.ipa` 설치 → iPad 설정에서 개발자 모드 켜기·개발자 앱 신뢰.
5. (대안) Xcode로 실기기에 직접 설치: Xcode › Settings › Accounts에 Apple ID를 넣고 HwpEditor 타깃 Team을 Personal Team으로 고른 뒤
   ```bash
   xcodebuild -project HwpEditor.xcodeproj -scheme HwpEditor -configuration Debug -destination "id=<iPad UDID>" -derivedDataPath build/DeviceData -allowProvisioningUpdates build
   ```
   ```bash
   xcrun devicectl device install app --device <기기 ID> build/DeviceData/Build/Products/Debug-iphoneos/HwpEditor.app
   ```
   무료 계정 서명은 7일 뒤 만료되므로 그때 다시 설치한다. 무료 개발자 프로필로는 기기에 앱을 3개까지만 설치할 수 있다(SideStore로 설치한 앱 포함). 번들 ID는 `local.nightagain.hwpeditor2`(팀 `U6NSN46A6V`). 진단 파일은 `xcrun devicectl device copy from --domain-type appDataContainer --domain-identifier local.nightagain.hwpeditor2 --source Documents/diagnostics ...`로 가져온다.

   SideStore로 설치한 앱을 Xcode 빌드로 업데이트할 때는 기기의 실제 번들 ID를 먼저 확인한다. SideStore가 팀 ID를 붙인 `local.nightagain.hwpeditor2.U6NSN46A6V`이면 위 빌드 명령에 `PRODUCT_BUNDLE_IDENTIFIER=local.nightagain.hwpeditor2.U6NSN46A6V`를 더한다. 기본 ID로 설치하면 별도 앱으로 계산돼 3개 제한에 걸리고 기존 앱의 자료를 이어 쓰지 못한다. 다른 기기는 `xcrun devicectl device info apps --device <기기 ID>` 결과를 따르며, 실행·진단 복사에도 같은 실제 ID를 쓴다. 프로젝트의 기본 ID는 바꾸지 않는다.

   Xcode 설치판은 SideStore와 다른 인증서(`Apple Development: …`)로 서명된다. 처음 실행할 때 iPad가 인터넷에 연결돼 있지 않으면 '앱을 확인할 수 없음 — 개발자의 신뢰 여부를 확인하려면 인터넷 연결 필요'가 뜬다. 인터넷에 연결한 뒤 설정 › 일반 › VPN 및 기기 관리 › 그 개발자 › '앱 확인'을 누른다([Apple 지원 118254](https://support.apple.com/en-us/118254)). 이 화면에서 앱을 지우면 앱 안 데이터도 지워진다.

## 진단

진단 결과 파일: 파일 앱 › 나의 iPad › HwpEditor › `diagnostics` › `diag-*.json`. 파일에는 문서 이름 대신 이름의 SHA-256 앞 16자리(`documentHash`)를 적는다(이름은 진단 알림에만 보임). 웹 오류 문구(`webErrors`)에 든 문서 이름은 `<문서>`로 바꾼다.
웹 화면 콘솔은 Mac Safari › 개발자 메뉴 › 해당 iPad에서 볼 수 있다. 웹 검사기는 진단 실행에서만 켜진다: Xcode 스킴의 실행 인자 `-HWPInspectable`(검사기만) 또는 `-HWPDiagText`(검사기 + 진단에 입력 이벤트·문단 글자 포함, 시험 전용). 평소 실행은 입력 원문을 기록하지 않는다. Debug 빌드의 `-HWPFirstOpenDelay <초>`는 첫 열기의 파일 읽기를 늦춰 느린 파일 공급자를 흉내 낸다(UI 시험용).

웹 화면이 다시 시작되면(메모리 부족 등으로 웹 프로세스 종료, 백그라운드 뒤 포트 변경) 이전 화면에서 생긴 Studio 자동 저장본(입력을 10초 멈추거나 10분이 지나거나 앱을 벗어날 때 저장)이 있으면 원본을 다시 넘기지 않고 Studio의 '문서 복구' 창에서 고르게 한다. 없으면 마지막으로 연 원본을 다시 연다. 포트가 바뀌면 이전 주소의 복구본은 그 주소로 다시 열릴 때만 보인다. 내보내기·Studio 메뉴 저장은 파일 선택기에서 실제로 저장했을 때만 미저장 표시와 복구본을 정리한다(취소하면 그대로 남음).

## 자동 검사

실제 앱을 시험 전용 시뮬레이터에서 가상 문서로만 돌린다. 저장 왕복 시험은 `docanalyzer` 파서를 함께 쓴다(`DOCWORK_PYTHON`으로 Python 지정). 자동으로 보지 못한 것은 [UNTESTED.md](../../checks/ipad-ui/UNTESTED.md)에 있다.

iOS 26 시뮬레이터에서는 큰 문서나 표가 많은 문서를 열다 엔진이 죽을 수 있다(첫 오류 `access to a null reference`, 화면에는 `recursive use of an object detected…`). 26 계열 WebKit이 WASM을 잘못 컴파일하는 결함이고 27.0에서 고쳐졌다([WebKit 587d98e](https://github.com/WebKit/WebKit/commit/587d98eac)). 이 오류로 시험이 실패하면 iOS 27 시뮬레이터나 iPadOS 27 실기기로 확인한다.

```bash
xcrun simctl list devices available
HWP_SIMULATOR_UDID=<시험 전용 iPad 시뮬레이터 ID> npm run test:ipad
# 특정 시나리오만 실행
HWP_SIMULATOR_UDID=<같은 ID> npm run test:ipad -- -only-testing:EditorUITests/EditorUITests/testExportCancelKeepsUnsavedDocument
```

먼저 공통 자원을 준비하고(`npm run prepare:native`), 시험 전용 시뮬레이터의 언어를 한국어로 설정하고 두벌식 한글 키보드를 추가한다. Simulator의 I/O → Keyboard에서 Connect Hardware Keyboard를 꺼 화면 자판이 나오게 한다. 기존 사용자 데이터가 있는 시뮬레이터·앱에 실행하지 않는다. 테스트가 미저장 복구본을 버리며, 진단에 가상 입력 문자를 남긴다. 실기기 실행은 시험용 앱을 프로젝트 번들 ID(`local.nightagain.hwpeditor2`)로 따로 설치하므로, 평소 쓰는 앱이 같은 ID면 실행하지 않는다(`xcrun devicectl device info apps --device <기기 ID>`로 확인).

결과는 실행마다 새 `output/ipad-ui/run.*/tests.xcresult`에 남는다(진단 문자열과 실패 화면 첨부).

`testHancomHardwareKeys`는 전체 명령에서 건너뛰고(skip), Mac 키 입력으로 따로 실행한다. XCTest `typeKey`는 이 시뮬레이터에서 ⌘·⌥·⇧를 빠뜨려 쓰지 않는다.

```bash
HWP_SIMULATOR_UDID=<시험 전용 ID> bash apps/ipad/scripts/test-ui-host-keys.sh
```

이 스크립트는 Simulator를 다시 시작하고 하드웨어 키보드를 연결한 뒤, 시험이 준비 파일을 쓰면 osascript로 ⌥⇧↑·⌘K·D를 보낸다. 실행 동안 Simulator의 ⌘K(Toggle Software Keyboard) 단축키를 바꿔 두고, 끝나면 단축키와 하드웨어 키보드 연결을 되돌린다. 실행하는 앱의 손쉬운 사용 권한과 화면 잠금 해제가 필요하고, 시험 중 다른 창을 앞으로 가져오면 키가 그 창으로 간다. Simulator의 Send Keyboard Input to Device(가로채기)를 켜면 합성 키가 기기에 닿지 않는다. 화면이 잠긴 동안에는 Simulator 창이 열리지 않아 두 방식 모두 실패한다.

원본 저장 시험(연속 저장, 바깥 변경 확인, 암호 문서, 끊긴 위치, 받은 사본·샘플의 내보내기)도 전체 명령에서 건너뛰고 파일 앱 위치를 정해 따로 실행한다.

```bash
HWP_SIMULATOR_UDID=<시험 전용 ID> bash apps/ipad/scripts/test-ui-save.sh
```

기본 위치는 '나의 iPad'다. 여기서는 시험이 받은 사본을 열어 내보내기 선택기로 그 위치에 저장한 파일을 열기 선택기로 다시 연다. 파일 공급자가 Mac에서 직접 만든 파일을 목록에 올리지 않기 때문이다(이미 있는 파일의 내용 변경은 반영됨). iCloud·SMB는 Mac 쪽 폴더에 만든 파일이 동기화로 목록에 올라오므로 창구로 바로 만든다. 샘플은 `HWP_SAVE_SAMPLE`(`apps/ipad/web/studio/samples`의 파일, 기본 `biz_plan.hwp`, HWPX면 HWPX로 저장)로 고른다. 시험 파일 `save-*.hwp`는 위치에 남으므로 파일 앱에서 지운다. 다른 위치는 `HWP_SAVE_DIR`(그 위치의 Mac 쪽 폴더)과 `HWP_SAVE_PICKER`(선택기에서 누를 이름들, `/`로 구분)를 주고 실행한다. 시험은 위치 폴더의 파일과 샘플을 스크립트가 띄운 Mac 쪽 창구(`scripts/save-host.py`, HTTP)로 읽고 쓴다. 실기기의 시험 실행 앱이 Mac 파일을 직접 읽지 못해서이며 시뮬레이터도 같은 길을 쓴다.

실기기는 `HWP_DEVICE_UDID`(`xcrun xctrace list devices`의 ID)를 주고, Mac에서도 보이는 위치(iCloud Drive 폴더, Mac에 연결한 SMB 공유)를 `HWP_SAVE_DIR`·`HWP_SAVE_PICKER`로 지정한다. iPad와 Mac이 같은 네트워크에 있어야 하며(창구 주소는 Mac `en0`, 다르면 `HWP_SAVE_HOST_IP`), 첫 실행에서 시험 실행 앱의 로컬 네트워크 허용 알림을 시험이 누른다. 무료 개발자 프로필은 앱 3개까지라 시험용 앱과 시험 실행 앱(`local.nightagain.hwpeditor.uitests.xctrunner`) 두 칸이 필요하다. 위치마다 시험 폴더 이름을 달리한다(선택기가 마지막에 연 폴더에서 열리면 폴더 이름으로만 '이미 그 폴더'를 판정함). 실행 전 준비: Xcode › Settings › Accounts에 Apple ID, iPad 설정 › 개발자 › UI 자동화 켬(없으면 `Timed out while enabling automation mode`), VPN 앱 끔(켜 있으면 창구 요청이 -1009), 자동 잠금 '안 함'(잠기면 시험 실행 앱이 시작하지 못하고 멈춤). 시험 실행 앱은 화면 앞에 있을 때만 로컬 네트워크 허용을 물어, 시험이 그 앱을 잠시 앞으로 불러 허용을 누른다. 실기기에서는 시험 실행 앱의 파일을 `app.open`으로 넘기지 못해 받은 사본 시험(`testCopiesSaveThroughExport`)은 건너뛴다.

```bash
HWP_DEVICE_UDID=<기기 ID> HWP_SAVE_DIR="$HOME/Library/Mobile Documents/com~apple~CloudDocs/hwp-save-ui" HWP_SAVE_PICKER="iCloud Drive/hwp-save-ui" HWP_SAVE_WAIT=180 bash apps/ipad/scripts/test-ui-save.sh
HWP_DEVICE_UDID=<기기 ID> HWP_SAVE_DIR=/Volumes/<공유>/<폴더> HWP_SAVE_PICKER="<서버 주소>/<공유>/<폴더>" HWP_SAVE_WAIT=60 bash apps/ipad/scripts/test-ui-save.sh
```

시뮬레이터에서는 iCloud Drive 목록이 내려오지 않고 SMB 연결도 끝나지 않으므로 두 위치는 실기기로만 확인한다. 받은 사본 시험은 실기기에서 건너뛴다. 77쪽 문서는 열 글자 반영에 1초 넘게 걸려, 입력 직후 앱을 전환하면 남은 글자가 사라진 적이 있다(시험은 입력 뒤 5초 기다림).

`-HWPDiagText` 실행에서만 문단과 시험 상태(배율·선택·미저장)를 진단 알림에 제공하고 '되돌리기 시험'·'다시 실행 시험' 단추를 표시한다. 이 단추는 네이티브 처리 함수를 확인하며, Magic Keyboard의 실제 키 전달을 검증하지 않는다. 같은 시험 모드에서만 현재 캐럿을 '시험 캐럿' 접근성 요소로 노출하므로, 진단창을 닫고 키보드·문서가 재배치된 뒤에도 현재 위치를 읽는다. `-HWPNoAnimations`는 앱 애니메이션을 끈다(`launchBlank`로 시작하는 시험). 켜 두면 실기기에서 XCUITest가 키마다 캐럿 깜박임·빛 효과가 끝나기를 60초씩 두 번 기다리며(`App animations complete notification not received`) 작성 시험이 몇 시간씩 걸렸다(확인 2026-12-21, 끈 뒤 대기 0회).
