// 저장 계약의 순수 규칙. EditorViewController가 쓰고 Checks/saverules/main.swift가 시험한다.
import CryptoKit
import Foundation

enum SaveRules {
    /// 사용자가 저장 선택기에서 실제로 저장한 파일 바이트의 식별. Studio가 저장 바이트를 만든 순간의 문서·수정 세대를 이것으로 찾는다.
    /// SHA-256은 소문자 16진수(Studio의 `crypto.subtle` 결과와 같은 표기).
    struct Fingerprint: Equatable {
        let size: Int
        let sha256: String
    }

    static func fingerprint(of data: Data) -> Fingerprint {
        Fingerprint(size: data.count, sha256: SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined())
    }

    /// Studio의 저장 확인 응답(`{matched, clean, reason}`)으로 복구 기준(웹 화면이 죽으면 다시 여는 원본)을 저장한 파일로 바꿀지 정한다.
    /// Studio가 그 바이트를 만든 순간의 문서와 맞다고(`matched`) 답했을 때만 바꾼다. 저장 뒤 변경이 있어도(`clean == false`) 저장한
    /// 파일은 그 문서의 유효한 기준이고 그 뒤 편집은 자동 저장 복구본이 지킨다. 응답이 없거나 다른 문서·알 수 없는 저장이면 바꾸지 않는다
    /// (저장 취소·실패는 애초에 응답을 받지 않는다).
    static func adoptsAsRecoveryBaseline(reply: [String: Any]?) -> Bool {
        reply?["matched"] as? Bool == true
    }

    /// 원래 파일에 저장하기 전: 연(마지막으로 쓴) 뒤 다른 곳에서 바뀌었는지. 두 수정 시각이 다 있고 다를 때만 true
    /// (시각을 못 읽었거나 파일이 지워졌으면 묻지 않고 쓴다).
    static func changedOnDisk(opened: Date?, now: Date?) -> Bool {
        guard let opened, let now else { return false }
        return opened != now
    }

    /// 최근 문서가 "복사해서 열기"로 받은 사본(앱 홈 안 Inbox: `Documents/Inbox/`, `tmp/<번들 ID>-Inbox/`)인지. 사본은 원래 파일이 아니므로
    /// ⌘S의 저장 대상으로 두지 않는다. 파일 앱의 '나의 iPad › HwpEditor'(앱 Documents, UIFileSharingEnabled)에 둔 원본은 사본이 아니다.
    /// 두 경로는 심볼릭 링크를 푼 표기(/private/var와 /var를 같게)로 넘긴다.
    static func isAppCopy(path: String, appHome: String) -> Bool {
        let home = appHome.hasSuffix("/") ? appHome : appHome + "/"
        guard path.hasPrefix(home) else { return false }
        let folders = path.dropFirst(home.count).split(separator: "/").dropLast()
        return folders.contains { $0 == "Inbox" || $0.hasSuffix("-Inbox") }
    }

    struct Timeout: Error {}

    /// work를 다른 스레드에서 돌리고 seconds 안에 끝나지 않으면 onTimeout을 부른 뒤 Timeout을 던진다.
    /// 연결이 끊긴 NAS의 파일 조정처럼 끝나지 않는 작업이 저장 응답을 막지 않게 한다(멈춘 work는 그대로 남을 수 있다).
    static func withDeadline<T>(_ seconds: TimeInterval, onTimeout: () -> Void, _ work: @escaping () throws -> T) throws -> T {
        let done = DispatchSemaphore(value: 0)
        var result: Result<T, Error>?
        DispatchQueue.global(qos: .userInitiated).async { result = Result(catching: work); done.signal() }
        guard done.wait(timeout: .now() + seconds) == .success, let result else { onTimeout(); throw Timeout() }
        return try result.get()
    }

    /// 진단 파일에 적을 웹 오류 문구에서 문서 이름을 가린다(확장자를 뺀 이름, URL로 적힌 이름 포함).
    static func hidingName(_ name: String, in text: String) -> String {
        hidingNames([name], in: text)
    }

    /// 여러 문서 이름을 한꺼번에 가린다(열다 실패한 문서·앞서 연 문서의 이름이 오류 문구에 남지 않게).
    /// 긴 표기부터 바꿔, 한 이름이 다른 이름의 일부(`회의록` ⊂ `회의록 사본.hwp`)를 먼저 바꿔 나머지가 드러나는 일을 막는다.
    static func hidingNames(_ names: [String], in text: String) -> String {
        let spellings: [String] = names.flatMap { [$0, ($0 as NSString).deletingPathExtension] }
        let forms = Set(spellings.filter { $0.count > 1 }).sorted { (a: String, b: String) in a.count != b.count ? a.count > b.count : a < b }
        func mask(_ text: String) -> String { forms.reduce(text) { $0.replacingOccurrences(of: $1, with: "<문서>") } }
        return mask(decodingPercentRuns(mask(text))) // 이름 자체에 %XX가 든 경우는 풀기 전에 가린다
    }

    /// URL에 실린 이름은 인코딩 규칙(encodeURIComponent, 브라우저 경로)마다 표기가 달라 풀어서 찾는다.
    /// 연속한 %XX 묶음만 풀므로 홀로 있는 %나 UTF-8이 아닌 묶음은 그대로 남는다.
    private static func decodingPercentRuns(_ text: String) -> String {
        let result = NSMutableString(string: text)
        let runs = try! NSRegularExpression(pattern: "(?:%[0-9A-Fa-f]{2})+")
        for run in runs.matches(in: text, range: NSRange(location: 0, length: result.length)).reversed() {
            if let plain = result.substring(with: run.range).removingPercentEncoding {
                result.replaceCharacters(in: run.range, with: plain)
            }
        }
        return result as String
    }

    /// 인쇄·PDF 공유 파일 이름(Studio 인쇄 화면 제목). 경로 구분·제어 문자는 '_'로 바꾸고, 비거나 점으로 시작하면 '문서'를 앞에 붙인다.
    static func pdfFileName(title: String) -> String {
        let bad = CharacterSet(charactersIn: "/\\:").union(.controlCharacters)
        var name = String(String.UnicodeScalarView(title.unicodeScalars.map { bad.contains($0) ? "_" : $0 }))
            .trimmingCharacters(in: .whitespacesAndNewlines)
        if name.lowercased().hasSuffix(".pdf") { name.removeLast(4) }
        if name.isEmpty || name.hasPrefix(".") { name = "문서" + name }
        return String(name.prefix(120)) + ".pdf"
    }
}
