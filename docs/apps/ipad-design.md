# iPad Pro 13"(M4)용 한글 문서 편집기 설계

- 작성일: 2026-10-15 (같은 날 검토 후 개정 — 11장 검토 기록)
- 범위: 설계만(작성 당시). 상태 2026-12-09: 이 설계로 `apps/ipad/`가 구현됐다. 현재 구성·남은 일은 `apps/ipad/README.md`가 원본이고 이 문서는 설계 기록이다.
- 기준: macOS 앱(`apps/macos/`)과 같은 엔진·화면·글꼴을 쓰고, iPad에 맞는 파일·입력·인쇄 처리를 더한다.

## 1. 결론

**UIKit 문서 앱(UIDocument) + WKWebView 안의 rhwp Studio**로 만든다.

- 문서 엔진·편집 화면은 macOS 앱의 `static/`(rhwp Studio — 기준 커밋은 `editor/upstream.lock.json`, `@rhwp/editor` SDK, `host.js`, 한컴 글꼴)을 그대로 넣는다. 편집 기능과 줄바꿈 결과가 macOS 앱과 같다.
- 앱 안에서 `127.0.0.1` 전용 HTTP 서버를 띄운다. SDK가 http(s) origin만 허용하기 때문이다(`file:`·사용자 정의 scheme 거부).
- 파일 열기·저장, PDF·인쇄, 키보드 단축키는 네이티브(Swift)가 맡는다. WebKit에는 파일 선택기 API(`showSaveFilePicker`)가 없어 Studio의 저장이 "다운로드"로 바뀌고, 앱 안 `window.print()` 동작도 보장되지 않기 때문이다.
- 문서 모델은 SwiftUI `ReferenceFileDocument`가 아니라 UIKit `UIDocument`를 쓴다. 저장 바이트를 JavaScript에서 **비동기로** 받아야 하는데, `ReferenceFileDocument`의 `snapshot`은 동기 함수라서 맞지 않는다. `UIDocument`는 저장 함수를 재정의해 비동기 내보내기를 먼저 끝낼 수 있다.
- 빌드는 Intel Mac(macOS 26.7.1, Xcode 26.5)에서 **서명하지 않은 IPA**를 만들고, Sideloadly로 무료 Apple 계정 서명을 붙여 iPad에 사이드로딩한다(7일 유효, 자동 갱신 기능 있음). 시제품은 iPad 시뮬레이터에서 먼저 시험한다.
- 사용자 조건(10장): iPad 8GB RAM·iPadOS 27.2 베타, 입력은 Magic Keyboard·트랙패드와 화면 키보드. 손가락 커서 이동·블록 선택도 2026-10-17 사용자 실기기 신고에 따라 범위에 포함했다. Pencil 손글씨는 범위 밖이다.

## 2. 대상과 전제

| 항목 | 값 | 근거 |
|---|---|---|
| 기기 | iPad Pro 13"(M4) **256GB, 8GB RAM**, 2752×2064 px(264 ppi), ProMotion 10–120Hz | Apple 기술 사양, 사용자 답변 |
| OS | **iPadOS 27.2 베타** | 사용자 답변 |
| 입력 | **Magic Keyboard·트랙패드, 화면 키보드**(Pencil·손가락 터치는 보조) | 사용자 답변 |
| 빌드 Mac | Intel Mac(x86_64), **macOS 26.7.1, Xcode 26.5**(iOS 26.5 SDK·시뮬레이터 런타임). 1단계 시뮬레이터 빌드 통과 | Mac에서 `sw_vers`·`xcodebuild -version`·`xcrun simctl list runtimes` 확인(2026-10-15) |
| 설치 | **서명 안 한 IPA를 Sideloadly로 사이드로딩**. 무료 Apple 계정 서명은 7일 유효(Sideloadly 자동 갱신), 무료 계정은 기기 3대·앱 3개 제한 | Sideloadly 안내, Apple Developer 계정 도움말 |
| 배포 | 본인 iPad 전용(App Store 배포 안 함). 한컴 글꼴 포함 때문 | macOS 앱과 같은 조건 |

