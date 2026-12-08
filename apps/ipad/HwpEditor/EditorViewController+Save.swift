// 편집 화면: 저장(1단계: 복사본 저장).
import UIKit
import WebKit
import UniformTypeIdentifiers
import os

extension EditorViewController {
    // MARK: - 저장(1단계: 복사본 저장)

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
    func markSaved(name: String, file: SavedFile, source: URL) {
        let request = openRequest
        saveCount += 1
        let seq = saveCount
        Task { @MainActor in
            defer { Self.removeTemporary(source) }
            do {
                let reply = try await webView.callAsyncJavaScript(
                    "return await window.hwpHost.__notifySaved(name, size, sha256)",
                    arguments: ["name": name, "size": file.size, "sha256": file.sha256],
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
                lastLoaded = Doc(name: name, b64: b64)
            } catch {
                log.error("notifySaved failed: \(String(describing: error), privacy: .private)")
            }
        }
    }
}
