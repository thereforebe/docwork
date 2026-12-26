// 편집 화면: 로컬 서버 시작과 웹 화면 (다시) 불러오기.
import UIKit
import WebKit

extension EditorViewController {
    func startServer() {
        server.start { [weak self] result in
            guard let self else { return }
            switch result {
            case .success:
                // 포트가 바뀌었으면(=origin 변경) 다시 불러오고, 열려 있던 문서를 다시 넘긴다.
                if self.reloadDeferred || self.loadedOrigin != self.server.origin { self.reloadPage(terminated: false) }
            case .failure(let error):
                // 시작하는 중에 백그라운드로 가서 멈춘 것은 오류가 아니다. 앞으로 돌아오면 sceneWillEnterForeground가 다시 시작한다.
                if (error as? LoopbackServer.ServerError) == .stopped { return }
                self.showAlert("로컬 서버를 시작할 수 없습니다", "\(error)")
            }
        }
    }

    /// Studio의 예약된 자동 저장을 바로 끝낸다. 백그라운드로 간 뒤에도 끝날 때까지 실행 시간을 빌린다.
    func flushDraft() {
        guard pageReady else { return }
        let app = UIApplication.shared
        var task = UIBackgroundTaskIdentifier.invalid
        let finish = {
            guard task != .invalid else { return } // 시간이 다 돼 끝낸 뒤 저장도 끝나면 두 번 온다
            app.endBackgroundTask(task)
            task = .invalid
        }
        task = app.beginBackgroundTask(withName: "draft", expirationHandler: finish)
        webView.callAsyncJavaScript("await window.hwpHost.__flushDraft()", arguments: [:], in: nil, in: .page) { [weak self] result in
            if case .failure(let error) = result { self?.log.error("draft flush failed: \(error, privacy: .private)") }
            finish()
        }
    }

    func reloadPage(terminated: Bool) {
        // 처음 여는 것이 아니면(웹 프로세스 종료·포트 변경) 다시 불러온 화면은 빈 상태다. 원본을 바로 다시 넘기지 않고
        // 새 화면이 준비된 뒤 resumeAfterRestart가 정한다.
        if var r = restart {
            // 앞서 다시 불러온 화면이 아직 준비되지 않았다(미뤘거나 편집기를 불러오지 못함): 처음 기록은 두고, 웹 프로세스가 종료됐거나
            // 서버가 다른 포트로 떴으면 그것만 더한다(자동 저장본은 origin별이라 옛 origin을 잃으면 복구본을 못 찾고 원본을 다시 연다).
            r.terminated = r.terminated || terminated
            // 그사이 또 미뤄졌어도 처음 적은 옛 origin을 둔다(loadedOrigin은 불러오지 못한 주소로 이미 바뀌었을 수 있다).
            let old = r.oldOrigin ?? loadedOrigin
            r.oldOrigin = old == server.origin ? nil : old
            restart = r
        } else if !loadedOrigin.isEmpty {
            restart = (lastLoaded, pageReadyAt, terminated, loadedOrigin == server.origin ? nil : loadedOrigin)
        }
        reloadDeferred = false
        pageReady = false
        loadedOrigin = server.origin
        // 남은 서비스 워커·캐시가 있으면 앱을 갱신해도 옛 Studio 코드를 계속 쓴다(2026-10-16 시뮬레이터: 디스크 캐시의 옛 index.html).
        // 로컬 서버라 캐시가 필요 없으므로 열 때마다 지운다(IndexedDB 자동 저장·설정은 그대로). 새 등록은 sync-studio가 막는다.
        let types: Set<String> = [WKWebsiteDataTypeServiceWorkerRegistrations, WKWebsiteDataTypeFetchCache,
                                  WKWebsiteDataTypeDiskCache, WKWebsiteDataTypeMemoryCache]
        webView.configuration.websiteDataStore.removeData(ofTypes: types, modifiedSince: .distantPast) { [weak self] in
            guard let self else { return }
            // 백그라운드에서 웹 프로세스가 죽으면 서버가 멈춘 사이에 여기 온다. 지금 불러오면 연결이 거부되고, 서버가 같은 포트로
            // 돌아와도 startServer는 origin이 같다고 다시 부르지 않아 빈 화면에 갇힌다. 미뤘다고 적어 두면 startServer가 다시 부른다.
            guard self.server.isRunning else { self.reloadDeferred = true; return }
            self.webView.load(URLRequest(url: URL(string: "\(self.server.origin)/index.html")!))
        }
    }

    /// 웹 화면을 다시 불러온 뒤: 이전 화면에서 생긴 Studio 자동 저장본이 있으면 원본을 다시 넘기지 않는다. Studio가 빈 화면에서
    /// 시작할 때 복구 창(기존 기능)을 띄우므로 사용자가 마지막 편집본을 고른다. 복구본이 없을 때만 마지막으로 연 원본을 다시 연다.
    /// 포트가 바뀌면 origin이 달라 이전 주소의 복구본(IndexedDB)은 보이지 않으므로 그 한계를 알린다.
    func resumeAfterRestart(_ r: (doc: Doc?, since: Date, terminated: Bool, oldOrigin: String?)) {
        Task { @MainActor in
            let found = try? await webView.callAsyncJavaScript(
                "return await window.hwpHost.__draftsSince(since)",
                arguments: ["since": r.since.timeIntervalSince1970 * 1000], contentWorld: .page) as? [String: Any]
            let count = (found?["count"] as? NSNumber)?.intValue ?? 0
            var lines: [String] = []
            if r.terminated { lines.append("웹 화면 프로세스가 종료되어 다시 불러왔습니다(메모리 부족 가능).") }
            if let old = r.oldOrigin {
                lines.append("로컬 주소가 \(old)에서 \(server.origin)로 바뀌어 이전 주소의 자동 저장본은 이 화면에서 보이지 않습니다. 앱을 다시 시작해 이전 주소로 열리면 다시 보입니다.")
            }
            if count > 0 {
                let latest = Date(timeIntervalSince1970: ((found?["latest"] as? NSNumber)?.doubleValue ?? 0) / 1000)
                let time = DateFormatter.localizedString(from: latest, dateStyle: .none, timeStyle: .medium)
                lines.append("마지막 자동 저장본(\(time))이 있습니다. 화면의 '문서 복구'에서 복구하세요. 그 시각 뒤의 변경은 들어 있지 않습니다.")
            } else if let doc = r.doc, pending == nil {
                pending = doc
                lines.append("자동 저장본이 없어 마지막으로 연 '\(doc.name)' 원본을 다시 열었습니다. 저장하지 않은 변경이 있었다면 사라졌습니다.")
            }
            deliverPending()
            if r.terminated || r.oldOrigin != nil { showAlert("웹 화면을 다시 불러옴", lines.joined(separator: "\n\n")) }
        }
    }
}