## 3. 방식 비교

| 방식 | 편집 기능 | 파일 연동(파일 앱·제자리 저장) | 글꼴 | macOS 앱과 코드 공유 | 판단 |
|---|---|---|---|---|---|
| A. PWA(Safari 홈 화면 추가) | Studio 전체 | 약함: 열기는 파일 선택, 저장은 다운로드(덮어쓰기 불가) | 서버에 한컴 글꼴을 올려야 함 | 정적 파일 그대로 | 앱 없이 바로 쓸 수 있지만 저장 흐름이 불편 |
| **B. UIKit 문서 앱 + WKWebView + rhwp Studio** | **Studio 전체** | **강함: 문서 탐색기, 제자리 열기·저장, 자동 저장** | **앱 안에 포함** | **`static/` 공유** | **권장** |
| C. 네이티브 렌더러(rhwp `ios/devel`의 AlHangeul: Rust C FFI + CoreGraphics) | 거의 없음(FFI: 열기·쪽 수·SVG·텍스트 쓰기 최소) | 강함 | CoreText | 엔진만 공유 | 2026-05-14 이후 갱신 없음. 편집 UI를 새로 만들어야 함 |

## 4. 구조

```
┌ iPad 앱(Swift) ────────────────────────────────────────────────────┐
│ UIDocumentBrowserViewController ─ 시작 화면, 파일 앱·NAS 문서 선택 │
│ HwpDocument: UIDocument ─ 제자리 열기·저장·자동 저장                │
│ EditorViewController                                                │
│   └ WKWebView ── http://127.0.0.1:47823/index.html                  │
│        ├ host-adapter.js(WKUserScript) → window.hwpHost              │
│        ├ host.js + @rhwp/editor SDK (호스트 페이지)                 │
│        └ iframe: studio/ (rhwp Studio, WASM, CanvasKit)             │
│             └ studio-hooks.js(WKUserScript, 하위 프레임용)          │
│ LoopbackServer(Network.framework NWListener, loopback 전용)         │
│ Bridge(WKScriptMessageHandler + callAsyncJavaScript)                │
│ PdfExporter(쪽별 createPDF → PDFKit 병합) ── PDF·인쇄               │
└─────────────────────────────────────────────────────────────────────┘
```

### 4.1 macOS 앱과 나누는 부분

| 부분 | macOS(Electron) | iPad(Swift) |
|---|---|---|
| 정적 파일 `static/` | 공유 | 공유(번들 리소스) |
| 로컬 서버 | `server.js`(Node http) | `LoopbackServer.swift`(NWListener) |
| 메뉴 → Studio 명령 | `main.js` → IPC → `host.js` | `UIKeyCommand`·메뉴 막대 → `hwpHost.onCommand` → `host.js` |
| 파일 열기 | Finder `open-file` → IPC | `HwpDocument.load` → base64 → `hwpHost.onLoadFile` |
| 저장 | Studio의 파일 저장 API(Chromium) | `HwpDocument.save` 재정의 → `exportHwp/Hwpx` → base64 → 파일 |
| 미저장 감지 | Studio `beforeunload` | SDK `commands.context().isDirty` 확인 → `updateChangeCount` |
| PDF·인쇄 | Studio `print.html` + `@font-face` | 쪽별 SVG → 숨은 WKWebView → 쪽마다 `createPDF` → PDFKit |

`host.js`는 `window.hwpHost`(`onLoadFile`, `onCommand`, `setTitle`)만 바라본다. iPad에서는 같은 이름의 어댑터(`host-adapter.js`)를 WKUserScript로 넣어 `window.webkit.messageHandlers`와 잇는다. `host.js`는 고치지 않는다.

### 4.2 네이티브 ↔ 웹 데이터 전달

