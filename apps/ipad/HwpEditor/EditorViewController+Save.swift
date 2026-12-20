// 편집 화면: 저장(제자리로 연 문서는 원래 파일, 그 밖은 복사본 저장).
import UIKit
import WebKit
import os

extension EditorViewController {
    /// 다음 ⌘S가 쓸 원본: 파일 앱에서 제자리로 연 파일(id = 열기 번호) 또는 선택기로 저장한 파일(id = -저장 순번). 웹이 ⌘S 때 id를 돌려준다.
    /// modified는 마지막으로 읽거나 쓴 때의 수정 시각(선택기로 저장한 파일은 nil).
    /// 지금 화면 문서의 원본은 lastLoaded?.target이다(선택기 저장 뒤에는 저장한 파일, 북마크를 못 만들면 없음).
    struct InPlaceTarget { let id: Int; let bookmark: Data; var modified: Date? }

    // MARK: - 저장

    /// 저장·내보내기는 Studio의 저장 명령(`file:save`·`file:save-as*`)에 맡긴다. 암호 문서의 암호 입력과 보호 해제 확인, 형식 손실 안내,
    /// 취소가 거기 있다. 원시 바이트를 바로 내보내면 그 확인을 우회해 암호 문서가 평문으로 저장된다.
    /// 결과 파일은 웹의 다운로드로 나와 `downloadDidFinish`가 저장 선택기에 넘긴다.
    func requestSave(command id: String) {
        // 여는 중에 저장하면 어느 문서의 바이트·이름인지 어긋날 수 있다.
        guard delivering == 0, pending == nil else { return showAlert("문서를 여는 중입니다", "열기가 끝난 뒤 다시 저장하세요.") }
        guard !requestingSave else { return }
        requestingSave = true
        Task { @MainActor in
            defer { requestingSave = false }
            do {
                let ran = try await webView.callAsyncJavaScript(
                    "return window.hwpHost.__command(id)", arguments: ["id": id], contentWorld: .page) as? Bool
                if ran != true { showAlert("저장할 수 없습니다", "편집 화면이 아직 준비되지 않았습니다.") }
            } catch {
                showAlert("저장하지 못했습니다", "\(error)")
            }
        }
    }

    /// ⌘S로 원래 파일에 쓴다. false면 Studio가 다운로드 저장(내보내기 창)으로 넘어가고 문서는 미저장으로 남는다: 다른 문서로 바뀐 뒤 온
    /// 요청, 연 뒤 다른 곳에서 바뀐 파일에서 '다른 곳에 저장…'을 고름, 쓰기 실패(NAS 연결 끊김 등). 실패 알림은 띄우지 않는다(내보내기 창과 겹침).
    func saveInPlace(id: Int, b64: String) async -> Bool {
        guard let target = lastLoaded?.target, target.id == id, let data = Data(base64Encoded: b64) else { noteInPlaceSave("mismatch"); return false }
        noteInPlaceSave("running")
        let request = openRequest
        saveCount += 1
        let seq = saveCount
        let bookmark = target.bookmark
        let read = await Task.detached(priority: .userInitiated) { Result { try Self.inPlaceFile(bookmark, writing: false) { try Self.modificationDate($0) } } }.value
        if case .failure(let error) = read, error is SaveRules.Timeout { noteInPlaceSave("timeout"); return false } // 쓰기에서 한 번 더 기다리지 않는다
        let now = try? read.get()
        if SaveRules.changedOnDisk(opened: target.modified, now: now), !(await confirmOverwrite()) { noteInPlaceSave("declined"); return false }
        do {
            try await Task.detached(priority: .userInitiated) {
                try Self.inPlaceFile(bookmark, writing: true) { url in
                    try data.write(to: url, options: .atomic)
                    let modified = try? Self.modificationDate(url)
                    // 시간 초과 뒤 늦게 끝난 쓰기도 기록해야 다음 ⌘S의 변경 확인이 앱 자신의 쓰기에 뜨지 않는다.
                    Task { @MainActor in self.noteWritten(id: id, modified: modified) }
                }
            }.value
            noteInPlaceSave("saved")
            guard lastLoaded?.target?.id == id else { return true } // 쓰는 사이 다른 문서를 열었음
            // 복구 기준(웹 화면이 죽으면 다시 여는 원본)도 쓴 바이트로. markSaved와 같은 순번·문서 확인
            if request == openRequest, delivering == 0, pending == nil, seq > adoptedSave, let doc = lastLoaded {
                adoptedSave = seq
                lastLoaded = Doc(name: doc.name, b64: b64, target: doc.target)
            }
            return true
        } catch {
            log.error("save in place failed: \(String(describing: error), privacy: .private)")
            let ns = error as NSError
            noteInPlaceSave(error is SaveRules.Timeout ? "timeout" : "failed \(ns.domain) \(ns.code)")
            return false
        }
    }

