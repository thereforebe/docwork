// 127.0.0.1 전용 정적 파일 서버(앱 번들의 web/).
// @rhwp/editor SDK와 Studio는 http(s) origin에서만 동작한다(file:·사용자 정의 scheme 거부).
import Foundation
import Network

final class LoopbackServer {
    static let shared = LoopbackServer()

    /// 고정 포트를 쓴다: origin이 같아야 Studio의 자동 저장 복구본(IndexedDB)이 다음 실행에도 남는다.
    /// ponytail: 47823~47832가 모두 사용 중이면 실패. 그때는 범위를 넓힌다.
    private(set) var port: UInt16 = 0
    private var preferredPort: UInt16
    private var listener: NWListener?
    private var starting: NWListener? // 포트를 잡는 중인 리스너. stop이 취소할 수 있게 보관한다(메인 스레드에서만 접근)
    private var generation = 0 // start·stop마다 올라간다. 중지·재시작으로 폐기된 시도의 뒤늦은 ready·재시도는 이 값이 달라 버린다
    private let queue = DispatchQueue(label: "hwp.loopback-server")
    private let root: URL

    /// start가 끝나기 전에 stop이 불렸을 때 기다리던 completion이 받는 오류.
    enum ServerError: Error { case stopped }

    init(root: URL = Bundle.main.resourceURL!.appendingPathComponent("web"), preferredPort: UInt16 = 47823) {
        self.root = root.standardizedFileURL
        self.preferredPort = preferredPort
    }

    var origin: String { "http://127.0.0.1:\(port)" }
    var isRunning: Bool { listener != nil }

    private var waiters: [(Result<UInt16, Error>) -> Void] = [] // 시작 중에 들어온 요청(메인 스레드에서만 접근)

    /// 서버를 시작한다. 이미 실행 중이면 현재 포트를 돌려준다. 메인 스레드에서 부르고, completion도 메인 스레드에서 불린다.
    func start(completion: @escaping (Result<UInt16, Error>) -> Void) {
        if listener != nil, port != 0 { completion(.success(port)); return }
        waiters.append(completion)
        guard waiters.count == 1 else { return } // 이미 시작 중
        generation += 1
        let mine = generation
        attempt(port: preferredPort, left: 10, generation: mine) { [weak self] result in
            guard let self, self.generation == mine else { return } // 그 사이 stop이 기다리던 쪽에 이미 알렸다
            let pending = self.waiters
            self.waiters = []
            pending.forEach { $0(result) }
        }
    }

    /// 백그라운드 진입 시 멈춘다. 시작 중이던 시도도 취소하고, 기다리던 completion에는 `ServerError.stopped`를 알린다.
    /// 다음 start는 같은 포트부터 시도한다.
    func stop() {
        generation += 1
        starting?.cancel()
        starting = nil
        listener?.cancel()
        listener = nil
        let pending = waiters
        waiters = []
        pending.forEach { $0(.failure(ServerError.stopped)) }
    }