- `WKScriptMessage.body`는 NSNumber·NSString·NSDate·NSArray·NSDictionary·NSNull만 받는다(바이너리 불가). 문서 바이트는 **base64 문자열**로 주고받는다.
  - 열기: Swift → `callAsyncJavaScript("hwpHost.__deliver(name, b64)")` → 어댑터가 `Uint8Array`로 바꿔 `onLoadFile` 콜백 호출
  - 저장: Swift → `callAsyncJavaScript("return b64(await window.__hwpStudio.exportHwpx())")` → 문자열 반환 → `Data(base64Encoded:)`
  - ponytail: base64는 크기가 1.33배이고 문자열 복사가 생긴다. 수십 MB 문서에서 느리면 로컬 서버에 일회용 토큰 경로(`GET /doc/<token>`, `PUT /save/<token>`)를 추가한다.
- 상태 조회: `callAsyncJavaScript("return await window.__hwpStudio.commands.context()")` → `isDirty`, `canUndo`, `canRedo`, `sourceFormat`(macOS 앱에서 반환값 확인함)

## 5. 기능별 설계

### 5.1 문서 열기·저장

- 문서 형식 선언(Info.plist)
  - `UTImportedTypeDeclarations`: `.hwp`(public.data 준수), `.hwpx`(public.zip-archive 준수). 식별자는 앱 고유값(`local.nightagain.hwp`, `local.nightagain.hwpx`)을 쓴다. 한컴오피스 iOS 앱이 같은 확장자를 선언해도 충돌하지 않게 하기 위해서다.
  - `CFBundleDocumentTypes`(LSHandlerRank `Alternate`), `UISupportsDocumentBrowser = YES`, `LSSupportsOpeningDocumentsInPlace = YES`: 파일 앱·iCloud Drive·NAS(SMB) 위치의 문서를 복사하지 않고 연다.
- `HwpDocument: UIDocument`
  - `load(fromContents:ofType:)`: 바이트 보관 → 편집 화면이 준비되면 웹으로 전달
  - `save(to:for:completionHandler:)` 재정의: ① 메인 스레드에서 `exportHwp()` 또는 `exportHwpx()`(원본 형식 = `context().sourceFormat`) ② 결과를 `pendingData`에 넣고 ③ `super.save`를 호출 → `contents(forType:)`가 `pendingData`를 돌려준다 ④ 성공하면 SDK `notifySaved()`
  - 내보내기 실패·0바이트면 `super.save`를 부르지 않고 실패로 끝낸다(원본 유지). 쓰기 자체는 UIDocument가 파일 조정(file coordination)·안전한 교체를 처리한다.
- 미저장 감지·자동 저장
  - SDK `onDocumentChanged`는 문서 에이전트 명령 이벤트라 사용자 편집 감지에 쓰지 않는다.
  - 입력·명령 실행 뒤와 1초 간격으로 `context().isDirty`를 확인하고, 처음 `true`가 되면 `updateChangeCount(.done)`. UIDocument가 주기적으로 자동 저장한다.
- 다른 이름으로 저장·형식 변환(HWP↔HWPX): 내보낸 바이트를 임시 파일로 쓴 뒤 `UIDocumentPickerViewController(forExporting:)`.

### 5.2 Studio 내부 파일 명령 처리

Studio 메뉴의 "열기·저장·인쇄"는 WebKit에서 앱 문서 관리를 우회한다. 하위 프레임용 `studio-hooks.js`(WKUserScript, `forMainFrameOnly: false`, 문서 시작 시 주입)로 막는다.

| Studio 동작(WebKit) | 문제 | 처리 |
|---|---|---|
| 열기: `<input type=file>` 선택 | 현재 창에 다른 파일이 열려 UIDocument와 어긋남 | 파일 입력의 `click`·`showPicker`를 가로채 네이티브 "열기"(문서 탐색기, 새 창)로 보낸다 |
| 저장·다른 이름으로 저장: `a[download]` 다운로드 | 원본 덮어쓰기 불가 | 단축키·앱 메뉴의 저장은 네이티브 경로. Studio 메뉴에서 생긴 다운로드는 `WKDownloadDelegate`로 받아 "다른 이름으로 저장" 선택기로 넘긴다 |
| 인쇄·PDF: `print.html` 프레임의 `window.print()` | 동작 보장 안 됨 | `print.html` 프레임의 `window.print`가 문서 HTML·제목을 보내고 네이티브 `PrintPDFMaker`(`PrintPDF.swift`)가 화면 밖 웹뷰에서 쪽마다 `createPDF`로 떠서 PDFKit으로 합친 뒤 공유 시트를 띄운다(2026-11-10). Studio 미리 보기(팝업)는 열지 않는다 |

