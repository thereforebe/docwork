// 편집 화면: 인쇄·PDF.
import UIKit
import WebKit
import os

extension EditorViewController {
    // MARK: - 인쇄·PDF

    /// Studio의 PDF로 저장 명령(쪽 그림 준비 → 인쇄 화면 → window.print)을 부른다. 인쇄 화면이 HTML을 보내면 makePrintPDF로 온다.
    /// Studio의 인쇄(미리 보기)는 팝업 창을 쓰는데 이 앱은 팝업을 열지 않아 이 명령을 쓴다.
    func requestPrint() {
        guard pageReady else { return }
        webView.callAsyncJavaScript("return window.hwpHost.__command(id)", arguments: ["id": "file:print-to-pdf"],
                                   in: nil, in: .page, completionHandler: nil)
    }

    /// 인쇄 화면 HTML을 쪽마다 PDF로 만들어 공유 시트(인쇄·파일에 저장·보내기)를 띄운다.
    func makePrintPDF(html: String, title: String) {
        guard pdfMaker == nil else { return }
        pdfMaker = PrintPDFMaker(html: html, baseURL: URL(string: "\(server.origin)/studio/print.html")!, host: view) { [weak self] result in
            guard let self else { return }
            self.pdfMaker = nil
            switch result {
            case .success(let data): self.sharePDF(data, title: title)
            case .failure(let error):
                log.error("print pdf: \(error.localizedDescription, privacy: .public)")
                self.showAlert("PDF를 만들지 못했습니다", error.localizedDescription)
            }
        }
    }

    func sharePDF(_ data: Data, title: String) {
        // 문서 내용이 든 임시 파일이다. 공유 시트가 닫히면 지우고, 남은 것은 다음 PDF를 만들 때 지운다.
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("print-pdf", isDirectory: true)
        try? FileManager.default.removeItem(at: dir)
        let url = dir.appendingPathComponent(SaveRules.pdfFileName(title: title))
        do {
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            try data.write(to: url, options: [.atomic, .completeFileProtection])
        } catch {
            showAlert("PDF를 만들지 못했습니다", error.localizedDescription)
            return
        }
        let sheet = UIActivityViewController(activityItems: [url], applicationActivities: nil)
        sheet.completionWithItemsHandler = { [weak self] _, _, _, _ in
            try? FileManager.default.removeItem(at: dir)
            self?.restoreWebFocus()
        }
        sheet.popoverPresentationController?.barButtonItem = navigationItem.rightBarButtonItems?.dropFirst().first
        sheet.popoverPresentationController?.sourceView = view
        (presentedViewController ?? self).present(sheet, animated: true)
    }
}