    private func attempt(port p: UInt16, left: Int, generation mine: Int, completion: @escaping (Result<UInt16, Error>) -> Void) {
        guard mine == generation else { return }
        let params = NWParameters.tcp
        params.requiredInterfaceType = .loopback // 루프백 인터페이스에서만 받는다(다른 기기 접근 불가)
        params.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: NWEndpoint.Port(rawValue: p)!)
        #if targetEnvironment(simulator)
        // 시뮬레이터는 Mac과 루프백을 같이 쓴다. 재사용을 켜면 Mac 앱이 연 같은 포트에도 묶여 WebView가 그 앱의 서버
        // (다른 버전 Studio)에 붙는다(2026-10-16 확인). 실기기는 백그라운드 뒤 같은 포트(같은 origin·자동 저장)로 다시 열도록 켠다.
        params.allowLocalEndpointReuse = false
        #else
        params.allowLocalEndpointReuse = true
        #endif
        let fail: (Error) -> Void = { [weak self] error in // 메인 스레드에서 불린다
            guard let self, self.generation == mine else { return }
            if left > 1 { self.attempt(port: p + 1, left: left - 1, generation: mine, completion: completion) }
            else { completion(.failure(error)) }
        }
        let l: NWListener
        do {
            l = try NWListener(using: params) // 포트는 requiredLocalEndpoint에 있다
        } catch {
            fail(error)
            return
        }
        l.newConnectionHandler = { [weak self] c in self?.handle(c, port: p) }
        l.stateUpdateHandler = { [weak self] state in
            switch state {
            case .ready:
                // listener·port·starting은 메인 스레드에서만 읽고 쓴다. 그 사이 stop·재시작이 있었으면 이 리스너는 버린다.
                DispatchQueue.main.async {
                    guard let self, self.generation == mine else { l.cancel(); return }
                    self.starting = nil
                    self.listener = l
                    self.port = p
                    self.preferredPort = p
                    completion(.success(p))
                }
            case .failed(let error), .waiting(let error): // 포트 사용 중 등은 다음 포트로
                l.cancel()
                DispatchQueue.main.async {
                    if let self, self.generation == mine {
                        if self.listener === l { self.listener = nil }
                        if self.starting === l { self.starting = nil }
                    }
                    fail(error)
                }
            default:
                break
            }
        }
        starting = l
        l.start(queue: queue)
    }

    private func handle(_ c: NWConnection, port: UInt16) {
        c.start(queue: queue)
        receive(c, port: port, buffer: Data())
    }

    private func receive(_ c: NWConnection, port: UInt16, buffer: Data) {
        c.receive(minimumIncompleteLength: 1, maximumLength: 65_536) { [weak self] data, _, isComplete, error in
            guard let self else { c.cancel(); return }
            var buf = buffer
            if let data { buf.append(data) }
            if let end = buf.range(of: Data("\r\n\r\n".utf8)) {
                self.respond(c, port: port, head: String(decoding: buf[..<end.lowerBound], as: UTF8.self))
            } else if error != nil || isComplete || buf.count > 65_536 {
                c.cancel()
            } else {
                self.receive(c, port: port, buffer: buf)
            }
        }
    }

    private func respond(_ c: NWConnection, port: UInt16, head: String) {
        guard let request = WebPathRules.parseRequestLine(head) else { return send(c, status: "400 Bad Request") }
        let method = request.method
        guard method == "GET" || method == "HEAD" else { return send(c, status: "405 Method Not Allowed") }
        guard WebPathRules.allowsRequest(head: head, port: port) else { return send(c, status: "403 Forbidden") }
        guard let file = WebPathRules.resolve(root: root, target: request.target),
              let data = try? Data(contentsOf: file, options: .mappedIfSafe) else { return send(c, status: "404 Not Found") }
        let header = "HTTP/1.1 200 OK\r\n"
            + "Content-Type: \(WebPathRules.mimeType(forExtension: file.pathExtension))\r\n"
            + "Content-Length: \(data.count)\r\n"
            // no-store: no-cache만으로는 WebKit이 갱신 뒤에도 옛 Studio index.html을 디스크 캐시에서 썼다(2026-10-16 시뮬레이터).
            + "Cache-Control: no-store\r\n"
            + "X-Content-Type-Options: nosniff\r\n"
            + "Content-Security-Policy: \(WebPathRules.contentSecurityPolicy)\r\n"
            + "Connection: close\r\n\r\n"
        var payload = Data(header.utf8)
        if method == "GET" { payload.append(data) }
        c.send(content: payload, completion: .contentProcessed { _ in c.cancel() })
    }

    private func send(_ c: NWConnection, status: String) {
        let text = "HTTP/1.1 \(status)\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
        c.send(content: Data(text.utf8), completion: .contentProcessed { _ in c.cancel() })
    }
}