### 5.3 편집 화면

- Studio의 메뉴·도구 막대·상태 표시줄을 그대로 쓴다(`createStudio` 기본 chrome).
- 화면 그리기: `renderer: 'canvaskit'`(WebGL2). 쓸 수 없는 문서는 Studio가 canvas2d로 바꾼다. macOS 앱과 같은 설정이다.
- 13" 화면(가로 1376×1032 pt): 쪽 너비 맞춤 기본, 핀치 확대는 Studio 확대 명령으로 연결(WKWebView 자체 확대는 끈다).
- 터치: Studio의 마우스 선택 처리에 iOS 터치를 연결한다(docwork `rhwp-ios-editing-studio.patch`). 탭은 커서 배치, 두 번 탭은 해당 줄 선택, 길게 누른 뒤 끌기는 블록 선택이다. 짧은 끌기는 브라우저 스크롤을 유지하고, 핀치는 ViewportManager의 기존 문서 배율·앵커·지연 래스터 처리로 연결한다. 화면 키보드 스페이스바 길게 누르기(트랙패드)로 캐럿을 옮기는 것은 입력용 contentEditable div를 안 보이는 글자로 채워 iOS가 캐럿을 옮길 자리를 만들고, 그 이동을 방향키로 바꿔 문서 캐럿에 반영한다(docwork `rhwp-ios-trackpad-studio.patch`, `ios-trackpad.ts`). 사용법은 `../apps/ipad/README.md`, 실기기 검증 상태는 `작업노트.md`가 원본이다.

### 5.4 글꼴

- macOS 앱의 `static/hancom-fonts/`(38 face, 약 408MB)를 그대로 넣는다.
- 화면: `host.js`의 호스트 글꼴 공급자(`rhwpStudio.fonts.setProvider`). iframe realm의 `fetch`로 ArrayBuffer를 만들므로 WebKit에서도 같은 코드로 동작할 것으로 본다(확인 필요).
- PDF: 5.5의 PDF 페이지에 `fonts.css`를 붙인다. 한양 글꼴은 이미 cmap을 보정한 사본이라 WebKit 글꼴 검사기에서도 거부되지 않을 것으로 본다(확인 필요).
- 줄바꿈·쪽 나눔은 rhwp 내장 글꼴 폭으로 계산하므로 macOS·Windows와 같다.
- 메모리: 문서가 쓰는 글꼴만 필요할 때 읽는다.

### 5.5 PDF 내보내기·인쇄

1. 브리지가 SDK `pageCount()`·`getPageSvg(i)`로 쪽별 SVG를 받는다.
2. 숨은 WKWebView에 모든 쪽을 세로로 쌓은 HTML(`fonts.css` 포함)을 연다. 각 쪽의 크기는 SVG의 `width`·`height`에서 읽는다.
3. `document.fonts.ready` 뒤 쪽마다 `WKPDFConfiguration.rect`를 그 쪽 영역으로 지정해 `createPDF`를 호출한다. `createPDF`는 지정 영역을 한 장으로 만들고 자동으로 쪽을 나누지 않기 때문이다.
4. PDFKit `PDFDocument`로 쪽들을 합친다 → 공유 시트(파일 저장·AirDrop), 인쇄는 `UIPrintInteractionController`.

- 확인 필요: `getPageSvg`(화면용 SVG)와 Studio 인쇄용 SVG(`print` 프로필)의 차이, SVG 단위(px)를 PDF 포인트로 바꾸는 비율.

