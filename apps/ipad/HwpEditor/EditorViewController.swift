// 편집 화면: WKWebView에 로컬 서버의 rhwp Studio를 띄우고 열기·저장·단축키·진단을 연결한다.
// 문서 저장은 "복사본 저장"이다. 저장은 Studio의 저장 명령(암호·손실 확인)을 거치고,
// 결과 파일은 웹의 다운로드로 나와 저장 선택기로 넘어간다. 선택기에서 실제로 저장했을 때만 파일 바이트(크기·SHA-256)를 Studio에 알려
// 그 바이트를 만든 순간의 문서·수정 세대와 맞으면 미저장 표시·복구본을 지운다.
import UIKit
import WebKit
import os

final class EditorViewController: UIViewController {
    let server = LoopbackServer.shared
    let log = Logger(subsystem: "local.nightagain.hwpeditor", category: "editor")
    var webView: WKWebView!

    /// 웹으로 넘길 문서. 바이트는 넘길 때 쓰는 base64로만 보관한다(백그라운드에서 한 번 변환).
    struct Doc { let name: String; let b64: String }

    var pageReady = false
    var pending: Doc? // 페이지 준비 전에 고른 문서(가장 최근 하나)
    var lastLoaded: Doc? // 실제로 열린 마지막 문서. 웹 프로세스가 죽으면 다시 열기 위해 보관
    var saveCount = 0, adoptedSave = 0 // 저장 순번: 늦게 끝난 옛 저장이 새 복구 기준을 되돌리지 않게
    var currentName = "새 문서" // Studio가 실제로 띄운 문서 이름(웹의 제목 메시지로 갱신)
    var loadedOrigin = ""
    var openRequest = 0 // 가장 최근 열기 요청 번호. 늦게 끝난 이전 파일 읽기는 버린다
    var delivering = 0 // 웹이 아직 여는 중인 문서 수(그동안 내보내기를 막는다)
    var requestingSave = false
    var diagnosing = false
    var pageReadyAt = Date.distantPast // 지금 화면이 준비된 시각(이 뒤에 생긴 자동 저장본은 이 화면의 편집)
    /// 웹 화면을 다시 불러온 이유와 그 전 화면의 문서. 새 화면이 준비되면 복구본·원본 중 무엇을 보일지 정한다.
    var restart: (doc: Doc?, since: Date, terminated: Bool, oldOrigin: String?)?
    /// 서버가 멈춘 사이라 다시 불러오기를 미뤘다. 서버가 다시 뜨면 startServer가 부른다.
    var reloadDeferred = false

    // 진단 기록
    var webContentTerminations = 0
    var shortcutHits: [String: Int] = [:] // "keyCommand:save", "webHook:save" 등
    var lastShortcut: (action: String, at: Date)?
    var webErrors: [String] = [] // 최근 20건, 건마다 500자까지(추가할 때 자른다)
    var downloads: [ObjectIdentifier: URL] = [:]
    var pdfMaker: PrintPDFMaker? // 인쇄·PDF를 만드는 중이면 다음 요청은 버린다
    typealias SavedFile = SaveRules.Fingerprint // 저장된 파일의 바이트 식별(크기·SHA-256)

    /// 떠 있는 저장 선택기. saved가 있으면(문서 저장) 실제로 저장했을 때 Studio에 저장 완료를 알린다. url은 임시 파일.
    var exportPicker: (picker: UIDocumentPickerViewController, url: URL, saved: SavedFile?)?

    // MARK: - 화면