    /// 원본에 쓴 뒤의 수정 시각을 그 문서의 기준으로 삼는다. 시간 초과(내보내기로 넘어감) 뒤에 끝난 쓰기면 진단에 saved late로 남긴다.
    func noteWritten(id: Int, modified: Date?) {
        if lastLoaded?.target?.id == id { lastLoaded?.target?.modified = modified }
        if lastInPlaceSave?["result"] == "timeout" { noteInPlaceSave("saved late") }
    }

    /// 진단 파일에 남길 마지막 원본 저장 결과(saved·saved late·running·mismatch·declined·timeout·failed <오류 도메인> <코드>). 문서 이름·경로는 넣지 않는다.
    func noteInPlaceSave(_ result: String) {
        lastInPlaceSave = ["result": result, "time": ISO8601DateFormatter().string(from: Date())]
    }

    /// 북마크가 가리키는 원본을 보안 범위·파일 조정 안에서 읽거나 바꾼다. 백그라운드에서 부른다.
    /// 연결이 끊긴 NAS 등에서 조정이 inPlaceTimeout 안에 끝나지 않으면 조정을 취소하고 SaveRules.Timeout을 던진다(웹은 내보내기 창으로 넘어감).
    nonisolated static func inPlaceFile<T>(_ bookmark: Data, writing: Bool, _ body: @escaping (URL) throws -> T) throws -> T {
        let coordinator = NSFileCoordinator()
        return try SaveRules.withDeadline(inPlaceTimeout, onTimeout: { coordinator.cancel() }) {
            var stale = false
            let url = try URL(resolvingBookmarkData: bookmark, bookmarkDataIsStale: &stale)
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            var coordinationError: NSError?
            var result: Result<T, Error> = .failure(CocoaError(.fileWriteUnknown))
            if writing {
                coordinator.coordinate(writingItemAt: url, options: .forReplacing, error: &coordinationError) { coordinated in result = Result { try body(coordinated) } }
            } else {
                coordinator.coordinate(readingItemAt: url, options: [], error: &coordinationError) { coordinated in result = Result { try body(coordinated) } }
            }
            if let coordinationError { throw coordinationError }
            return try result.get()
        }
    }
    /// shortcut: 15초로 고정, 느린 SMB에서 정상 저장이 끊기면(진단 lastInPlaceSave의 timeout) 늘린다.
    nonisolated static let inPlaceTimeout: TimeInterval = 15