### 5.6 키보드·Pencil·창

- 단축키(2026-10-17부터 한컴 공식 단축키 우선, Ctrl은 ⌘. 현재 목록은 `apps/ipad/README.md`): `UIKeyCommand`로 ⌥O·⌘S·⌥V·⌘P와 겹글쇠 첫 키를 등록하고 Studio 명령 ID(`file:save`, `edit:undo` 등)로 보낸다. 명령 ID는 macOS 앱과 같다. WKWebView가 키를 먼저 소비하면 앱 단축키가 안 불릴 수 있다(위험 4).
- iPadOS 메뉴 막대: 같은 명령을 `UIMenuBuilder`로 등록한다.
- 한글 입력: Studio는 숨은 입력란으로 IME 조합을 받는다. 화면 키보드·하드웨어 키보드 둘 다 시험한다(위험 1).
- Apple Pencil 손글씨 입력(Scribble): 숨은 입력란에 붙지 않을 수 있다. 1차 범위에서 보장하지 않는다(위험 2).
- 여러 창: 문서마다 창(scene) 하나. Stage Manager에서 두 문서를 나란히 연다.

### 5.7 로컬 서버

- `NWListener`, `requiredInterfaceType = .loopback`, 고정 포트 47823(사용 중이면 +1~+9). origin이 같아야 Studio의 자동 저장 복구본(IndexedDB)이 남는다.
- GET·HEAD만 받고, 번들 `static/` 밖 경로·`sw.js`는 거부한다(macOS `server.js` 규칙과 동일, 같은 테스트 사례 재사용).
- ATS: `NSAppTransportSecurity › NSAllowsLocalNetworking = YES`.
- 앱이 백그라운드로 가면 리스너를 멈추고, 돌아오면 같은 포트로 다시 연다. WKWebView는 새로 고치지 않는다(이미 받은 자원으로 문서 상태 유지).
- 확인 필요: loopback 전용 리스너에서 "로컬 네트워크" 권한 요청이 뜨는지.

### 5.8 보안

- 외부 네트워크 요청 없음: Studio는 외부 웹폰트를 끈 빌드(`RHWP_DISABLE_EXTERNAL_WEBFONTS=1`)를 쓴다. WKWebView 탐색은 `127.0.0.1:포트`만 허용하고 외부 링크는 Safari로 넘긴다.
- 브리지 메시지는 `frameInfo.securityOrigin`이 `http://127.0.0.1:포트`인 프레임에서 온 것만 받는다. 하위 프레임(`studio-hooks.js`)이 보낼 수 있는 메시지는 `request-open`, `request-print`뿐이다.

## 6. 폴더 구조(예정)

```
hwp-web/                   공유 정적 파일(현재 apps/macos/static을 옮김)
apps/macos/                   Electron 껍데기(static → ../hwp-web 참조)
apps/ipad/
  project.yml              XcodeGen 설정(또는 .xcodeproj)
  Sources/
    AppDelegate.swift, SceneDelegate.swift
    DocumentBrowserViewController.swift   시작 화면
    HwpDocument.swift      UIDocument(읽기·비동기 저장)
    EditorViewController.swift  WKWebView, 브리지, 미저장 감지
    LoopbackServer.swift   NWListener 정적 서버
    PdfExporter.swift      쪽별 PDF, 병합, 인쇄
    Commands.swift         UIKeyCommand·메뉴 막대
    host-adapter.js        window.hwpHost ↔ webkit.messageHandlers
    studio-hooks.js        Studio 열기·인쇄 가로채기
  Resources/web → ../hwp-web (빌드 단계에서 복사)
  Tests/                   서버 경로 규칙, base64 왕복, 저장 왕복
```

## 7. 빌드·설치 절차

### 7.1 Mac: IPA 만들기

