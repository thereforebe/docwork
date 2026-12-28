// 로컬 서버의 요청 경로 규칙. macOS 앱 server.js의 resolveRequest와 같은 규칙이다.
// Foundation만 쓰므로 Mac에서 swiftc로 따로 점검할 수 있다(Checks/main.swift).
// 두 구현은 packages/native-host/web-rules.json의 같은 벡터로 시험한다.
import Foundation

enum WebPathRules {
    /// 모든 응답에 붙이는 CSP. macOS server.js의 CSP와 같게 유지한다(호스트·Studio·인쇄 문서에 같이 적용).
    /// 'wasm-unsafe-eval'은 rhwp·CanvasKit WASM 컴파일용이고 JS eval은 허용하지 않는다. 그림·글꼴·저장은 blob:/data:를 쓴다.
    static let contentSecurityPolicy = [
        "default-src 'self'",
        "script-src 'self' 'wasm-unsafe-eval'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob:",
        "font-src 'self' data: blob:",
        "connect-src 'self' data: blob:",
        "media-src 'self' data: blob:",
        "worker-src 'self' blob:",
        "frame-src 'self' blob:",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'none'",
        "frame-ancestors 'self'",
    ].joined(separator: "; ")

    /// 서비스 워커는 막는다: 앱이 모든 파일을 이미 갖고 있고, 캐시가 남으면 업데이트가 반영되지 않는다.
    /// 정규화한 루트 기준 경로로 비교하고 대소문자는 무시한다(중복 슬래시·인코딩 우회 포함).
    static let blocked: Set<String> = ["studio/sw.js", "studio/registersw.js"]

    /// HTTP 요청 대상("/a/b?x")을 root 아래 파일 URL로 바꾼다. 거부하면 nil.
    static func resolve(root: URL, target: String) -> URL? {
        let pathPart = String(target.split(separator: "?", maxSplits: 1, omittingEmptySubsequences: false)[0])
        guard pathPart.hasPrefix("/"),
              let decoded = pathPart.removingPercentEncoding,
              !decoded.contains("\0") else { return nil }
        var path = decoded
        if path.hasSuffix("/") { path += "index.html" }
        let parts = path.split(separator: "/", omittingEmptySubsequences: true)
        // ".."·"."가 든 경로는 정규화 전에 거부한다(%2e%2e 등 인코딩 우회 포함).
        guard !parts.contains(where: { $0 == ".." || $0 == "." }),
              !blocked.contains(parts.joined(separator: "/").lowercased()) else { return nil }
        let base = root.standardizedFileURL
        let file = parts.reduce(base) { $0.appendingPathComponent(String($1)) }.standardizedFileURL
        guard file.path == base.path || file.path.hasPrefix(base.path + "/") else { return nil }
        return file
    }

    static func mimeType(forExtension ext: String) -> String {
        switch ext.lowercased() {
        case "html": return "text/html; charset=utf-8"
        case "js", "mjs": return "text/javascript; charset=utf-8"
        case "css": return "text/css; charset=utf-8"
        case "json": return "application/json"
        case "webmanifest": return "application/manifest+json"
        case "wasm": return "application/wasm"
        case "woff2": return "font/woff2"
        case "woff": return "font/woff"
        case "ttf": return "font/ttf"
        case "otf": return "font/otf"
        case "svg": return "image/svg+xml"
        case "png": return "image/png"
        case "ico": return "image/x-icon"
        case "gif": return "image/gif"
        case "jpg", "jpeg": return "image/jpeg"
        default: return "application/octet-stream"
        }
    }

    /// 실제로 묶인 주소(127.0.0.1:<포트>)로 온 요청만 받고, Origin이 있으면 앱 origin이어야 한다(macOS server.js와 같음).
    /// 다른 사이트의 요청·DNS rebinding으로 루프백 자원을 읽는 것을 막는다. 같은 기기의 프로세스를 막는 인증은 아니다.
    static func allowsRequest(head: String, port: UInt16) -> Bool {
        var host: String?, origin: String?
        for line in head.split(separator: "\r\n").dropFirst() {
            guard let colon = line.firstIndex(of: ":") else { continue }
            let name = line[..<colon].trimmingCharacters(in: .whitespaces).lowercased()
            let value = line[line.index(after: colon)...].trimmingCharacters(in: .whitespaces)
            switch name {
            case "host": if host != nil { return false }; host = value
            case "origin": if origin != nil { return false }; origin = value
            default: break
            }
        }
        let expected = "127.0.0.1:\(port)"
        return host == expected && (origin == nil || origin == "http://\(expected)")
    }

    /// 요청 머리의 첫 줄("GET /path HTTP/1.1")에서 메서드와 대상을 꺼낸다.
    static func parseRequestLine(_ head: String) -> (method: String, target: String)? {
        let line = head.split(separator: "\r\n", maxSplits: 1, omittingEmptySubsequences: false)[0]
        let parts = line.split(separator: " ")
        guard parts.count == 3, parts[2].hasPrefix("HTTP/1.") else { return nil }
        return (String(parts[0]), String(parts[1]))
    }

    /// 인쇄용 숨은 웹뷰는 loadHTMLString의 첫 본문 로드 한 번만 허용한다. 그 뒤 스크립트·meta refresh·링크 이동은 막는다.
    static func allowsPrintNavigation(initialPending: Bool, isMainFrame: Bool, isOther: Bool, url: URL?, baseURL: URL) -> Bool {
        initialPending && isMainFrame && isOther && (url == baseURL || url?.absoluteString == "about:blank")
    }
}
