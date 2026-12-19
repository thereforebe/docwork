// 편집 화면: 탐색·다운로드·대화상자·파일 선택기.
import UIKit
import WebKit
import os

// MARK: - 탐색·다운로드·대화상자

extension EditorViewController: WKNavigationDelegate, WKDownloadDelegate {
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else { return decisionHandler(.cancel) }
        let scheme = url.scheme?.lowercased() ?? ""
        let isApp = scheme == "http" && url.host == "127.0.0.1" && url.port == Int(server.port)
        // Studio 저장은 앱이 만든 blob(·data) 다운로드다. 다른 주소의 다운로드는 받지 않는다.
        if navigationAction.shouldPerformDownload {
            return decisionHandler(isApp || scheme == "blob" || scheme == "data" ? .download : .cancel)
        }
        if isApp { return decisionHandler(.allow) }
        // 하위 프레임(인쇄 화면 등)의 빈 문서·blob만 허용한다. 최상위가 data·blob·about 문서로 바뀌는 것은 막는다.
        let isMainFrame = navigationAction.targetFrame?.isMainFrame ?? true
        if !isMainFrame, scheme == "about" || scheme == "blob" { return decisionHandler(.allow) }
        // 외부 링크는 Safari로 넘긴다.
        if scheme == "http" || scheme == "https", navigationAction.navigationType == .linkActivated {
            UIApplication.shared.open(url)
        }
        decisionHandler(.cancel)
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        decisionHandler(navigationResponse.canShowMIMEType ? .allow : .download)
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
    }

    /// Studio 메뉴의 저장(다운로드)은 임시 파일로 받은 뒤 "다른 이름으로 저장" 선택기로 넘긴다.
    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String,
                  completionHandler: @escaping (URL?) -> Void) {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let url = dir.appendingPathComponent(suggestedFilename)
        downloads[ObjectIdentifier(download)] = url
        completionHandler(url)
    }

    func downloadDidFinish(_ download: WKDownload) {
        guard let url = downloads.removeValue(forKey: ObjectIdentifier(download)) else { return }
        // Studio의 문서 저장(다운로드)만 저장 완료를 알린다. 상용구 JSON·HTML 등 다른 다운로드는 문서 상태와 무관하다.
        guard ["hwp", "hwpx", "hml"].contains(url.pathExtension.lowercased()) else { return presentExporter(for: url, saved: nil) }
        Task { @MainActor in
            do {
                let saved = try await Task.detached(priority: .userInitiated) { try Self.fingerprint(of: url) }.value
                presentExporter(for: url, saved: saved)
            } catch {
                showAlert("저장 실패", error.localizedDescription)
                Self.removeTemporary(url)
            }
        }
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        if let url = downloads.removeValue(forKey: ObjectIdentifier(download)) { Self.removeTemporary(url) }
        showAlert("저장 실패", error.localizedDescription)
    }

    /// 메모리 부족 등으로 웹 화면 프로세스가 끝나면 다시 불러오고 마지막 문서를 다시 연다.
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        webContentTerminations += 1
        log.error("web content process terminated (\(self.webContentTerminations))")
        reloadPage(terminated: true) // 안내는 새 화면이 준비된 뒤 복구본 유무와 함께 띄운다
    }
}

extension EditorViewController: WKUIDelegate {
    // Studio는 alert·confirm·prompt를 쓴다. WKWebView는 대리자가 없으면 이를 표시하지 않는다.
    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "확인", style: .default) { _ in completionHandler() })
        (presentedViewController ?? self).present(alert, animated: true)
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "취소", style: .cancel) { _ in completionHandler(false) })
        alert.addAction(UIAlertAction(title: "확인", style: .default) { _ in completionHandler(true) })
        (presentedViewController ?? self).present(alert, animated: true)
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        let alert = UIAlertController(title: nil, message: prompt, preferredStyle: .alert)
        alert.addTextField { $0.text = defaultText }
        alert.addAction(UIAlertAction(title: "취소", style: .cancel) { _ in completionHandler(nil) })
        alert.addAction(UIAlertAction(title: "확인", style: .default) { [weak alert] _ in completionHandler(alert?.textFields?.first?.text) })
        (presentedViewController ?? self).present(alert, animated: true)
    }
}

extension EditorViewController: UIDocumentPickerDelegate {
    /// 선택기·공유 시트를 닫은 뒤 웹 화면이 키보드 초점을 되찾지 않아 입력이 들어가지 않았다(실기기 24차, 시뮬레이터 인쇄 시트).
    /// 닫힘 애니메이션이 끝난 뒤 웹 화면을 첫 응답자로 만들고 Studio 편집 입력에 초점을 준다(첫 응답자만으로는 키가 오지 않았다).
    // shortcut: 0.5초 뒤 한 번, 닫힘이 늦어 초점이 안 돌아오는 기기가 보이면 dismiss 완료 처리로 바꾼다.
    func restoreWebFocus() {
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self] in
            guard let self, self.presentedViewController == nil else { return }
            self.webView.becomeFirstResponder()
            self.webView.evaluateJavaScript(
                "document.querySelector('iframe[src*=\"studio/\"]')?.contentDocument?.querySelector('[aria-label=\"문서 편집 입력\"]')?.focus()")
        }
    }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        defer { restoreWebFocus() }
        if let export = exportPicker, export.picker === controller {
            exportPicker = nil
            if let file = export.saved, let picked = urls.first {
                markSaved(name: picked.lastPathComponent, file: file, source: export.url, destination: picked)
            } else {
                Self.removeTemporary(export.url)
            }
            return
        }
        if let url = urls.first { open(url: url) }
    }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        defer { restoreWebFocus() }
        // 취소: Studio에 알리지 않아 미저장 상태·복구본·복구 기준이 그대로 남는다.
        if let export = exportPicker, export.picker === controller {
            exportPicker = nil
            Self.removeTemporary(export.url)
        }
    }
}