1. Xcode 26.5 설치됨(2026-10-15 확인). 배포 대상이 17.0이라 iOS 26.5 SDK로 빌드된다. Xcode 27은 iPadOS 27 기기에 USB로 직접 설치(Run)할 때만 필요할 수 있다(미확인).
2. 시뮬레이터 시험: Xcode에서 iPad Pro 13-inch(M4) 시뮬레이터로 실행. 서명·기기가 없어도 된다.
3. 서명 없이 보관(archive) → IPA 포장:
   ```bash
   xcodebuild -project apps/ipad/HwpEditor.xcodeproj -scheme HwpEditor -configuration Release -sdk iphoneos -archivePath build/HwpEditor.xcarchive archive CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY=""
   ```
   ```bash
   mkdir -p build/Payload && cp -R build/HwpEditor.xcarchive/Products/Applications/HwpEditor.app build/Payload/ && (cd build && zip -qry HwpEditor.ipa Payload)
   ```
   - 배포 대상(Deployment Target)은 iPadOS 27.0 이하로 둔다. iPadOS 27.2 베타 기기에서도 실행된다.
   - 앱 크기는 한컴 글꼴 때문에 약 450MB다.

### 7.2 iPad에 설치(사이드로딩)

1. iPad: 설정 → 개인정보 보호 및 보안 → 개발자 모드 켜기(재시동 필요). 개발용 인증서로 서명된 사이드로딩 앱은 개발자 모드가 있어야 실행된다.
2. Sideloadly(Windows·Mac 모두 지원)에 iPad를 USB-C로 연결 → `HwpEditor.ipa` 선택 → Apple 계정으로 서명·설치.
3. iPad: 설정 → 일반 → VPN 및 기기 관리 → 해당 Apple 계정 개발자 앱 신뢰.
4. 7일마다 다시 서명해야 한다. Sideloadly 자동 갱신을 켜 두거나 2단계를 반복한다. 앱 데이터(설정·자동 저장 복구본)는 같은 번들 ID로 재설치하면 유지된다.

- 확인 필요: Sideloadly의 iPadOS 27.2 베타 지원 여부. 베타 OS에서 설치가 막히면 Xcode 27.2 베타로 USB 직접 설치(Run)로 대신한다.

### 7.3 문제 진단

사이드로딩 앱은 Xcode 디버거를 붙이기 어렵다. 시험용 빌드에서 `WKWebView.isInspectable = true`로 두고, Mac의 Safari → 개발자 메뉴 → iPad로 웹 화면(콘솔·네트워크)을 본다. iPadOS 27.2 베타를 검사하려면 Mac Safari가 그 버전을 지원해야 한다(Safari Technology Preview가 필요할 수 있음).

## 8. 위험과 검증

우선순위는 10장 답변(8GB RAM, iPadOS 27.2 베타, 키보드·트랙패드·화면 키보드 사용) 기준이다.

