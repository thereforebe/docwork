// 인쇄·PDF: Studio 인쇄 화면(print.html)의 HTML을 화면 밖 웹뷰에 그리고 쪽마다 PDF로 떠서 합친다.
// WKWebView에는 iOS용 window.print가 없어 studio-hooks.js가 인쇄 화면 HTML을 넘긴다. 쪽 크기는 Studio가 정한 mm 크기를 pt로 바꾼 값이다(WebKit이 정수 pt로 버려 A4는 595×841).
import PDFKit
import WebKit
import os

enum PrintPDFError: LocalizedError {
    case noPages
    case badPage(Int)

    var errorDescription: String? {
        switch self {
        case .noPages: return "인쇄할 쪽이 없습니다."
        case .badPage(let n): return "\(n)쪽을 PDF로 만들지 못했습니다."
        }
    }
}

@MainActor
final class PrintPDFMaker: NSObject, WKNavigationDelegate {
    /// CSS 1px = 1/96in, PDF 1pt = 1/72in. 0.75배로 그리면 PDF 쪽 크기가 인쇄 화면의 mm 크기와 같다.
    static let zoom: CGFloat = 0.75

    private let webView: WKWebView
    private let baseURL: URL
    private var initialLoadPending = true
    private var completion: ((Result<Data, Error>) -> Void)?

    /// host: 웹뷰가 그려지도록 잠시 붙여 둘 보이지 않는 자리. baseURL: 글꼴·그림 상대 경로를 풀 로컬 서버 주소.
    init(html: String, baseURL: URL, host: UIView, completion: @escaping (Result<Data, Error>) -> Void) {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.defaultWebpagePreferences.allowsContentJavaScript = false
        webView = WKWebView(frame: CGRect(x: 0, y: 0, width: 1200, height: 1600), configuration: config)
        self.baseURL = baseURL
        webView.pageZoom = Self.zoom
        webView.alpha = 0
        webView.isUserInteractionEnabled = false
        self.completion = completion
        super.init()
        webView.navigationDelegate = self
        host.insertSubview(webView, at: 0)
        webView.loadHTMLString(html, baseURL: baseURL)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        Task { @MainActor in
            do { finish(.success(try await render())) } catch { finish(.failure(error)) }
        }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { finish(.failure(error)) }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        finish(.failure(error))
    }

    /// 인쇄 화면 HTML의 첫 로드만 허용하고, 그 뒤 스크립트·meta refresh·링크 이동은 모두 막는다.
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let allowed = WebPathRules.allowsPrintNavigation(
            initialPending: initialLoadPending,
            isMainFrame: navigationAction.targetFrame?.isMainFrame == true,
            isOther: navigationAction.navigationType == .other,
            url: navigationAction.request.url,
            baseURL: baseURL
        )
        if allowed { initialLoadPending = false }
        decisionHandler(allowed ? .allow : .cancel)
    }

    private func render() async throws -> Data {
        // 앱에 넣은 한컴 글꼴(@font-face)을 붙이고(macOS preload.cjs와 같은 파일), 글꼴을 다 받은 뒤 쪽(.page)마다 문서 좌표의 상자를 잰다.
        let value = try await webView.callAsyncJavaScript("""
            const link = document.createElement('link');
            link.rel = 'stylesheet';
            link.href = new URL('../hancom-fonts/fonts.css', location.href).href;
            await new Promise((done) => { link.onload = link.onerror = done; document.head.append(link); });
            // 화면용 회색 배경·그림자가 쪽 가장자리에 번지지 않게 한다(인쇄 매체 모양과 같게).
            const plain = document.createElement('style');
            plain.textContent = 'body{background:#fff!important}.page{box-shadow:none!important}';
            document.head.append(plain);
            document.body.getBoundingClientRect();
            await document.fonts.ready;
            return [...document.querySelectorAll('.page')].map((e) => {
              const r = e.getBoundingClientRect();
              return [r.left + scrollX, r.top + scrollY, r.width, r.height];
            });
            """, contentWorld: .page)
        let rects = (value as? [[Double]] ?? []).filter { $0[2] > 0 && $0[3] > 0 }
        guard !rects.isEmpty else { throw PrintPDFError.noPages }
        let out = PDFDocument()
        for (i, r) in rects.enumerated() {
            let config = WKPDFConfiguration()
            config.rect = CGRect(x: r[0], y: r[1], width: r[2], height: r[3])
                .applying(CGAffineTransform(scaleX: Self.zoom, y: Self.zoom))
            let data = try await webView.pdf(configuration: config)
            guard let page = PDFDocument(data: data)?.page(at: 0) else { throw PrintPDFError.badPage(i + 1) }
            out.insert(page, at: out.pageCount)
        }
        guard let data = out.dataRepresentation() else { throw PrintPDFError.noPages }
        // 진단: 쪽 수와 첫 쪽 크기(pt)만 남긴다(문서 내용 없음). A4는 595×841(정수 pt).
        let first = out.page(at: 0)!.bounds(for: .mediaBox).size
        Logger(subsystem: "local.nightagain.hwpeditor", category: "print")
            .info("print pdf: \(out.pageCount, privacy: .public) pages, first \(Int(first.width.rounded()), privacy: .public)x\(Int(first.height.rounded()), privacy: .public) pt")
        return data
    }

    private func finish(_ result: Result<Data, Error>) {
        guard let completion else { return }
        self.completion = nil
        webView.navigationDelegate = nil
        webView.removeFromSuperview()
        completion(result)
    }
}
