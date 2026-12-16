// SaveRules 점검(네이티브 쪽 저장 규칙). 실행(Mac):
//   swiftc HwpEditor/SaveRules.swift Checks/saverules/main.swift -o /tmp/saverules && /tmp/saverules
import Foundation

// SHA-256 표준 시험 벡터(Studio의 crypto.subtle.digest 결과와 같은 소문자 16진수여야 한다).
precondition(SaveRules.fingerprint(of: Data("abc".utf8)) == SaveRules.Fingerprint(
    size: 3, sha256: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"))
precondition(SaveRules.fingerprint(of: Data()) == SaveRules.Fingerprint(
    size: 0, sha256: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"))
let korean = Data("한글 문서".utf8)
precondition(SaveRules.fingerprint(of: korean).size == korean.count) // 글자 수가 아니라 바이트 수

// 복구 기준: Studio가 같은 문서의 저장으로 확인했을 때만 바꾼다.
precondition(SaveRules.adoptsAsRecoveryBaseline(reply: ["matched": true, "clean": true, "reason": NSNull()]))
precondition(SaveRules.adoptsAsRecoveryBaseline(reply: ["matched": true, "clean": false, "reason": "edited-after-save"])) // 저장 뒤 편집이 있어도 저장한 파일이 기준
precondition(!SaveRules.adoptsAsRecoveryBaseline(reply: ["matched": false, "clean": false, "reason": "document-changed"])) // 다른 문서를 연 뒤
precondition(!SaveRules.adoptsAsRecoveryBaseline(reply: ["matched": false, "clean": false, "reason": "unknown-save"]))
precondition(!SaveRules.adoptsAsRecoveryBaseline(reply: [:]))
precondition(!SaveRules.adoptsAsRecoveryBaseline(reply: nil)) // 응답을 못 받음(스크립트 오류 등)
precondition(!SaveRules.adoptsAsRecoveryBaseline(reply: ["matched": "true"])) // 형식이 다르면 믿지 않는다
// 원래 파일에 저장 전 변경 확인: 두 시각이 다 있고 다를 때만 묻는다.
let opened = Date(timeIntervalSince1970: 1_000)
precondition(!SaveRules.changedOnDisk(opened: opened, now: opened))
precondition(SaveRules.changedOnDisk(opened: opened, now: opened.addingTimeInterval(1)))
precondition(!SaveRules.changedOnDisk(opened: nil, now: opened)) // 연 때 시각을 못 읽음
precondition(!SaveRules.changedOnDisk(opened: opened, now: nil)) // 지워졌거나 시각을 못 읽음
// 원본 조정이 멈추면 기다리지 않는다: 시간 안에 끝난 값은 그대로, 넘으면 onTimeout을 부르고 Timeout.
var timedOut = false
precondition((try? SaveRules.withDeadline(1, onTimeout: { timedOut = true }) { 7 }) == 7 && !timedOut)
let started = Date()
do { _ = try SaveRules.withDeadline(0.2, onTimeout: { timedOut = true }) { Thread.sleep(forTimeInterval: 5); return 1 }; preconditionFailure("시간 초과여야 함") }
catch { precondition(error is SaveRules.Timeout && timedOut && Date().timeIntervalSince(started) < 2) }
do { _ = try SaveRules.withDeadline(1, onTimeout: {}) { throw CocoaError(.fileWriteNoPermission) } as Int; preconditionFailure("오류가 전달돼야 함") }
catch { precondition((error as? CocoaError)?.code == .fileWriteNoPermission) } // 쓰기 오류는 시간 초과로 바뀌지 않는다

// 최근 문서 재열기: 앱 폴더 안 사본은 원래 파일 저장 대상이 아니다.
let home = "/var/mobile/Containers/Data/Application/A1"
precondition(SaveRules.isAppCopy(path: home + "/Documents/Inbox/보고서.hwp", appHome: home))
precondition(SaveRules.isAppCopy(path: home + "/tmp/kr.docwork-Inbox/a.hwpx", appHome: home + "/"))
precondition(!SaveRules.isAppCopy(path: "/var/mobile/Library/Mobile Documents/com~apple~CloudDocs/a.hwp", appHome: home))
precondition(!SaveRules.isAppCopy(path: home + "2/Documents/Inbox/a.hwp", appHome: home)) // 이름이 겹치는 다른 앱 폴더
precondition(!SaveRules.isAppCopy(path: home + "/Documents/a.hwp", appHome: home)) // 파일 앱 '나의 iPad › HwpEditor'의 원본
precondition(!SaveRules.isAppCopy(path: home + "/Documents/Inbox.hwp", appHome: home)) // 이름이 Inbox인 파일은 폴더가 아니다

print("SaveRules 점검 통과")

// 진단 파일의 웹 오류 문구에서 문서 이름을 가린다.
precondition(SaveRules.hidingName("회의록.hwp", in: "열지 못함: 회의록.hwp") == "열지 못함: <문서>")
precondition(SaveRules.hidingName("회의록.hwp", in: "CSP /%ED%9A%8C%EC%9D%98%EB%A1%9D.hwp 회의록 사본") == "CSP /<문서> <문서> 사본")
precondition(SaveRules.hidingName("회의록.hwp", in: "회의록.hwp".decomposedStringWithCanonicalMapping) == "<문서>") // 파일 시스템의 풀어 쓴 한글
precondition(SaveRules.hidingName("a.hwp", in: "a is not a function") == "a is not a function") // 한 글자 이름이 문구를 망가뜨리지 않는다
precondition(SaveRules.hidingName("", in: "x") == "x")
// 열다 실패한 문서(제목 메시지가 오지 않아 currentName은 이전 이름)와 앞서 연 문서의 이름도 함께 가린다.
precondition(SaveRules.hidingNames(["회의록.hwp", "새 문서"], in: "열지 못함: 회의록.hwp") == "열지 못함: <문서>")
precondition(SaveRules.hidingNames(["가안.hwp", "나안.hwpx", "나안.hwpx"], in: "가안 오류, %EB%82%98%EC%95%88.hwpx 오류") == "<문서> 오류, <문서> 오류")
// 한 이름이 다른 이름의 일부여도 긴 이름을 먼저 가려 나머지가 드러나지 않는다(입력 순서와 무관).
precondition(SaveRules.hidingNames(["회의록.hwp", "회의록 사본.hwp"], in: "회의록 사본.hwp 저장 실패") == "<문서> 저장 실패")
precondition(SaveRules.hidingNames([], in: "x") == "x")
// 브라우저 URL 경로는 [ ] , & 등을 인코딩하지 않는다(encodeURIComponent와 다른 표기). 어떤 표기든 풀어서 찾는다.
precondition(SaveRules.hidingNames(["[최종] 회의록, 1차&2.hwp"], in: "CSP /studio/[%EC%B5%9C%EC%A2%85]%20%ED%9A%8C%EC%9D%98%EB%A1%9D,%201%EC%B0%A8&2.hwp") == "CSP /studio/<문서>")
precondition(SaveRules.hidingNames(["회의록.hwp"], in: "100% /%ED%9A%8C%EC%9D%98%EB%A1%9D.hwp %ZZ") == "100% /<문서> %ZZ") // 홀로 있는 %는 그대로
precondition(SaveRules.hidingNames(["보고서%20최종.hwp"], in: "open failed: 보고서%20최종.hwp") == "open failed: <문서>") // 이름 자체에 %XX가 있으면 풀기 전에 가린다

// 인쇄·PDF 공유 파일 이름.
precondition(SaveRules.pdfFileName(title: "보고서") == "보고서.pdf")
precondition(SaveRules.pdfFileName(title: "a/b\\c:d\n.PDF") == "a_b_c_d_.pdf")
precondition(SaveRules.pdfFileName(title: "  ") == "문서.pdf")
precondition(SaveRules.pdfFileName(title: ".hidden") == "문서.hidden.pdf")
precondition(SaveRules.pdfFileName(title: String(repeating: "가", count: 200)).count == 124)
