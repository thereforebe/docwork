import XCTest
import CryptoKit

final class EditorUITests: XCTestCase {
    override func tearDownWithError() throws {
        if let run = testRun, run.failureCount > 0 {
            let image = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
            image.name = name
            image.lifetime = .keepAlways
            add(image)
        }
        XCUIDevice.shared.orientation = .portrait
    }

    private func launchBlank() -> XCUIApplication {
        continueAfterFailure = false
        let app = XCUIApplication(bundleIdentifier: "local.nightagain.hwpeditor2")
        app.launchArguments = ["-HWPDiagText"]
        app.launch()
        dismissRecovery(app)
        XCTAssertTrue(app.buttons["진단"].waitForExistence(timeout: 90))
        XCTAssertEqual(paragraphs(diagnosticsSummary(app)), [""])
        app.webViews.firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.3)).tap()
        return app
    }

    private func state(_ summary: String) -> [String: Any] {
        guard let line = summary.split(separator: "\n").first(where: { $0.hasPrefix("시험 상태: ") }),
              let value = try? JSONSerialization.jsonObject(with: Data(line.dropFirst("시험 상태: ".count).utf8)) as? [String: Any] else {
            XCTFail("시험 상태 누락: \(summary)")
            return [:]
        }
        return value
    }

    private func selectKeyboard(_ app: XCUIApplication, korean: Bool) -> XCUIElement {
        let keyboard = app.keyboards.firstMatch
        XCTAssertTrue(keyboard.waitForExistence(timeout: 15), "화면 자판이 없음: Simulator 하드웨어 키보드 연결·모드 확인 필요")
        // 올라오는 중인 자판은 접근성 트리에만 있고 화면 아래(밖)에 있어 키를 누를 수 없다. 키가 눌릴 수 있을 때까지 기다린다.
        // 전체 실행 중에는 올라오던 자판이 다시 내려가기도 한다(단독 실행은 통과). 그러면 편집 영역을 한 번 더 누른다.
        func presented() -> XCTWaiter.Result {
            let hittable = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in keyboard.keys.firstMatch.isHittable }, object: nil)
            return XCTWaiter.wait(for: [hittable], timeout: 15)
        }
        if presented() != .completed {
            app.webViews.firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.3)).tap()
            XCTAssertEqual(presented(), .completed, "화면 자판 키를 누를 수 없음: Simulator 하드웨어 키보드 연결·모드 확인 필요")
        }
        func selected() -> Bool {
            korean ? keyboard.keys["ㅎ"].exists : keyboard.keys["a"].exists || keyboard.keys["A"].exists
        }
        if !selected() {
            let roman = keyboard.keys.matching(NSPredicate(format: "label CONTAINS %@", "로만체")).firstMatch
            if roman.exists { roman.tap() } else { keyboard.buttons["Next keyboard"].tap() }
        }
        XCTAssertTrue(selected(), "필요한 자판: \(korean ? "두벌식" : "영문")")
        return keyboard
    }

    private func caretPoint(_ app: XCUIApplication, _ summary: String) -> XCUICoordinate {
        // 알림이 키보드를 닫으면 조판 위치가 바뀌므로, 캡처한 CSS 좌표 대신 현재 접근성 위치를 읽는다.
        let caret = app.webViews.images["시험 캐럿"]
        XCTAssertTrue(caret.waitForExistence(timeout: 10), summary)
        let point = caret.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).screenPoint
        return app.coordinate(withNormalizedOffset: .zero).withOffset(
            CGVector(dx: point.x - app.frame.minX + 3, dy: point.y - app.frame.minY))
    }

    // TEST-IPAD-TABLE: 실제 메뉴로 표를 만들고 첫 셀의 두 번째 문단만 선택 교체한다.
    func testTableCellEditingPreservesNeighbor() throws {
        let app = launchBlank()
        app.webViews.buttons["표 ▾"].tap()
        let create = app.webViews.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "표 만들기...")).firstMatch
        XCTAssertTrue(create.waitForExistence(timeout: 10), app.debugDescription)
        create.tap()
        let make = app.webViews.buttons["만들기"]
        XCTAssertTrue(make.waitForExistence(timeout: 10))
        make.tap()
        app.typeText("가나\n다")
        let first = diagnosticsSummary(app)
        XCTAssertEqual(state(first)["inTable"] as? Bool, true)
        let firstCell = caretPoint(app, first)
        firstCell.tap()
        app.typeKey(XCUIKeyboardKey.tab.rawValue, modifierFlags: [])
        app.typeText("neighbor")
        let before = diagnosticsSummary(app)
        XCTAssertEqual(try XCTUnwrap(paragraphs(before)).filter { !$0.isEmpty }, ["가나", "다", "neighbor"])
        let firstLine = firstCell.withOffset(CGVector(dx: -8, dy: 0))
        firstLine.doubleTap()
        XCTAssertEqual((state(diagnosticsSummary(app))["selection"] as? [String: Any])?["collapsed"] as? Bool, false)
        firstLine.doubleTap()
        app.typeText("라")
        XCTAssertEqual(try XCTUnwrap(paragraphs(diagnosticsSummary(app))).filter { !$0.isEmpty }, ["가나", "라", "neighbor"])
    }

    // TEST-IPAD-LIFECYCLE: 실제 앱·서버를 백그라운드/복귀하며 미저장 본문을 비교한다.
    func testBackgroundReturnKeepsUnsavedDocument() throws {
        let app = launchBlank()
        app.typeText("background\nkeep me")
        let before = diagnosticsSummary(app)
        XCTAssertEqual(paragraphs(before), ["background", "keep me"])
        XCTAssertEqual(state(before)["dirty"] as? Bool, true)
        let settings = XCUIApplication(bundleIdentifier: "com.apple.Preferences")
        settings.launch()
        XCTAssertTrue(settings.wait(for: .runningForeground, timeout: 15))
        let background = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            app.state == .runningBackground || app.state == .runningBackgroundSuspended
        }, object: app)
        XCTAssertEqual(XCTWaiter.wait(for: [background], timeout: 15), .completed, "앱 상태: \(app.state.rawValue)")
        app.activate()
        XCTAssertTrue(app.wait(for: .runningForeground, timeout: 15))
        let after = diagnosticsSummary(app)
        XCTAssertEqual(paragraphs(after), paragraphs(before))
        XCTAssertEqual(state(after)["dirty"] as? Bool, true)
        XCTAssertTrue(after.contains("웹 프로세스 종료: 0회"), after)
    }

    // TEST-IPAD-ROTATION: 회전 뒤 본문을 유지하고 새 입력을 현재 문단에 잇는다.
    func testRotationKeepsEditingAndMenus() throws {
        let app = launchBlank()
        app.typeText("rotate")
        XCTAssertEqual(paragraphs(diagnosticsSummary(app)), ["rotate"])
        XCUIDevice.shared.orientation = .landscapeLeft
        XCTAssertTrue(app.buttons["샘플"].waitForExistence(timeout: 10))
        let landscape = diagnosticsSummary(app)
        XCTAssertEqual(paragraphs(landscape), ["rotate"])
        app.webViews.firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.3)).tap()
        app.typeKey(XCUIKeyboardKey.end.rawValue, modifierFlags: [])
        app.typeText(" landscape")
        XCTAssertEqual(paragraphs(diagnosticsSummary(app)), ["rotate landscape"])
        XCUIDevice.shared.orientation = .portrait
        let portrait = diagnosticsSummary(app)
        XCTAssertEqual(paragraphs(portrait), ["rotate landscape"])
        app.webViews.firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.3)).tap()
        app.typeKey(XCUIKeyboardKey.end.rawValue, modifierFlags: [])
        app.typeText(" portrait")
        XCTAssertEqual(paragraphs(diagnosticsSummary(app)), ["rotate landscape portrait"])
        app.buttons["샘플"].tap()
        XCTAssertTrue(app.buttons["biz_plan.hwp"].waitForExistence(timeout: 10))
        app.buttons["샘플"].tap()
    }

    // TEST-IPAD-SAVE: UIDocumentPicker를 실제로 취소하면 미저장 본문을 보존한다.
    func testExportCancelKeepsUnsavedDocument() throws {
        let app = launchBlank()
        app.typeText("cancel export")
        XCTAssertEqual(paragraphs(diagnosticsSummary(app)), ["cancel export"])
        app.buttons["내보내기"].tap()
        app.buttons["HWPX로 내보내기"].tap()
        // Studio의 저장 옵션·대체 이름 창을 통과한 뒤 네이티브 선택기만 취소한다.
        for _ in 0..<2 {
            let confirm = app.webViews.buttons["확인"]
            if confirm.waitForExistence(timeout: 5) { confirm.tap() }
        }
        let cancel = app.navigationBars.buttons.matching(NSPredicate(format: "label IN %@", ["취소", "Cancel"])).firstMatch
        XCTAssertTrue(cancel.waitForExistence(timeout: 30), app.debugDescription)
        cancel.tap()
        XCTAssertTrue(app.buttons["진단"].waitForExistence(timeout: 10))
        let after = diagnosticsSummary(app)
        XCTAssertEqual(paragraphs(after), ["cancel export"])
        XCTAssertEqual(state(after)["dirty"] as? Bool, true)
        caretPoint(app, after).tap()
        app.typeText(" continued")
        XCTAssertEqual(paragraphs(diagnosticsSummary(app)), ["cancel export continued"])
    }

    func testSamplesAndDiagnostics() throws {
        continueAfterFailure = false
        let app = XCUIApplication(bundleIdentifier: "local.nightagain.hwpeditor2")
        app.launchArguments = ["-HWPDiagText"] // 위쪽 막대(샘플·진단 단추)는 이 실행에서만 보인다.
        app.launch()
        dismissRecovery(app)
        XCTAssertTrue(app.buttons["샘플"].waitForExistence(timeout: 90))
        for (name, pages) in [("biz_plan.hwp", 6), ("kps-ai.hwp", 77)] {
            app.buttons["샘플"].tap()
            let sample = app.buttons[name]
            XCTAssertTrue(sample.waitForExistence(timeout: 10), "Missing sample: \(name)")
            sample.tap()
            let title = app.navigationBars.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", name)).firstMatch
            XCTAssertTrue(title.waitForExistence(timeout: 120), "Document did not finish loading: \(name)")
            app.buttons["진단"].tap()
            let alert = app.alerts["진단 완료"]
            XCTAssertTrue(alert.waitForExistence(timeout: 120), "Diagnostics failed: \(name)")
            XCTAssertTrue(alert.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "\(pages)쪽")).firstMatch.exists, "Unexpected page count: \(name)")
            let image = XCTAttachment(screenshot: app.screenshot())
            image.name = "diagnostics-\(name)"
            image.lifetime = .keepAlways
            add(image)
            alert.buttons["확인"].tap()
        }
    }

    /// iOS 입력 경로: Return 뒤 입력이 새 문단에 들어가고, 지운 글자가 되살아나지 않으며, 공백이 일반 공백인지.
    /// 진단(-HWPDiagText)이 낸 문단을 시험 뒤 시뮬레이터 앱 컨테이너에서 확인한다(기대: ["abc", "dx", "가나 다"]).
    func testTypingAfterReturnAndDelete() throws {
        continueAfterFailure = false
        let app = XCUIApplication(bundleIdentifier: "local.nightagain.hwpeditor2")
        app.launchArguments = ["-HWPDiagText"]
        app.launch()
        dismissRecovery(app)
        XCTAssertTrue(app.buttons["진단"].waitForExistence(timeout: 90))
        sleep(5)
        app.webViews.firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.3)).tap()
        sleep(1)
        app.typeText("abc\ndef")
        app.typeText(XCUIKeyboardKey.delete.rawValue + XCUIKeyboardKey.delete.rawValue)
        app.typeText("x\n가나 다")
        sleep(2)
        let image = XCTAttachment(screenshot: app.screenshot())
        image.name = "typing"
        image.lifetime = .keepAlways
        add(image)
        XCTAssertEqual(paragraphs(diagnosticsSummary(app)), ["abc", "dx", "가나 다"])
    }

    /// WebKit의 실제 줄 선택·삭제와 다중 터치의 문서 배율 변화를 진단으로 대조한다.
    func testTouchZoomAndLineSelection() throws {
        continueAfterFailure = false
        let app = XCUIApplication(bundleIdentifier: "local.nightagain.hwpeditor2")
        app.launchArguments = ["-HWPDiagText"]
        app.launch()
        dismissRecovery(app)
        XCTAssertTrue(app.buttons["진단"].waitForExistence(timeout: 90))
        sleep(5)
        let web = app.webViews.firstMatch
        let point = web.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.3))
        point.tap()
        let typed = String(repeating: "line selection ", count: 8)
        // 한 번에 120자를 치면 시뮬레이터 주입이 글자를 빠뜨린다(110·112자 기록). 낱말 묶음마다 나눠 친다.
        for _ in 0..<8 {
            app.typeText("line selection ")
            usleep(300_000)
        }
        sleep(1)
        let before = diagnosticsSummary(app)
        XCTAssertEqual(paragraphs(before), [typed], "입력 직후 본문")
        let initialZoom = try XCTUnwrap(state(before)["zoom"] as? Double)
        // 확대하면 캐럿이 화면 밖으로 나갈 수 있으므로 보이는 줄의 선택 검사를 먼저 한다.
        let selectionPoint = caretPoint(app, before).withOffset(CGVector(dx: -8, dy: 0))
        selectionPoint.doubleTap()
        sleep(1)
        let selected = diagnosticsSummary(app)
        XCTAssertEqual(paragraphs(selected), [typed], "두 번 누르기 뒤 본문")
        let selection = try XCTUnwrap(state(selected)["selection"] as? [String: Any])
        XCTAssertEqual(selection["collapsed"] as? Bool, false)
        selectionPoint.doubleTap()
        app.typeText(XCUIKeyboardKey.delete.rawValue)
        let remaining = try XCTUnwrap(paragraphs(diagnosticsSummary(app))).joined()
        XCTAssertGreaterThan(remaining.count, 0)
        XCTAssertLessThan(remaining.count, typed.count)
        XCTAssertTrue(typed.hasPrefix(remaining) || typed.hasSuffix(remaining))
        let removed = typed.hasPrefix(remaining) ? String(typed.dropFirst(remaining.count)) : String(typed.dropLast(remaining.count))
        let hash = SHA256.hash(data: Data(removed.utf8)).map { String(format: "%02x", $0) }.joined()
        XCTAssertEqual(selection["selectedTextSha256"] as? String, hash)
        let paper = web.otherElements.matching(NSPredicate(format: "label BEGINSWITH %@", "문서 페이지")).firstMatch
        XCTAssertTrue(paper.waitForExistence(timeout: 10))
        paper.pinch(withScale: 1.5, velocity: 1)
        sleep(2)
        let enlarged = diagnosticsSummary(app)
        XCTAssertEqual(paragraphs(enlarged), [remaining], "확대 뒤 본문")
        let enlargedZoom = try XCTUnwrap(state(enlarged)["zoom"] as? Double)
        XCTAssertGreaterThan(enlargedZoom, initialZoom)
        paper.pinch(withScale: 0.67, velocity: -1)
        sleep(2)
        let reduced = diagnosticsSummary(app)
        XCTAssertEqual(paragraphs(reduced), [remaining], "축소 뒤 본문")
        XCTAssertLessThan(try XCTUnwrap(state(reduced)["zoom"] as? Double), enlargedZoom)
    }

    /// 화면 한글 키보드(두벌식)로 자모를 하나씩 눌러 iOS의 조합 방식(앞 글자를 지우고 다시 넣기)을 그대로 거친다.
    /// 기대: ["안녕 하세요", "ㄱ나"](안녕·공백·하세요·Return·가·지움(자모 단위: 가→ㄱ)·나), 그다음 문단 끝 Return·지움으로 문단 합치기.
    func testKoreanSoftwareKeyboard() throws {
        continueAfterFailure = false
        let app = XCUIApplication(bundleIdentifier: "local.nightagain.hwpeditor2")
        app.launchArguments = ["-HWPDiagText"]
        app.launch()
        dismissRecovery(app)
        XCTAssertTrue(app.buttons["진단"].waitForExistence(timeout: 90))
        sleep(5)
        app.webViews.firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.3)).tap()
        let keyboard = selectKeyboard(app, korean: true)
        func press(_ labels: [String]) {
            for label in labels {
                let key = keyboard.keys[label].exists ? keyboard.keys[label] : keyboard.buttons[label]
                XCTAssertTrue(key.exists, "키 없음: \(label)")
                key.tap()
                usleep(150_000)
            }
        }
        let space = " "
        let enter = ["Return 키", "Return", "return", "리턴"].first { keyboard.buttons[$0].exists || keyboard.keys[$0].exists } ?? "Return"
        let delete = "삭제"
        press(["ㅇ", "ㅏ", "ㄴ", "ㄴ", "ㅕ", "ㅇ", space, "ㅎ", "ㅏ", "ㅅ", "ㅔ", "ㅇ", "ㅛ", enter, "ㄱ", "ㅏ", delete, "ㄴ", "ㅏ",
               enter, delete, "ㄷ", "ㅏ"])
        sleep(2)
        XCTAssertEqual(paragraphs(diagnosticsSummary(app)), ["안녕 하세요", "ㄱ나다"])
    }

    /// 화면 한글 자판으로 친 뒤 ⌘Z: 두 번째 문단의 입력 묶음만 지우고 문단 나누기는 남긴다(iPadOS 27.2 실기기: 되돌려지지 않음).
    /// 시뮬레이터 typeKey ⌘Z는 EditorWindow도 WebKit keydown도 거치지 않아(입력 기록에 없음) 진단 전용 단추로 hwpUndo를 부른다.
    func testUndoAfterKoreanSoftwareKeyboard() throws {
        continueAfterFailure = false
        let app = XCUIApplication(bundleIdentifier: "local.nightagain.hwpeditor2")
        app.launchArguments = ["-HWPDiagText"]
        app.launch()
        dismissRecovery(app)
        XCTAssertTrue(app.buttons["진단"].waitForExistence(timeout: 90))
        sleep(5)
        app.webViews.firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.3)).tap()
        let keyboard = selectKeyboard(app, korean: true)
        let enter = ["Return 키", "Return", "return", "리턴"].first { keyboard.buttons[$0].exists || keyboard.keys[$0].exists } ?? "Return"
        for label in ["ㄱ", "ㅏ", "ㄴ", "ㅏ", "ㄷ", "ㅏ", enter, "ㄹ", "ㅏ", "ㅁ", "ㅏ"] {
            (keyboard.keys[label].exists ? keyboard.keys[label] : keyboard.buttons[label]).tap()
            usleep(150_000)
        }
        sleep(1)
        app.buttons["되돌리기 시험"].tap()
        sleep(2)
        XCTAssertEqual(paragraphs(diagnosticsSummary(app)), ["가나다", ""])
        // 두 번째 되돌리기(문단 나누기)도 돌아야 한다. 고치기 전에는 같은 페이지의 두 번째 스크립트가 중복 선언으로 멈췄다.
        app.buttons["되돌리기 시험"].tap()
        sleep(2)
        XCTAssertEqual(paragraphs(diagnosticsSummary(app)), ["가나다"])
        app.buttons["다시 실행 시험"].tap()
        XCTAssertEqual(paragraphs(diagnosticsSummary(app)), ["가나다", ""])
        app.buttons["다시 실행 시험"].tap()
        XCTAssertEqual(paragraphs(diagnosticsSummary(app)), ["가나다", "라마"])
        app.buttons["되돌리기 시험"].tap()
        let undone = diagnosticsSummary(app)
        XCTAssertEqual(paragraphs(undone), ["가나다", ""])
        caretPoint(app, undone).tap()
        app.typeText("x")
        XCTAssertEqual(paragraphs(diagnosticsSummary(app)), ["가나다", "x"])
        app.buttons["다시 실행 시험"].tap()
        XCTAssertEqual(paragraphs(diagnosticsSummary(app)), ["가나다", "x"], "새 입력 뒤 이전 redo는 폐기")
    }

    /// 한글 2022 단축키를 iPad 하드웨어 키보드 경로(WKWebView keydown)로 보낸다. 진단(-HWPDiagText) 문단 기대:
    /// ["a", "c<오늘 'YYYY년 MM월 DD일'>", "b"] — ⌥⇧↑ 문단 이동 뒤 ⌘K,D 날짜 문자열이 옮긴 문단 끝에 들어간다.
    /// XCTest typeKey는 시뮬레이터에서 수정키를 빠뜨려(2026-12-08 반복 확인) 키는 Mac이 보낸다: `apps/ipad/scripts/test-ui-host-keys.sh`가
    /// Simulator에 하드웨어 키보드를 연결하고, 이 시험이 쓴 ready 파일을 보고 osascript로 키를 보낸 뒤 done 파일을 쓴다.
    func testHancomHardwareKeys() throws {
        guard let dir = ProcessInfo.processInfo.environment["HWP_HOST_KEYS_DIR"] else {
            throw XCTSkip("Mac 키 입력이 필요함: apps/ipad/scripts/test-ui-host-keys.sh로 실행")
        }
        let ready = URL(fileURLWithPath: dir).appendingPathComponent("ready")
        let done = URL(fileURLWithPath: dir).appendingPathComponent("done")
        continueAfterFailure = false
        let app = XCUIApplication(bundleIdentifier: "local.nightagain.hwpeditor2")
        app.launchArguments = ["-HWPDiagText"]
        app.launch()
        dismissRecovery(app)
        XCTAssertTrue(app.buttons["진단"].waitForExistence(timeout: 90))
        sleep(5)
        app.webViews.firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.3)).tap()
        sleep(1)
        app.typeText("a\nb\nc")
        sleep(1)
        try? FileManager.default.removeItem(at: done)
        try Data().write(to: ready)
        let sent = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in FileManager.default.fileExists(atPath: done.path) }, object: nil)
        XCTAssertEqual(XCTWaiter.wait(for: [sent], timeout: 60), .completed, "Mac 키 전송이 끝나지 않음")
        sleep(2)
        let today = DateFormatter()
        today.locale = Locale(identifier: "en_US_POSIX")
        today.dateFormat = "yyyy년 MM월 dd일"
        XCTAssertEqual(paragraphs(diagnosticsSummary(app)), ["a", "c" + today.string(from: Date()), "b"])
    }

    /// 블록을 잡고 글자를 치면 블록이 입력으로 바뀐다(한컴 2022 삽입 모드). 블록은 두 번 누르기(줄 선택)로 잡는다
    /// (시뮬레이터는 typeKey의 Shift를 빠뜨린다 — 진단 입력 기록).
    /// 기대 진단 문단: ["라"](고치기 전: 블록 앞에 끼워 넣어 라가나다라마 xyz).
    func testTypingReplacesSelection() throws {
        continueAfterFailure = false
        let app = XCUIApplication(bundleIdentifier: "local.nightagain.hwpeditor2")
        app.launchArguments = ["-HWPDiagText"]
        app.launch()
        dismissRecovery(app)
        XCTAssertTrue(app.buttons["진단"].waitForExistence(timeout: 90))
        sleep(5)
        app.webViews.firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.3)).tap()
        sleep(1)
        app.typeText("가나다라마 xyz")
        sleep(2)
        let before = diagnosticsSummary(app)
        XCTAssertEqual(paragraphs(before), ["가나다라마 xyz"])
        caretPoint(app, before).withOffset(CGVector(dx: -8, dy: 0)).doubleTap()
        sleep(1)
        app.typeText("라")
        sleep(2)
        XCTAssertEqual(paragraphs(diagnosticsSummary(app)), ["라"])
    }

    // TEST-IPAD-RECENT: 실제 외부 파일 열기·북마크 저장·앱 재시작 뒤 메뉴 재열기.
    func testRecentDocumentReopensAfterRestart() throws {
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        let source = root.appendingPathComponent("apps/ipad/web/studio/samples/biz_plan.hwp")
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent("recent-" + UUID().uuidString)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let file = directory.appendingPathComponent("recent-native.hwp")
        try FileManager.default.copyItem(at: source, to: file)
        let app = launchBlank()
        app.open(file)
        XCTAssertTrue(title(app, contains: file.lastPathComponent).waitForExistence(timeout: 120), app.debugDescription)
        let before = try XCTUnwrap(paragraphs(diagnosticsSummary(app)))
        XCTAssertFalse(before.joined().isEmpty)
        app.terminate()
        app.launch()
        dismissRecovery(app)
        XCTAssertTrue(app.buttons["진단"].waitForExistence(timeout: 90))
        openSample(app, "footnote-01.hwp")
        XCTAssertTrue(title(app, contains: "footnote-01.hwp").waitForExistence(timeout: 120))
        openRecent(app, file.lastPathComponent)
        XCTAssertTrue(title(app, contains: file.lastPathComponent).waitForExistence(timeout: 120))
        XCTAssertEqual(paragraphs(diagnosticsSummary(app)), before)

        let moved = directory.appendingPathComponent("moved-native.hwp")
        try FileManager.default.moveItem(at: file, to: moved)
        openSample(app, "footnote-01.hwp")
        XCTAssertTrue(title(app, contains: "footnote-01.hwp").waitForExistence(timeout: 120))
        openRecent(app, file.lastPathComponent)
        XCTAssertTrue(title(app, contains: moved.lastPathComponent).waitForExistence(timeout: 120))
        XCTAssertEqual(paragraphs(diagnosticsSummary(app)), before)

        openSample(app, "footnote-01.hwp")
        XCTAssertTrue(title(app, contains: "footnote-01.hwp").waitForExistence(timeout: 120))
        let unchanged = paragraphs(diagnosticsSummary(app))
        try FileManager.default.setAttributes([.posixPermissions: 0], ofItemAtPath: moved.path)
        defer { try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: moved.path) }
        openRecent(app, moved.lastPathComponent)
        let unavailable = app.alerts["문서를 열 수 없습니다"]
        XCTAssertTrue(unavailable.waitForExistence(timeout: 30), app.debugDescription)
        unavailable.buttons["확인"].tap()
        XCTAssertTrue(title(app, contains: "footnote-01.hwp").exists)
        XCTAssertEqual(paragraphs(diagnosticsSummary(app)), unchanged)
    }

    /// 큰 문서(kps-ai 77쪽)를 연 직후 다른 문서로 바꿔도 WebContent가 죽지 않는다.
    /// 확인 2026-12-08 Intel Mac의 iOS 26.5 시뮬레이터(x86_64): 바꾸면 매번 WebContent가 SIGSEGV로 종료("웹 화면을 다시 불러옴").
    /// 크래시는 rAF 안의 WASM JIT 코드가 32비트 주소에 상위 비트(0x4)가 붙은 64비트 값을 메모리 시작 주소에 더해 읽는 곳이다
    /// (실행이 달라도 같은 값 0x4036bb018) — JavaScriptCore x86_64 JIT 결함으로 판단. 40초 기다려도, canvas2d로 그려도 같고,
    /// 다른 큰 문서(issue1949)에서는 나지 않는다. arm64(실기기·Apple 실리콘 시뮬레이터)에서는 미확인.
    func testSwitchRightAfterLargeDocument() throws {
        #if targetEnvironment(simulator) && arch(x86_64)
        throw XCTSkip("x86_64 시뮬레이터에서는 JavaScriptCore JIT 결함으로 늘 실패함: arm64에서 실행")
        #else
        let app = launchBlank()
        openSample(app, "kps-ai.hwp")
        XCTAssertTrue(title(app, contains: "kps-ai.hwp").waitForExistence(timeout: 120))
        openSample(app, "biz_plan.hwp")
        XCTAssertTrue(title(app, contains: "biz_plan.hwp").waitForExistence(timeout: 120), app.debugDescription)
        XCTAssertTrue(diagnosticsSummary(app).contains("문서: biz_plan.hwp, 6쪽"))
        #endif
    }

    private func openRecent(_ app: XCUIApplication, _ name: String) {
        app.webViews.staticTexts["파일"].firstMatch.tap()
        let recent = app.webViews.staticTexts["최근 문서"].firstMatch
        XCTAssertTrue(recent.waitForExistence(timeout: 10), app.debugDescription)
        recent.tap()
        let item = app.webViews.staticTexts[name].firstMatch
        XCTAssertTrue(item.waitForExistence(timeout: 10), app.debugDescription)
        item.tap()
    }

    private func openSample(_ app: XCUIApplication, _ name: String) {
        app.buttons["샘플"].tap()
        let sample = app.buttons[name]
        XCTAssertTrue(sample.waitForExistence(timeout: 10), "Missing sample: \(name)")
        sample.tap()
    }

    private func title(_ app: XCUIApplication, contains name: String) -> XCUIElement {
        app.navigationBars.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", name)).firstMatch
    }

    /// 진단 알림의 "문단: [...]" 줄(-HWPDiagText 실행에서만 있음). 없으면 nil이라 기대값 비교가 실패한다.
    private func paragraphs(_ summary: String) -> [String]? {
        guard let line = summary.split(separator: "\n").first(where: { $0.hasPrefix("문단: ") }) else { return nil }
        return try? JSONDecoder().decode([String].self, from: Data(line.dropFirst("문단: ".count).utf8))
    }

    private func diagnosticsSummary(_ app: XCUIApplication) -> String {
        app.buttons["진단"].tap()
        let alert = app.alerts["진단 완료"]
        XCTAssertTrue(alert.waitForExistence(timeout: 120))
        let text = alert.staticTexts.allElementsBoundByIndex.map(\.label).joined(separator: "\n")
        let evidence = XCTAttachment(string: text)
        evidence.name = "diagnostics"
        evidence.lifetime = .keepAlways
        add(evidence)
        alert.buttons["확인"].tap()
        return text
    }

    /// 느린 파일 읽기(첫 열기를 15초 늦춤) 중에도 UI가 반응하고, 늦게 끝난 첫 문서가 나중에 고른 문서를 덮지 않는다.
    func testSlowOpenKeepsUIResponsiveAndLatestDocument() throws {
        continueAfterFailure = false
        let app = XCUIApplication(bundleIdentifier: "local.nightagain.hwpeditor2")
        app.launchArguments = ["-HWPFirstOpenDelay", "15"]
        app.launch()
        dismissRecovery(app)
        XCTAssertTrue(app.buttons["샘플"].waitForExistence(timeout: 90))
        sleep(5)
        openSample(app, "kps-ai.hwp")
        let started = Date()
        openSample(app, "biz_plan.hwp")
        let elapsed = Date().timeIntervalSince(started)
        // 메인 스레드에서 읽으면 15초 넘게 걸린다(XCTest 자체 대기만 약 6초).
        XCTAssertLessThan(elapsed, 10, "느린 읽기 동안 메뉴가 늦게 반응함")
        XCTAssertTrue(title(app, contains: "biz_plan.hwp").waitForExistence(timeout: 60))
        sleep(18) // 느린 첫 읽기가 끝난 뒤에도
        XCTAssertTrue(title(app, contains: "biz_plan.hwp").exists, "늦게 끝난 첫 문서가 화면을 바꿈")
        let summary = diagnosticsSummary(app)
        XCTAssertTrue(summary.contains("문서: biz_plan.hwp, 6쪽"), summary)
    }

    /// 편집한 문서에서 다른 문서를 고른 뒤 Studio의 미저장 확인에서 취소하면 이름·내용이 그대로다(WebKit).
    func testOpenCancelKeepsDocument() throws {
        continueAfterFailure = false
        let app = XCUIApplication(bundleIdentifier: "local.nightagain.hwpeditor2")
        app.launchArguments = ["-HWPDiagText"]
        app.launch()
        dismissRecovery(app)
        XCTAssertTrue(app.buttons["샘플"].waitForExistence(timeout: 90))
        sleep(5)
        openSample(app, "biz_plan.hwp")
        XCTAssertTrue(title(app, contains: "biz_plan.hwp").waitForExistence(timeout: 120))
        sleep(2)
        app.webViews.firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.4)).tap()
        sleep(1)
        app.typeText("abc")
        sleep(2)
        let before = diagnosticsSummary(app)
        XCTAssertTrue(try XCTUnwrap(paragraphs(before)).joined().contains("abc"))
        openSample(app, "kps-ai.hwp")
        let cancel = app.webViews.buttons["취소"]
        XCTAssertTrue(cancel.waitForExistence(timeout: 30), "미저장 확인이 나오지 않음")
        let image = XCTAttachment(screenshot: app.screenshot())
        image.name = "unsaved-dialog"
        image.lifetime = .keepAlways
        add(image)
        cancel.tap()
        sleep(3)
        XCTAssertTrue(title(app, contains: "biz_plan.hwp").exists, "취소 뒤 이름이 바뀜")
        let summary = diagnosticsSummary(app)
        XCTAssertEqual(paragraphs(summary), paragraphs(before), "교체 취소 뒤 편집한 본문 유지")
        XCTAssertEqual(state(summary)["dirty"] as? Bool, true)
        XCTAssertTrue(summary.contains("문서: biz_plan.hwp, 6쪽"), summary)
    }

    private func dismissRecovery(_ app: XCUIApplication) {
        let discard = app.webViews.buttons["삭제"]
        if discard.waitForExistence(timeout: 20) { discard.tap(); sleep(1) }
    }
}
