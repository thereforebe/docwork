// SaveRules 점검(리뷰 R03·R06의 네이티브 쪽 규칙). 실행(Mac):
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
print("SaveRules 점검 통과")

// 인쇄·PDF 공유 파일 이름(2026-11-10).
precondition(SaveRules.pdfFileName(title: "보고서") == "보고서.pdf")
precondition(SaveRules.pdfFileName(title: "a/b\\c:d\n.PDF") == "a_b_c_d_.pdf")
precondition(SaveRules.pdfFileName(title: "  ") == "문서.pdf")
precondition(SaveRules.pdfFileName(title: ".hidden") == "문서.hidden.pdf")
precondition(SaveRules.pdfFileName(title: String(repeating: "가", count: 200)).count == 124)
