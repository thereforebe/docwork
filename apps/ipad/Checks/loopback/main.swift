// LoopbackServer 시작·중지 수명(리뷰 R09)과 HTTP 응답 점검.
// 실행(Mac): swiftc HwpEditor/WebPathRules.swift HwpEditor/LoopbackServer.swift Checks/loopback/main.swift -o /tmp/loopcheck && /tmp/loopcheck
// 네트워크 소켓을 열므로 샌드박스 밖에서 실행한다. 시험 포트는 앱의 47823 대신 높은 임의 포트를 쓴다.
import Foundation
import Darwin

func runMain(for seconds: TimeInterval) {
    RunLoop.main.run(until: Date().addingTimeInterval(seconds))
}

/// 127.0.0.1:port에 TCP 연결이 되는지.
func accepts(port: UInt16) -> Bool {
    let fd = socket(AF_INET, SOCK_STREAM, 0)
    defer { close(fd) }
    var addr = sockaddr_in()
    addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
    addr.sin_family = sa_family_t(AF_INET)
    addr.sin_port = port.bigEndian
    addr.sin_addr.s_addr = inet_addr("127.0.0.1")
    return withUnsafePointer(to: &addr) {
        $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { connect(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size)) == 0 }
    }
}

let root = FileManager.default.temporaryDirectory.appendingPathComponent("loopback-check-\(UUID().uuidString)")
try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
let base = UInt16(49_000 + Int.random(in: 0..<2_000))

// 1. start 직후 stop: 뒤늦은 ready·재시도가 서버를 다시 켜면 안 되고, 기다리던 completion은 stopped로 한 번만 불린다.
do {
    let server = LoopbackServer(root: root, preferredPort: base)
    var results: [String] = []
    server.start { r in
        switch r {
        case .success(let p): results.append("ok:\(p)")
        case .failure(let e): results.append((e as? LoopbackServer.ServerError) == .stopped ? "stopped" : "error:\(e)")
        }
    }
    server.stop()
    runMain(for: 1.0)
    precondition(results == ["stopped"], "start 직후 stop: completion=\(results)")
    precondition(!server.isRunning, "stop 뒤 늦은 ready가 서버를 다시 켰다")
    precondition(!accepts(port: base), "stop 뒤에도 포트가 열려 있다")
}

// 2. start → stop → start: 현재 시작 요청만 성공 completion을 받고, 앞 요청의 completion은 stopped로 끝난다.
do {
    let server = LoopbackServer(root: root, preferredPort: base + 20)
    var first: [String] = [], second: [String] = []
    func record(_ into: inout [String], _ r: Result<UInt16, Error>) {
        switch r {
        case .success(let p): into.append("ok:\(p)")
        case .failure(let e): into.append((e as? LoopbackServer.ServerError) == .stopped ? "stopped" : "error:\(e)")
        }
    }
    server.start { record(&first, $0) }
    server.stop()
    server.start { record(&second, $0) }
    runMain(for: 1.0)
    precondition(first == ["stopped"], "앞 요청: \(first)")
    precondition(second.count == 1 && second[0].hasPrefix("ok:"), "현재 요청: \(second)")
    precondition(server.isRunning && accepts(port: server.port), "현재 시작 요청 뒤 서버가 떠 있어야 한다")
    // 실행 중 stop → 포트가 닫히고, 다시 start하면 같은 포트로 열린다.
    let port = server.port
    server.stop()
    runMain(for: 0.3)
    precondition(!server.isRunning && !accepts(port: port), "stop 뒤 포트가 닫혀야 한다")
    var third: [String] = []
    server.start { record(&third, $0) }
    runMain(for: 1.0)
    precondition(third == ["ok:\(port)"], "재시작은 같은 포트: \(third)")
    server.stop()
    runMain(for: 0.2)
}

// 3. 시작 중 start를 또 부르면 completion이 모두 한 번씩만 불린다. stop은 둘 다에 stopped를 알린다.
do {
    let server = LoopbackServer(root: root, preferredPort: base + 40)
    var a: [String] = [], b: [String] = []
    func record(_ into: inout [String], _ r: Result<UInt16, Error>) {
        switch r {
        case .success(let p): into.append("ok:\(p)")
        case .failure(let e): into.append((e as? LoopbackServer.ServerError) == .stopped ? "stopped" : "error:\(e)")
        }
    }
    server.start { record(&a, $0) }
    server.start { record(&b, $0) }
    server.stop()
    runMain(for: 0.8)
    precondition(a == ["stopped"] && b == ["stopped"], "겹친 요청: \(a) \(b)")
    precondition(!server.isRunning)
}

// 4. HTTP 응답: 두 번에 나눠 온 요청 머리, HEAD의 빈 본문, 다른 Host 거부, 없는 파일.
/// 요청을 parts 순서로(사이에 잠깐 쉬며) 보내고 서버가 닫을 때까지 받은 응답 전체.
func exchange(port: UInt16, _ parts: [String]) -> String {
    let fd = socket(AF_INET, SOCK_STREAM, 0)
    defer { close(fd) }
    var timeout = timeval(tv_sec: 5, tv_usec: 0)
    setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &timeout, socklen_t(MemoryLayout<timeval>.size))
    var addr = sockaddr_in()
    addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
    addr.sin_family = sa_family_t(AF_INET)
    addr.sin_port = port.bigEndian
    addr.sin_addr.s_addr = inet_addr("127.0.0.1")
    let ok = withUnsafePointer(to: &addr) {
        $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { connect(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size)) == 0 }
    }
    precondition(ok, "연결 실패")
    for (i, part) in parts.enumerated() {
        if i > 0 { usleep(200_000) }
        _ = part.withCString { send(fd, $0, strlen($0), 0) }
    }
    var out = Data(), chunk = [UInt8](repeating: 0, count: 65_536)
    while true {
        let n = recv(fd, &chunk, chunk.count, 0)
        if n <= 0 { break }
        out.append(chunk, count: n)
    }
    return String(decoding: out, as: UTF8.self)
}

do {
    let body = "<p>loopback</p>"
    try Data(body.utf8).write(to: root.appendingPathComponent("index.html"))
    let server = LoopbackServer(root: root, preferredPort: base + 60)
    server.start { _ in }
    runMain(for: 1.0)
    let port = server.port, host = "Host: 127.0.0.1:\(port)\r\n"
    let get = exchange(port: port, ["GET /index.html HTTP/1.1\r\n", host + "\r\n"])
    precondition(get.hasPrefix("HTTP/1.1 200 OK") && get.contains("Content-Length: \(body.utf8.count)") && get.hasSuffix(body), "나눠 온 GET: \(get)")
    let head = exchange(port: port, ["HEAD /index.html HTTP/1.1\r\n" + host + "\r\n"])
    precondition(head.hasPrefix("HTTP/1.1 200 OK") && head.hasSuffix("\r\n\r\n"), "HEAD는 본문이 없다: \(head)")
    let foreign = exchange(port: port, ["GET /index.html HTTP/1.1\r\nHost: evil.example:\(port)\r\n\r\n"])
    precondition(foreign.hasPrefix("HTTP/1.1 403"), "다른 Host: \(foreign)")
    let missing = exchange(port: port, ["GET /none.html HTTP/1.1\r\n" + host + "\r\n"])
    precondition(missing.hasPrefix("HTTP/1.1 404"), "없는 파일: \(missing)")
    server.stop()
    runMain(for: 0.2)
}

try? FileManager.default.removeItem(at: root)
print("LoopbackServer 시작·중지·HTTP 점검 통과")