| # | 위험 | 우선순위 | 확인 방법 | 대안 |
|---|---|---|---|---|
| 1 | WKWebView에서 한글 IME 조합·커서 이동이 Studio와 맞지 않음 | **높음** | **화면 키보드**와 Magic Keyboard로 입력·삭제·자모 조합·표 셀 입력, 화면 키보드가 편집 영역을 가리는지 | rhwp에 iPad 입력 문제 보고, 필요 시 입력 어댑터 |
| 4 | WKWebView가 ⌘S 등 단축키를 먼저 소비 | **높음** | Magic Keyboard로 편집 중 단축키 | `studio-hooks.js`에서 keydown을 받아 네이티브로 전달 |
| 5 | CanvasKit(WebGL2) 메모리·발열 | **높음(8GB)** | 77쪽 문서 스크롤·확대 | canvas2d로 고정 |
| 6 | 대형 글꼴로 웹 콘텐츠 프로세스 종료 | **높음(8GB)** | 함초롬·HY·한컴 고딕 혼합 문서 | 글꼴 공급 범위 축소 |
| 11 | iPadOS 27.2 베타의 WebKit 변경·버그 | 중간 | 정식 27.1 대비 차이 기록 | 베타 갱신 후 재시험, rhwp·Apple에 보고 |
| 12 | Sideloadly의 27.2 베타 미지원 | 중간 | 첫 설치 시 | Xcode 27.2 베타로 USB 직접 설치 |
| 3 | 트랙패드 포인터·손가락 터치로 커서·선택·문맥 메뉴가 안 됨 | 중간(트랙패드) / 낮음(손가락) | 트랙패드 클릭·끌기·두 손가락 클릭, 손가락 탭·길게 누른 뒤 끌기 | 손가락 선택 연결을 추가했으며 실기기 검증 상태는 작업노트 참조 |
| 7 | `getPageSvg` PDF와 Studio 인쇄 결과 차이 | 중간 | macOS 앱 PDF와 쪽별 비교 | Studio 인쇄 프레임 내용을 직접 PDF화 |
| 8 | 백그라운드 복귀 후 서버 포트 변경 | 중간 | 앱 전환 반복 | 포트 고정 실패 시 복구본 안내 |
| 9 | 파일 앱의 NAS(SMB) 문서 제자리 저장 | 중간 | NAS 문서 열기·저장·다른 기기에서 확인 | 로컬 복사 후 저장 |
| 10 | base64 전달이 큰 문서에서 느림 | 낮음 | 30MB 이상 문서 열기·저장 시간 | 로컬 서버 토큰 경로(4.2) |
| 2 | Pencil 손글씨 입력 미동작 | 범위 제외 | — | — |

완료 기준: 샘플 6종(macOS 앱 점검과 같은 문서)을 열기 → 편집 → HWP·HWPX 저장 → 다시 열기 쪽 수 일치, 한컴 글꼴 표시, PDF 쪽 수 일치, 화면 키보드·Magic Keyboard 한글 입력과 단축키 통과, 8GB 기기에서 77쪽 문서 편집 중 앱 종료 없음.

## 9. 단계

1. 시제품(시뮬레이터 → 사이드로딩 실기기): WKWebView + 로컬 서버 + 샘플 문서 표시 + 한글 입력(화면·하드웨어)·단축키·메모리 시험(위험 1·4·5·6 먼저 확인) — **구현: `apps/ipad/`(2026-10-15), Mac 시뮬레이터 빌드·실행 통과(2026-10-15: 열기·내보내기·다시 열기·진단), 한글 입력·단축키·기기 시험 전**
2. 문서 앱: 문서 탐색기, UIDocument 열기·비동기 저장·자동 저장, 단축키·메뉴, Studio 열기 가로채기
3. 글꼴·PDF·인쇄
4. 검증: 8장 완료 기준, NAS 문서, 8GB·16GB 메모리 조건
5. 공유 구조 정리(`hwp-web/` 분리, macOS 앱 경로 변경)

## 10. 사용자 확인 결과 (2026-10-15)

| 질문 | 답 | 설계 반영 |
|---|---|---|
| 개발자 계정·설치 방식 | IPA 사이드로딩 | 7장: 서명 없는 IPA + Sideloadly, 개발자 모드, 7일 재서명 |
| iPad 용량·OS | 256GB(8GB RAM), iPadOS 27.2 베타 | 메모리 위험(5·6) 높음, 베타 위험(11·12) 추가, 배포 대상 27.0 이하 |
| Mac macOS | Tahoe 26.6 이상 | 실측 macOS 26.7.1·Xcode 26.5로 빌드(2026-10-15) |
| 입력 방식 | Magic Keyboard·트랙패드, 화면 키보드 | 위험 1·4 높음, 손가락 터치 낮음, Pencil 제외 |

남은 확인: Xcode 26.5로 만든 IPA가 iPadOS 27.2 베타에서 실행되는지, Sideloadly의 iPadOS 27.2 베타 지원. 대안 경로(USB 직접 설치)를 쓸 때만 Xcode 27이 이 Intel Mac에서 설치·실행되는지 확인한다.

## 11. 검토 기록 (2026-10-15)

