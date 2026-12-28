// WebPathRules 점검(macOS 앱 test/server.test.js와 같은 벡터: packages/native-host/web-rules.json).
// 실행(Mac): swiftc HwpEditor/WebPathRules.swift Checks/main.swift -o /tmp/pathcheck && /tmp/pathcheck
import Foundation

let fix = "로컬 서버 규칙은 packages/native-host/web-rules.json, apps/macos/server.js, apps/ipad/HwpEditor/WebPathRules.swift를 함께 고친다"

let root = URL(fileURLWithPath: "/srv/app")
func expect(_ target: String, _ want: String?) {
    let got = WebPathRules.resolve(root: root, target: target)?.path
    precondition(got == want, "\(target): \(got ?? "nil") != \(want ?? "nil"). \(fix)")
}

// 경로·CSP·MIME 벡터는 macOS test/server.test.js와 같은 파일에서 읽는다(컴파일한 소스 위치 기준).
let rulesURL = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../../packages/native-host/web-rules.json")
let rules = try! JSONSerialization.jsonObject(with: Data(contentsOf: rulesURL)) as! [String: Any]
for pair in rules["resolve"] as! [[Any]] {
    let want = pair[1] as? String
    expect(pair[0] as! String, want.map { "/srv/app/" + $0 })
}
for blocked in rules["blocked"] as! [String] { expect("/" + blocked, nil) }
precondition(WebPathRules.blocked == Set(rules["blocked"] as! [String]), fix)
precondition(WebPathRules.contentSecurityPolicy == (rules["csp"] as! [String]).joined(separator: "; "), fix)
// jpeg는 벡터에 없다: 여기는 image/jpeg, macOS는 기본값으로 서로 다르다.
for (ext, type) in rules["mime"] as! [String: String] { precondition(WebPathRules.mimeType(forExtension: ext) == type, "\(ext): \(fix)") }
let ok = "GET / HTTP/1.1\r\nHost: 127.0.0.1:47823\r\n"
precondition(WebPathRules.allowsRequest(head: ok, port: 47823))
precondition(WebPathRules.allowsRequest(head: ok + "Origin: http://127.0.0.1:47823", port: 47823))
precondition(WebPathRules.allowsRequest(head: "GET / HTTP/1.1\r\nhost:127.0.0.1:47823", port: 47823))
for bad in [ok + "Origin: https://foreign.invalid", ok + "Origin: null", ok + "Host: 127.0.0.1:47823",
            "GET / HTTP/1.1\r\nHost: foreign.invalid", "GET / HTTP/1.1\r\nHost: localhost:47823", "GET / HTTP/1.1"] {
    precondition(!WebPathRules.allowsRequest(head: bad, port: 47823), bad)
}
precondition(!WebPathRules.allowsRequest(head: ok, port: 47824)) // 포트를 바꿔 다시 연 뒤의 옛 주소
let request = WebPathRules.parseRequestLine("GET /studio/ HTTP/1.1\r\nHost: x")
precondition(request?.method == "GET" && request?.target == "/studio/")
precondition(WebPathRules.parseRequestLine("GARBAGE") == nil)
precondition(WebPathRules.mimeType(forExtension: "WASM") == "application/wasm")
let printBase = URL(string: "http://127.0.0.1:47823/studio/print.html")!
precondition(WebPathRules.allowsPrintNavigation(initialPending: true, isMainFrame: true, isOther: true, url: printBase, baseURL: printBase))
precondition(WebPathRules.allowsPrintNavigation(initialPending: true, isMainFrame: true, isOther: true, url: URL(string: "about:blank"), baseURL: printBase))
precondition(!WebPathRules.allowsPrintNavigation(initialPending: false, isMainFrame: true, isOther: true, url: printBase, baseURL: printBase))
precondition(!WebPathRules.allowsPrintNavigation(initialPending: true, isMainFrame: true, isOther: true, url: URL(string: "https://foreign.invalid/"), baseURL: printBase))
precondition(!WebPathRules.allowsPrintNavigation(initialPending: true, isMainFrame: false, isOther: true, url: printBase, baseURL: printBase))
precondition(!WebPathRules.allowsPrintNavigation(initialPending: true, isMainFrame: true, isOther: false, url: printBase, baseURL: printBase))
print("WebPathRules 점검 통과")
