// 편집 화면: 웹 → 네이티브 메시지.
import UIKit
import WebKit
import os

// MARK: - 웹 → 네이티브 메시지

extension EditorViewController: WKScriptMessageHandler {
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        // 로컬 서버 origin의 프레임에서 온 것만 받는다.
        let origin = message.frameInfo.securityOrigin
        guard origin.protocol == "http", origin.host == "127.0.0.1", origin.port == Int(server.port),
              let body = message.body as? [String: Any], let type = body["type"] as? String else { return }
        let isMain = message.frameInfo.isMainFrame
        switch type {
        case "ready" where isMain:
            pageReady = true
            pageReadyAt = Date()
            publishRecentNames()
            if let r = restart {
                restart = nil
                resumeAfterRestart(r)
            } else {
                deliverPending()
            }
        case "title" where isMain:
            navigationItem.title = body["title"] as? String
            if let name = body["name"] as? String {
                currentName = name
                rememberName(name)
            }
        case "shortcut":
            shortcut(body["action"] as? String ?? "", source: "webHook")
        case "document-closed" where isMain:
            // 닫은 문서는 웹 화면이 다시 시작돼도 다시 열지 않는다.
            lastLoaded = nil
        case "request-open":
            openDocument()
        case "run-diagnostics" where isMain:
            runDiagnostics()
        case "reopen-recent":
            reopenRecent(name: body["name"] as? String ?? "")
        case "request-print":
            // 인쇄 화면(print.html)은 그 HTML을 보낸다. Studio 화면의 window.print는 PDF로 저장 명령을 다시 부른다.
            if let html = body["html"] as? String {
                makePrintPDF(html: html, title: body["title"] as? String ?? currentName)
            } else {
                requestPrint()
            }
        case "log":
            // 웹 오류 문구에는 문서 내용이 섞일 수 있어 통합 로그에는 비공개로 남긴다. 진단 파일에는 웹에 넘긴 문서 이름을 모두 가려 적는다.
            let text = String(SaveRules.hidingNames(namesToHide, in: body["message"] as? String ?? "").prefix(500))
            webErrors.append(text)
            if webErrors.count > 20 { webErrors.removeFirst(webErrors.count - 20) }
            log.error("web: \(text, privacy: .private)")
        default:
            break
        }
    }
}

// MARK: - 진단 파일에서 가릴 문서 이름

extension EditorViewController {
    /// 진단 파일의 웹 오류 문구에서 가릴 이름. 열다 실패한 문서는 제목 메시지가 오지 않아 currentName이 되지 않고,
    /// 앞서 연 문서의 오류는 다른 문서를 연 뒤에도 webErrors에 남으므로 웹에 넘기거나 웹이 알린 이름을 모두 쓴다.
    var namesToHide: [String] { shownNames + [currentName] }

    func rememberName(_ name: String) {
        shownNames = shownNames.filter { $0 != name } + [name]
        if shownNames.count > 20 { shownNames.removeFirst(shownNames.count - 20) }
    }
}

/// WKUserContentController가 핸들러를 강하게 잡아 생기는 순환 참조를 끊는다.
final class WeakMessageHandler: NSObject, WKScriptMessageHandler {
    weak var target: WKScriptMessageHandler?
    init(_ target: WKScriptMessageHandler) { self.target = target }
    func userContentController(_ c: WKUserContentController, didReceive message: WKScriptMessage) {
        target?.userContentController(c, didReceive: message)
    }
}
