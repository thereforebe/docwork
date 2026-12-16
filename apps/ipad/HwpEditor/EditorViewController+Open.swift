// 편집 화면: 문서 열기와 최근 문서(기기 파일 위치).
import UIKit
import WebKit
import UniformTypeIdentifiers
import os

extension EditorViewController {
    // MARK: - 문서 열기

    @objc func openDocument() {
        let types = ["hwp", "hwpx"].compactMap { UTType(filenameExtension: $0) }
        let picker = UIDocumentPickerViewController(forOpeningContentTypes: types.isEmpty ? [.data] : types, asCopy: false)
        picker.delegate = self
        present(picker, animated: true)
    }

    /// 파일 앱·다른 앱에서 넘어온 문서를 연다(보안 범위 URL, NAS·iCloud는 파일 조정으로 읽음).
    /// 읽기·base64 변환은 NAS·iCloud에서 오래 걸릴 수 있어 메인 스레드 밖에서 하고, 그 사이 다른 문서를 고르면 늦은 결과는 버린다.
    /// inPlace: 원래 파일을 연 것(사본이 아님). 북마크가 있으면 그 파일을 ⌘S의 저장 대상으로 둔다(샘플은 북마크가 없음).
    func open(url: URL, inPlace: Bool = true) {
        openRequest += 1
        let request = openRequest
        let name = url.lastPathComponent
        var delay: TimeInterval = 0
        #if DEBUG
        if request == 1 { delay = Self.firstOpenDelay }
        #endif
        DispatchQueue.global(qos: .userInitiated).async {
            let result = Self.readDocument(at: url, delay: delay)
            DispatchQueue.main.async { [weak self] in
                guard let self, request == self.openRequest else { return }
                switch result {
                case .success(let (b64, bookmark, modified)):
                    if let bookmark { self.rememberRecent(name: name, bookmark: bookmark) }
                    let target = inPlace ? bookmark.map { InPlaceTarget(id: request, bookmark: $0, modified: modified) } : nil
                    self.pending = Doc(name: name, b64: b64, target: target)
                    self.deliverPending()
                case .failure(let error):
                    self.showAlert("문서를 열 수 없습니다", "\(name)\n\(error.localizedDescription)")
                }
            }
        }
    }

    #if DEBUG
    /// UI 시험용(-HWPFirstOpenDelay <초>): 첫 열기의 파일 읽기를 늦춰 느린 파일 공급자를 흉내 낸다.
    static let firstOpenDelay = UserDefaults.standard.double(forKey: "HWPFirstOpenDelay")
    #endif

    /// 보안 범위 권한은 읽기가 끝날 때까지 유지하고 성공·실패 모두 해제한다. 백그라운드 스레드에서 부른다.
    /// 앱 번들 밖 파일이면 최근 문서 재열기용 북마크도 권한이 살아 있는 동안 만든다(실패하면 nil, 열기는 계속).
    /// 수정 시각은 바이트보다 먼저 읽는다(읽는 사이 바뀌면 저장 때 알아챈다).
    nonisolated static func readDocument(at url: URL, delay: TimeInterval) -> Result<(String, Data?, Date?), Error> {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        if delay > 0 { Thread.sleep(forTimeInterval: delay) }
        var coordinationError: NSError?
        var result: Result<(Data, Date?), Error> = .failure(CocoaError(.fileReadUnknown))
        NSFileCoordinator().coordinate(readingItemAt: url, options: [], error: &coordinationError) { readURL in
            let modified = try? modificationDate(readURL)
            result = Result { (try Data(contentsOf: readURL), modified) }
        }
        if let coordinationError { return .failure(coordinationError) }
        let inBundle = url.standardizedFileURL.path.hasPrefix(Bundle.main.bundleURL.standardizedFileURL.path + "/")
        let bookmark = inBundle ? nil : try? url.bookmarkData()
        return result.map { ($0.0.base64EncodedString(), bookmark, $0.1) }
    }

    nonisolated static func modificationDate(_ url: URL) throws -> Date? {
        try url.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate
    }

    // MARK: - 최근 문서(기기 파일 위치)