    /// 연 뒤 다른 곳에서 바뀐 원본: 덮어쓸지 묻는다(macOS와 같은 두 단추). 알림창이 닫힌 뒤 답하므로 '다른 곳에 저장…'이면
    /// 이어서 내보내기 창이 뜬다. 다른 창이 떠 있으면 묻지 않고 덮어쓰지 않는다.
    func confirmOverwrite() async -> Bool {
        guard presentedViewController == nil else { return false }
        return await withCheckedContinuation { done in
            let alert = UIAlertController(title: "다른 곳에서 바뀐 파일입니다",
                                          message: "연 뒤 다른 앱이나 기기에서 바뀌었습니다. 덮어쓰면 그 변경이 사라집니다. 다른 곳에 저장하면 둘 다 남습니다.",
                                          preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "덮어쓰기", style: .destructive) { _ in done.resume(returning: true) })
            alert.addAction(UIAlertAction(title: "다른 곳에 저장…", style: .cancel) { _ in done.resume(returning: false) })
            present(alert, animated: true)
        }
    }

    func presentExporter(for url: URL, saved: SavedFile?) {
        // 선택기나 알림창이 이미 떠 있으면 이 파일은 저장할 수 없다(덮어쓰면 앞 파일의 임시 폴더가 남고 앞 선택기가 문서 열기로 빠진다).
        guard exportPicker == nil, presentedViewController == nil else {
            Self.removeTemporary(url)
            return showAlert("저장하지 못했습니다", "다른 창이 열려 있습니다. 닫은 뒤 다시 저장하세요.")
        }
        let picker = UIDocumentPickerViewController(forExporting: [url], asCopy: true)
        picker.delegate = self
        exportPicker = (picker, url, saved)
        present(picker, animated: true)
    }

    /// 임시 저장 파일(과 그것을 담은 임시 폴더)을 지운다. 선택기는 asCopy라 선택한 순간 복사가 끝나 있다.
    nonisolated static func removeTemporary(_ url: URL) {
        let dir = url.deletingLastPathComponent()
        let temp = FileManager.default.temporaryDirectory
        guard dir.deletingLastPathComponent().standardizedFileURL.path == temp.standardizedFileURL.path else { return } // 우리가 만든 UUID 폴더만
        try? FileManager.default.removeItem(at: dir)
    }

    nonisolated static func fingerprint(of url: URL) throws -> SavedFile {
        SaveRules.fingerprint(of: try Data(contentsOf: url, options: .mappedIfSafe))
    }

    /// 사용자가 선택기에서 실제로 저장한 뒤에만 Studio에 알린다(내보낸 바이트만으로는 하지 않음). 취소하면 아무것도 하지 않아
    /// 미저장 상태·복구본이 남는다. Studio가 그 바이트를 만든 순간의 문서와 맞다고 답하면 저장한 파일을 이 문서의 새 복구 기준
    /// (웹 화면이 죽었을 때 다시 여는 원본)으로 삼는다. 다른 문서를 연 뒤였거나 알 수 없는 저장이면 복구 기준을 바꾸지 않는다.
    /// 저장한 파일(destination)의 북마크를 만들 수 있으면 그 파일을 다음 ⌘S의 원본으로 Studio에 붙인다(macOS의 저장 대화상자와 같게).
    /// 못 만들면 다음 ⌘S도 선택기로 간다.
    func markSaved(name: String, file: SavedFile, source: URL, destination: URL) {
        let request = openRequest
        rememberName(name)
        saveCount += 1
        let seq = saveCount
        Task { @MainActor in
            defer { Self.removeTemporary(source) }
            do {
                let bookmark = await Task.detached(priority: .userInitiated) { Self.bookmark(of: destination) }.value
                // 재실행 뒤에도 최근 문서로 다시 열어 ⌘S가 그 파일에 쓰게 한다(원본 연결 lastLoaded는 실행 안에서만 남음).
                if let bookmark { rememberRecent(name: name, bookmark: bookmark) }
                // modified는 비워 둔다: 선택기 복사 뒤 공급자(iCloud 등)가 수정 시각을 늦게 바꾸면 첫 ⌘S가 '다른 곳에서 바뀐 파일'을 묻는다.
                // shortcut: 저장 직후 첫 ⌘S는 바깥 변경을 확인하지 않음, 공급자가 시각을 안정되게 주는 것을 확인하면 읽은 시각을 넣는다.
                // 번호는 열기 번호(openRequest, 1부터)와 겹치지 않게 -seq. 겹치면 복구 기준이 아직 앞 파일일 때 ⌘S가 앞 파일에 썼다.
                let target = bookmark.map { InPlaceTarget(id: -seq, bookmark: $0, modified: nil) }
                let reply = try await webView.callAsyncJavaScript(
                    "return await window.hwpHost.__notifySaved(name, size, sha256, id)",
                    arguments: ["name": name, "size": file.size, "sha256": file.sha256, "id": target.map { $0.id as Any } ?? NSNull()],
                    contentWorld: .page) as? [String: Any]
                guard SaveRules.adoptsAsRecoveryBaseline(reply: reply) else {
                    log.info("save not applied: \(reply?["reason"] as? String ?? "?", privacy: .public)")
                    return
                }
                let b64 = try await Task.detached(priority: .userInitiated) { try Data(contentsOf: source, options: .mappedIfSafe).base64EncodedString() }.value
                // 파일을 읽는 사이 다른 문서를 열었으면 그 문서의 복구 기준을 덮지 않는다.
                guard request == openRequest, delivering == 0, pending == nil else { return log.info("save baseline skipped: another document opened") }
                guard seq > adoptedSave else { return log.info("save baseline skipped: a later save already applied") }
                adoptedSave = seq
                lastLoaded = Doc(name: name, b64: b64, target: target)
            } catch {
                log.error("notifySaved failed: \(String(describing: error), privacy: .private)")
            }
        }
    }

    /// 내보내기 선택기가 저장한 파일의 북마크(보안 범위 안에서 만든다). 백그라운드에서 부른다.
    nonisolated static func bookmark(of url: URL) -> Data? {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        return try? url.bookmarkData()
    }
}
