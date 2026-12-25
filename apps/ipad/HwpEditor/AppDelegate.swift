import UIKit

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    func application(_ application: UIApplication,
                     didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        // 실기기 시험이 동기화 대기(수 분) 중에 자동 잠금되지 않게 한다.
        if EditorViewController.diagText { application.isIdleTimerDisabled = true }
        // UI 시험(-HWPNoAnimations): XCUITest가 키마다 앱 애니메이션이 끝나기를 120초씩 기다리며 멈췄다(실기기 28~37차, 그때 돌던 것은 캐럿 깜박임·빛 효과뿐).
        if ProcessInfo.processInfo.arguments.contains("-HWPNoAnimations") { UIView.setAnimationsEnabled(false) }
        return true
    }

    func application(_ application: UIApplication, configurationForConnecting connectingSceneSession: UISceneSession,
                     options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let config = UISceneConfiguration(name: "Default", sessionRole: connectingSceneSession.role)
        config.delegateClass = SceneDelegate.self
        return config
    }
}

/// 하드웨어 ⌘A는 iOS 키보드 처리가 입력 중인 WKWebView 내용 보기에 selectAll:로 바로 보내 웹 페이지 전체를 고른다
/// (시뮬레이터에서 Studio keydown·앱 메뉴 어디에도 오지 않았다). 창에서 먼저 가로채 Studio 모두 선택으로 보낸다.
/// 키 위치(keyCode)로 판정해 한글 자판에서도 같다. 알림·파일 선택 화면이 떠 있을 때는 그 입력란의 ⌘A를 그대로 둔다.
/// 시뮬레이터 XCUITest의 typeKey는 이 창 이벤트를 거치지 않아 시험할 수 없다(실기기 Magic Keyboard로 확인).
/// ⌘S·⌘Z·⇧⌘Z도 같다. iPadOS 27.2 실기기에서 ⌘S가 keyCommands·Studio keydown 어디에도 오지 않았고(진단 shortcutHits 0),
/// ⌘Z 뒤 두 문단이 합쳐졌다(iOS 입력 div의 기본 실행 취소가 입력 묶음 전체를 다시 쓰는 것으로 추정). 둘 다 창에서 가로챈다.
final class EditorWindow: UIWindow {
    var editor: EditorViewController?

    override func sendEvent(_ event: UIEvent) {
        if let presses = event as? UIPressesEvent, let editor, editor.presentedViewController == nil,
           editor.navigationController?.presentedViewController == nil,
           let key = presses.allPresses.lazy.compactMap(\.key).first(where: { key in
               let flags = key.modifierFlags.intersection([.command, .control, .alternate, .shift])
               return flags == .command && [.keyboardA, .keyboardS, .keyboardZ].contains(key.keyCode)
                   || flags == [.command, .shift] && key.keyCode == .keyboardZ
           }) {
            if presses.allPresses.contains(where: { $0.phase == .began }) {
                switch key.keyCode {
                case .keyboardA: editor.hwpSelectAll(nil)
                case .keyboardS: editor.shortcut("save", source: "window")
                default: editor.hwpUndo(redo: key.modifierFlags.contains(.shift))
                }
            }
            return
        }
        super.sendEvent(event)
    }
}

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    private var editor: EditorViewController? {
        (window?.rootViewController as? UINavigationController)?.viewControllers.first as? EditorViewController
    }

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }
        let editor = EditorViewController()
        let window = EditorWindow(windowScene: windowScene)
        window.editor = editor
        window.rootViewController = UINavigationController(rootViewController: editor)
        window.makeKeyAndVisible()
        self.window = window
        // 파일 앱에서 "열기"로 앱이 시작된 경우
        if let context = connectionOptions.urlContexts.first { editor.open(url: context.url, inPlace: context.options.openInPlace) }
    }

    // 실행 중에 파일 앱·공유 시트에서 문서가 넘어온 경우
    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        if let context = URLContexts.first { editor?.open(url: context.url, inPlace: context.options.openInPlace) }
    }

    // 앱을 벗어나면(홈·앱 전환·앱 끄기) iOS가 웹 화면을 멈추거나 끝낸다. 예약된 자동 저장을 기다리지 않고 지금 끝낸다.
    func sceneWillResignActive(_ scene: UIScene) {
        editor?.flushDraft()
    }

    // 백그라운드에서는 로컬 서버를 멈추고, 돌아오면 같은 포트로 다시 연다.
    func sceneDidEnterBackground(_ scene: UIScene) {
        LoopbackServer.shared.stop()
        // 처음 여는 중이었으면 받던 파일(WASM 30MB)이 끊겨 빈 화면에 남는다. 돌아와 서버가 뜨면 다시 불러온다(실기기 31차).
        if editor?.pageReady == false { editor?.reloadDeferred = true }
    }

    func sceneWillEnterForeground(_ scene: UIScene) {
        editor?.startServer()
    }
}