    /// Studio의 최근 문서 목록은 파일 핸들 없이 이름만 기억한다(WKWebView에 파일 시스템 API가 없음). 같은 이름으로
    /// 연 파일의 북마크를 앱 설정에 두고, Studio가 그 이름을 다시 열려 하면 북마크로 찾아 연다. Studio도 핸들 없는 항목은 이름으로
    /// 중복을 거르므로 같은 키를 쓴다(이름이 같은 다른 파일은 나중에 연 것이 남는다).
    static let recentKey = "recentDocumentBookmarks"
    static let recentLimit = 30
    var recentBookmarks: [(name: String, bookmark: Data)] {
        get {
            (UserDefaults.standard.array(forKey: Self.recentKey) as? [[String: Any]] ?? []).compactMap {
                guard let name = $0["name"] as? String, let data = $0["bookmark"] as? Data else { return nil }
                return (name, data)
            }
        }
        set {
            UserDefaults.standard.set(newValue.prefix(Self.recentLimit).map { ["name": $0.name, "bookmark": $0.bookmark] }, forKey: Self.recentKey)
            publishRecentNames()
        }
    }

    func rememberRecent(name: String, bookmark: Data) {
        recentBookmarks = [(name, bookmark)] + recentBookmarks.filter { $0.name != name }
    }

    /// 웹이 이름만 보고 재열기를 네이티브에 맡길지 정하도록 기억한 이름을 알린다.
    func publishRecentNames() {
        guard pageReady else { return }
        // 시작 화면에 보일 위치는 북마크가 가리키는 폴더 이름이다(옮겨진 파일은 빈 칸). 북마크 해석은 기기 안 정보만 읽는다.
        // shortcut: 해석을 페이지 준비·목록 변경 때마다 30개까지 메인 스레드에서 한다. 느린 파일 공급자가 문제 되면 백그라운드로 옮긴다.
        let items: [[String: String]] = recentBookmarks.map { entry in
            var stale = false
            let url = try? URL(resolvingBookmarkData: entry.bookmark, options: [.withoutUI, .withoutMounting], bookmarkDataIsStale: &stale)
            return ["name": entry.name, "where": url?.deletingLastPathComponent().lastPathComponent ?? ""]
        }
        webView.callAsyncJavaScript("window.hwpHost.__setRecentNames(names, items)",
                                   arguments: ["names": recentBookmarks.map(\.name), "items": items],
                                   in: nil, in: .page, completionHandler: nil)
    }

    func reopenRecent(name: String) {
        guard let entry = recentBookmarks.first(where: { $0.name == name }) else { return openDocument() }
        var stale = false
        guard let url = try? URL(resolvingBookmarkData: entry.bookmark, bookmarkDataIsStale: &stale) else {
            recentBookmarks = recentBookmarks.filter { $0.name != name }
            showAlert("최근 문서를 열 수 없습니다", "\(name)\n파일이 옮겨졌거나 지워졌습니다. 열기에서 다시 선택하세요.")
            return
        }
        // 오래된 북마크는 open(url:)의 읽기 성공 때 새 북마크로 바뀐다.
        let appHome = URL(fileURLWithPath: NSHomeDirectory()).resolvingSymlinksInPath().path
        open(url: url, inPlace: !SaveRules.isAppCopy(path: url.resolvingSymlinksInPath().path, appHome: appHome))
    }

    func samplesMenu() -> UIMenu {
        let dir = Bundle.main.resourceURL!.appendingPathComponent("web/studio/samples")
        let files = ((try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil)) ?? [])
            .filter { ["hwp", "hwpx"].contains($0.pathExtension.lowercased()) }
            .sorted { $0.lastPathComponent < $1.lastPathComponent }
        return UIMenu(children: files.map { file in
            UIAction(title: file.lastPathComponent) { [weak self] _ in self?.open(url: file) }
        })
    }

    /// 웹이 실제로 문서를 연 뒤에야 결과가 온다. 성공한 문서만 재열기 원본으로 확정한다(취소·손상 파일이면 이전 문서 유지).
    func deliverPending() {
        guard pageReady, let doc = pending else { return }
        pending = nil
        rememberName(doc.name) // 열기가 실패하면 제목 메시지가 오지 않으므로 웹에 넘기기 전에 적는다
        delivering += 1
        Task { @MainActor in
            defer { delivering -= 1 }
            do {
                let reply = try await webView.callAsyncJavaScript(
                    "return await window.hwpHost.__deliver(name, b64, id)",
                    arguments: ["name": doc.name, "b64": doc.b64, "id": doc.target.map { $0.id as Any } ?? NSNull()],
                    contentWorld: .page) as? [String: Any]
                if reply?["ok"] as? Bool == true {
                    lastLoaded = doc
                } else if reply?["cancelled"] as? Bool != true {
                    // 실패 안내는 웹(host.js)이 화면에 띄운다. 미저장 확인에서 취소한 것은 알리지 않는다.
                    log.error("open failed: \(reply?["message"] as? String ?? "?", privacy: .private)")
                }
            } catch {
                showAlert("문서를 넘기지 못했습니다", "\(error)")
            }
        }
    }
}