| 초안 | 문제 | 개정 |
|---|---|---|
| SwiftUI `DocumentGroup` + `ReferenceFileDocument` | `snapshot`이 동기라 JS 비동기 내보내기를 기다릴 수 없음 | UIKit `UIDocument`, `save` 재정의로 내보내기 후 저장 |
| SDK `onDocumentChanged`로 변경 감지 | 이 이벤트는 문서 에이전트 명령용(사용자 편집 아님) | `commands.context().isDirty` 확인(macOS 앱에서 반환값 확인) |
| 바이트 전달 방식 미정 | `WKScriptMessage`는 바이너리 불가 | base64 + 크기 한계 시 토큰 경로 |
| `createPDF` 한 번으로 PDF | 자동 쪽 나눔 없음(긴 한 장) | 쪽마다 `rect` 지정 후 PDFKit 병합 |
| Studio 메뉴의 열기·저장 미고려 | WebKit에서 파일 선택·다운로드로 동작해 문서 관리 우회 | `studio-hooks.js` 가로채기, 다운로드는 다른 이름으로 저장 |
| 터치 편집·단축키 우선순위 미고려 | 캔버스 편집기에서 손가락 선택·⌘키가 막힐 수 있음 | 위험 3·4 추가, 시제품 1단계에서 확인 |
| 브리지 수신을 최상위 프레임으로 한정 | 하위 프레임 가로채기 메시지를 못 받음 | origin 기준으로 허용, 하위 프레임 메시지 종류 제한 |
| Xcode 직접 설치(Run) 전제 | 사용자는 IPA 사이드로딩 예정 | 서명 없는 IPA 빌드 + Sideloadly, Safari 웹 검사기로 진단 |
| 입력·메모리 우선순위 미정 | 사용자 조건 확정(8GB, 키보드·화면 키보드) | 위험 표에 우선순위 열 추가 |

## 근거자료

- iPad Pro 13-inch (M4) Tech Specs — Apple Support — 2026-10-15 조회 — https://support.apple.com/en-us/119891
- SDK and system requirements(Xcode 27: macOS Tahoe 26.6 이상) — Apple Developer — 2026-10-15 조회 — https://developer.apple.com/xcode/system-requirements/
- Developer account overview(개인 팀 7일 만료, 기기 3대) — Apple Developer — 2026-10-15 조회 — https://developer.apple.com/help/account/basics/about-your-developer-account/
- Sideloadly — 무료 Apple 계정 사용, 7일 유효·자동 갱신 — 2026-10-15 조회 — https://sideloadly.io/
- 사이드로딩 앱의 개발자 모드 필요(iOS 16 이후) — AltStore 사용자 커뮤니티 등 2차 자료 — 설치 시 재확인
- 서명 없는 IPA 만들기(Payload 폴더 압축) — MrKai77/Export-unsigned-ipa-files 등 2차 자료
- WKScriptMessage `body` 허용 형식(NSNumber·NSString·NSDate·NSArray·NSDictionary·NSNull) — Apple 문서 인용(Capital One Tech 글, Stack Overflow 31738528 경유) — 시제품에서 재확인
- WKWebView `createPDF(configuration:)` — Apple Developer 문서. 자동 쪽 나눔 없음은 Stack Overflow 70337689 등 2차 자료 — 시제품에서 재확인
- The File System API with Origin Private File System — WebKit 블로그 — https://webkit.org/blog/12257/the-file-system-access-api-with-origin-private-file-system/ (WebKit의 파일 시스템 API는 OPFS 범위). 파일 선택기 미지원은 2차 자료(TestMu AI)로 보완 — 시제품에서 직접 확인
- rhwp `ios/devel` 브랜치 AlHangeul — edwardkim/rhwp — 최종 커밋 2026-05-14 — https://github.com/edwardkim/rhwp/tree/ios/devel/rhwp-ios
- @rhwp/editor `index.d.ts`(studioUrl은 http(s)만, `onDocumentChanged`는 agent 명령 이벤트, `commands.context()`), HOST_FONTS.md — rhwp v0.8.7