    /// 위쪽 막대(제목·열기·샘플·내보내기·진단)는 편집 공간을 차지해 숨긴다. 열기·저장은 Studio 파일 메뉴,
    /// 진단은 ⌘⌥⇧D. UI 시험 실행은 막대의 단추·제목으로 확인하므로 남긴다.
    static var showsNavigationBar: Bool {
        #if DEBUG
        if firstOpenDelay > 0 { return true }
        #endif
        return diagText
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        navigationController?.setNavigationBarHidden(!Self.showsNavigationBar, animated: false)
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        title = "한글 문서 편집기"

        webView = makeWebView()
        webView.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(webView)
        NotificationCenter.default.addObserver(self, selector: #selector(keyboardWillShow(_:)), name: UIResponder.keyboardWillShowNotification, object: nil)
        NSLayoutConstraint.activate([
            webView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            webView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            // 화면 키보드가 올라오면 편집 영역을 키보드 위까지 줄인다.
            webView.bottomAnchor.constraint(equalTo: view.keyboardLayoutGuide.topAnchor),
        ])

        navigationItem.leftBarButtonItems = [
            UIBarButtonItem(title: "열기", image: UIImage(systemName: "folder"), primaryAction: UIAction { [weak self] _ in self?.openDocument() }),
            UIBarButtonItem(title: "샘플", image: UIImage(systemName: "doc.text"), primaryAction: nil, menu: samplesMenu()),
        ]
        navigationItem.rightBarButtonItems = [
            UIBarButtonItem(title: "진단", image: UIImage(systemName: "stethoscope"), primaryAction: UIAction { [weak self] _ in self?.runDiagnostics() }),
            UIBarButtonItem(title: "내보내기", image: UIImage(systemName: "square.and.arrow.up"), primaryAction: nil, menu: UIMenu(children: [
                UIAction(title: "HWPX로 내보내기") { [weak self] _ in self?.requestSave(command: "file:save-as-hwpx") },
                UIAction(title: "HWP로 내보내기") { [weak self] _ in self?.requestSave(command: "file:save-as-hwp") },
                UIAction(title: "PDF로 내보내기·인쇄") { [weak self] _ in self?.requestPrint() },
            ])),
        ]
        // UI 시험 전용: 실기기 ⌘Z(EditorWindow → hwpUndo)를 시뮬레이터에서 그대로 부른다(typeKey는 창을 거치지 않음).
        if Self.diagText {
            navigationItem.rightBarButtonItems?.append(
                UIBarButtonItem(title: "되돌리기 시험", image: UIImage(systemName: "arrow.uturn.backward"), primaryAction: UIAction { [weak self] _ in self?.hwpUndo(redo: false) }))
            navigationItem.rightBarButtonItems?.append(
                UIBarButtonItem(title: "다시 실행 시험", image: UIImage(systemName: "arrow.uturn.forward"), primaryAction: UIAction { [weak self] _ in self?.hwpUndo(redo: true) }))
        }
        startServer()
    }

    /// 진단 시험 실행(Xcode·UI 시험의 실행 인자). 평소 실행에서는 입력 원문을 기록하지 않고 웹 검사기도 켜지 않는다.
    static let diagText = ProcessInfo.processInfo.arguments.contains("-HWPDiagText")
    static let inspectable = diagText || ProcessInfo.processInfo.arguments.contains("-HWPInspectable")

    func makeWebView() -> WKWebView {
        let ucc = WKUserContentController()
        // studio-hooks.js보다 먼저 넣어야 입력 이벤트 기록이 켜진다(문서 스크립트보다 먼저 실행되므로 페이지가 바꿀 수 없다).
        if Self.diagText {
            ucc.addUserScript(WKUserScript(source: "window.__hwpDiagText = true;", injectionTime: .atDocumentStart, forMainFrameOnly: false))
        }
        ucc.addUserScript(WKUserScript(source: Self.bundleText("host-adapter.js"), injectionTime: .atDocumentStart, forMainFrameOnly: true))
        ucc.addUserScript(WKUserScript(source: Self.bundleText("studio-hooks.js"), injectionTime: .atDocumentStart, forMainFrameOnly: false))
        ucc.add(WeakMessageHandler(self), name: "hwp")

        let config = WKWebViewConfiguration()
        config.userContentController = ucc
        config.websiteDataStore = .default() // IndexedDB(자동 저장 복구본) 유지

        let wv = WKWebView(frame: .zero, configuration: config)
        // Mac Safari 웹 검사기: 진단 실행(-HWPInspectable·-HWPDiagText)에서만 켠다(사이드로딩 앱은 Xcode 디버거를 붙이기 어렵다).
        wv.isInspectable = Self.inspectable
        wv.navigationDelegate = self
        wv.uiDelegate = self
        wv.allowsLinkPreview = false
        // Studio는 화면 전체를 쓰는 앱이다. 바깥 페이지의 스크롤·확대를 끄고 Studio 내부 스크롤만 쓴다.
        wv.scrollView.isScrollEnabled = false
        wv.scrollView.bounces = false
        wv.scrollView.contentInsetAdjustmentBehavior = .never
        hideInputAssistant(wv)
        return wv
    }

    /// 하드웨어 키보드를 쓸 때 화면 아래에 뜨는 입력 보조 줄(한/영·B·I·U·위아래)을 없앤다.
    /// WebKit은 입력란에 포커스가 갈 때 그 줄을 다시 채우므로(2026-11-05 실기기: 처음 한 번 비운 것으로는 남음) 키보드가 뜰 때마다 비운다.
    func hideInputAssistant(_ wv: WKWebView) {
        let items = [wv.inputAssistantItem] + wv.scrollView.subviews
            .filter { String(describing: type(of: $0)).hasPrefix("WKContent") }.map(\.inputAssistantItem)
        for item in items {
            item.leadingBarButtonGroups = []
            item.trailingBarButtonGroups = []
        }
    }

    @objc private func keyboardWillShow(_ note: Notification) {
        hideInputAssistant(webView)
    }

    static func bundleText(_ name: String) -> String {
        guard let url = Bundle.main.url(forResource: name, withExtension: nil),
              let text = try? String(contentsOf: url, encoding: .utf8) else {
            fatalError("번들에 \(name)이 없습니다")
        }
        return text
    }

    // MARK: - 서버·페이지

    func startServer() {
        server.start { [weak self] result in
            guard let self else { return }
            switch result {
            case .success:
                // 포트가 바뀌었으면(=origin 변경) 다시 불러오고, 열려 있던 문서를 다시 넘긴다.
                if self.reloadDeferred || self.loadedOrigin != self.server.origin { self.reloadPage(terminated: false) }
            case .failure(let error):
                // 시작하는 중에 백그라운드로 가서 멈춘 것은 오류가 아니다. 앞으로 돌아오면 sceneWillEnterForeground가 다시 시작한다.
                if (error as? LoopbackServer.ServerError) == .stopped { return }
                self.showAlert("로컬 서버를 시작할 수 없습니다", "\(error)")
            }
        }
    }

    func reloadPage(terminated: Bool) {
        // 처음 여는 것이 아니면(웹 프로세스 종료·포트 변경) 다시 불러온 화면은 빈 상태다. 원본을 바로 다시 넘기지 않고
        // 새 화면이 준비된 뒤 resumeAfterRestart가 정한다.
        if reloadDeferred, var r = restart {
            // 미뤘던 다시 불러오기: 처음 기록(웹 프로세스 종료 여부)은 두고, 서버가 다른 포트로 떴으면 옛 origin만 적는다
            // (자동 저장본은 origin별이라 옛 origin을 잃으면 복구본을 못 찾고 원본을 다시 연다).
            if loadedOrigin != server.origin { r.oldOrigin = loadedOrigin }
            restart = r
        } else if !loadedOrigin.isEmpty {
            restart = (lastLoaded, pageReadyAt, terminated, loadedOrigin == server.origin ? nil : loadedOrigin)
        }
        reloadDeferred = false
        pageReady = false
        loadedOrigin = server.origin
        // 남은 서비스 워커·캐시가 있으면 앱을 갱신해도 옛 Studio 코드를 계속 쓴다(2026-10-16 시뮬레이터: 디스크 캐시의 옛 index.html).
        // 로컬 서버라 캐시가 필요 없으므로 열 때마다 지운다(IndexedDB 자동 저장·설정은 그대로). 새 등록은 sync-studio가 막는다.
        let types: Set<String> = [WKWebsiteDataTypeServiceWorkerRegistrations, WKWebsiteDataTypeFetchCache,
                                  WKWebsiteDataTypeDiskCache, WKWebsiteDataTypeMemoryCache]
        webView.configuration.websiteDataStore.removeData(ofTypes: types, modifiedSince: .distantPast) { [weak self] in
            guard let self else { return }
            // 백그라운드에서 웹 프로세스가 죽으면 서버가 멈춘 사이에 여기 온다. 지금 불러오면 연결이 거부되고, 서버가 같은 포트로
            // 돌아와도 startServer는 origin이 같다고 다시 부르지 않아 빈 화면에 갇힌다. 미뤘다고 적어 두면 startServer가 다시 부른다.
            guard self.server.isRunning else { self.reloadDeferred = true; return }
            self.webView.load(URLRequest(url: URL(string: "\(self.server.origin)/index.html")!))
        }
    }

    /// 웹 화면을 다시 불러온 뒤: 이전 화면에서 생긴 Studio 자동 저장본이 있으면 원본을 다시 넘기지 않는다. Studio가 빈 화면에서
    /// 시작할 때 복구 창(기존 기능)을 띄우므로 사용자가 마지막 편집본을 고른다. 복구본이 없을 때만 마지막으로 연 원본을 다시 연다.
    /// 포트가 바뀌면 origin이 달라 이전 주소의 복구본(IndexedDB)은 보이지 않으므로 그 한계를 알린다.
    func resumeAfterRestart(_ r: (doc: Doc?, since: Date, terminated: Bool, oldOrigin: String?)) {
        Task { @MainActor in
            let found = try? await webView.callAsyncJavaScript(
                "return await window.hwpHost.__draftsSince(since)",
                arguments: ["since": r.since.timeIntervalSince1970 * 1000], contentWorld: .page) as? [String: Any]
            let count = (found?["count"] as? NSNumber)?.intValue ?? 0
            var lines: [String] = []
            if r.terminated { lines.append("웹 화면 프로세스가 종료되어 다시 불러왔습니다(메모리 부족 가능).") }
            if let old = r.oldOrigin {
                lines.append("로컬 주소가 \(old)에서 \(server.origin)로 바뀌어 이전 주소의 자동 저장본은 이 화면에서 보이지 않습니다. 앱을 다시 시작해 이전 주소로 열리면 다시 보입니다.")
            }
            if count > 0 {
                let latest = Date(timeIntervalSince1970: ((found?["latest"] as? NSNumber)?.doubleValue ?? 0) / 1000)
                let time = DateFormatter.localizedString(from: latest, dateStyle: .none, timeStyle: .medium)
                lines.append("마지막 자동 저장본(\(time))이 있습니다. 화면의 '문서 복구'에서 복구하세요. 그 뒤 약 10초 안의 변경은 들어 있지 않을 수 있습니다.")
            } else if let doc = r.doc, pending == nil {
                pending = doc
                lines.append("자동 저장본이 없어 마지막으로 연 '\(doc.name)' 원본을 다시 열었습니다. 저장하지 않은 최근 변경(자동 저장 전 약 10초)은 사라졌을 수 있습니다.")
            }
            deliverPending()
            if r.terminated || r.oldOrigin != nil { showAlert("웹 화면을 다시 불러옴", lines.joined(separator: "\n\n")) }
        }
    }

    // MARK: - 단축키

    override var keyCommands: [UIKeyCommand]? {
        let commands = [
            UIKeyCommand(title: "열기", action: #selector(keyOpen), input: "o", modifierFlags: .alternate),
            UIKeyCommand(title: "저장", action: #selector(keySave), input: "s", modifierFlags: .command),
            UIKeyCommand(title: "다른 이름으로 저장", action: #selector(keySaveAs), input: "v", modifierFlags: .alternate),
            UIKeyCommand(title: "인쇄", action: #selector(keyPrint), input: "p", modifierFlags: .command),
            UIKeyCommand(title: "문서 닫기", action: #selector(keyClose), input: "w", modifierFlags: .command),
            UIKeyCommand(title: "진단 실행", action: #selector(runDiagnostics), input: "d", modifierFlags: [.command, .alternate, .shift]),
        ]
        let prefixes = ["n", "m", "q", "k", "g"].map {
            UIKeyCommand(title: "한컴 겹글쇠 \($0.uppercased())", action: #selector(keyHancomPrefix(_:)), input: $0, modifierFlags: .command)
        }
        let all = commands + prefixes
        all.forEach { $0.wantsPriorityOverSystemBehavior = true }
        return all
    }

    @objc private func keyHancomPrefix(_ command: UIKeyCommand) {
        guard let key = command.input else { return }
        let script = "const d = window.__hwpStudio?.element.contentDocument; d?.activeElement?.dispatchEvent(new KeyboardEvent('keydown', {key:'\(key)', code:'Key\(key.uppercased())', metaKey:true, bubbles:true, cancelable:true}));"
        runInPage(script)
    }

    /// 하드웨어 ⌘A(AppDelegate.swift EditorWindow). 대화상자 입력란이면 그 칸만 고르고, 아니면 Studio 입력 요소에 ⌘A keydown을 보내
    /// 한컴과 같은 모두 선택(셀·머리말 안이면 그 범위)과 iOS 입력 세션 마무리를 Studio 키 처리에 맡긴다.
    @objc func hwpSelectAll(_ sender: Any?) {
        shortcutHits["window:select-all", default: 0] += 1
        let script = "const d = window.__hwpStudio?.element.contentDocument; const el = d?.activeElement;"
            + " if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')) el.select();"
            + " else el?.dispatchEvent(new KeyboardEvent('keydown', {key:'a', code:'KeyA', metaKey:true, bubbles:true, cancelable:true}));"
        runInPage(script)
    }

    /// 하드웨어 ⌘Z·⇧⌘Z(EditorWindow). 대화상자 입력란은 그 칸의 실행 취소, 아니면 Studio 입력 요소에 keydown을 보내
    /// iOS 입력 묶음을 끝낸 뒤 Studio 실행 취소·다시 실행이 돌게 한다(⌘A와 같은 경로).
    func hwpUndo(redo: Bool) {
        shortcutHits[redo ? "window:redo" : "window:undo", default: 0] += 1
        let script = "const d = window.__hwpStudio?.element.contentDocument; const el = d?.activeElement;"
            + " if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')) d.execCommand('\(redo ? "redo" : "undo")');"
            + " else el?.dispatchEvent(new KeyboardEvent('keydown', {key:'\(redo ? "Z" : "z")', code:'KeyZ', metaKey:true,"
            + " shiftKey:\(redo), bubbles:true, cancelable:true}));"
        runInPage(script)
    }

    /// 키 전달 스크립트는 함수 범위에서 돌린다. evaluateJavaScript는 최상위 `const`가 페이지 전역에 남아 같은 페이지의 두 번째
    /// 실행부터 중복 선언 오류로 멈췄다(iPadOS 27.2 실기기: ⌘Z 첫 번째만 동작, 진단 `window:undo` 4회·Script error 3건).
    func runInPage(_ script: String) {
        webView.callAsyncJavaScript(script, arguments: [:], in: nil, in: .page, completionHandler: nil)
    }

    @objc private func keyOpen() { shortcut("open", source: "keyCommand") }
    @objc private func keySave() { shortcut("save", source: "keyCommand") }
    @objc private func keySaveAs() { shortcut("save-as", source: "keyCommand") }
    @objc private func keyPrint() { shortcut("print", source: "keyCommand") }
    /// Studio 문서 닫기(미저장 확인 뒤 빈 문서). 닫기가 끝나면 웹이 `document-closed`를 보내 재시작 복구 기준(lastLoaded)을 지운다.
    @objc private func keyClose() {
        webView.callAsyncJavaScript("return window.hwpHost.__command(id)", arguments: ["id": "file:close"],
                                   in: nil, in: .page, completionHandler: nil)
    }

    /// 네이티브 UIKeyCommand와 Studio 쪽 keydown 가로채기 둘 다 같은 키를 받을 수 있어 0.5초 안의 중복은 버린다.
    func shortcut(_ action: String, source: String) {
        shortcutHits["\(source):\(action)", default: 0] += 1
        if let last = lastShortcut, last.action == action, Date().timeIntervalSince(last.at) < 0.5 { return }
        lastShortcut = (action, Date())
        switch action {
        case "open": openDocument()
        case "save": requestSave(command: "file:save")
        case "save-as": requestSave(command: "file:save-as")
        case "print": requestPrint()
        default: break
        }
    }

    // MARK: - 알림

    func showAlert(_ title: String, _ message: String) {
        let alert = UIAlertController(title: title, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "확인", style: .default))
        (presentedViewController ?? self).present(alert, animated: true)
    }
}
