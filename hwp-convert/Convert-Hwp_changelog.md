# Convert-Hwp.ps1 변경 내역

## 2026-12-11 — 임시 결과 입력 제외·중복 검사 정리

- 폴더 탐색에서 이 스크립트의 임시 결과(`.convert-hwp-<GUID 32자리>.<확장자>`)를 입력으로 받지 않는다. 같은 접두어라도 이 형식이 아닌 사용자 파일은 종전처럼 변환한다. 강제 종료로 남은 Hwp2Hwpx 임시 `.hwpx`를 다음 Hwpx2Pdf 실행이 변환하던 문제. 파일을 직접 지정하면 종전처럼 받는다.
- 뮤텍스를 처음 얻을 때 같은 문서의 암호화 사전 검사를 한 번 더 하던 중복 블록을 지웠다. 검사는 뮤텍스 앞에서 한 번 한다.
- 검증: Linux 클라우드에서 수정만 함. PowerShell 문법은 CI `PowerShell syntax` 단계로만 확인(PR #20 통과), COM 대역 회귀(`verification/Regression.ps1`)는 Windows에서 돌리지 않음.

## 2026-09-26 — 폴더 재정리

- Convert-Hwp.ps1과 보안 모듈 등록 스크립트를 저장소 루트에서 `hwp-convert/`로, 검증 도구(구 `review-convert-hwp/`)를 `hwp-convert/verification/`으로 옮겼다. 아래 기록의 경로는 새 위치로 고쳤다.
- 검증 스크립트의 실행 결과와 증거 폴더(회귀 결과, 콘솔 캡처, security-* 증거 등)는 `output/hwp-convert/`(git 제외)에 저장한다. 실행 로직 변경 없음.

## 2026-09-13 — 변환 성공 후 원본 삭제 옵션

- -DeleteSource 선택 옵션 추가. 기본 동작은 원본 보존이며 세 변환 모드 모두 지원한다.
- SaveAs 성공, 임시 결과 존재·크기 확인, 문서 Clear 성공, 최종 경로 반영을 마친 파일만 삭제한다. 최종 결과 존재·크기는 삭제 직전에 다시 확인한다.
- 옵션 사용 시 변환 전후 원본의 SHA256을 비교한다. 내용이 바뀌거나 읽을 수 없으면 원본을 삭제하지 않고 오류로 보고한다.
- 기존 결과 Skip(저장 중 발생한 경쟁 포함), 변환 실패, Clear 실패에서는 원본을 보존한다. Overwrite가 성공하면 원본 삭제가 가능하다.
- 원본 삭제에 별도 ShouldProcess를 적용했다. WhatIf는 조건부 삭제 계획만 표시하고, Confirm 거절 시 원본을 보존한다. 삭제는 휴지통을 거치지 않는다.
- 원본 삭제 실패는 Converted 집계를 유지하면서 Errors를 증가시키고 종료 코드 1로 보고한다. DeletedSource 결과 필드와 DELETE-SOURCE 로그를 추가했다.
- 검증: COM 대역을 사용하는 hwp-convert/verification/Regression.ps1에서 Windows PowerShell 5.1 및 PowerShell 7 각각 30개 통과. 세 모드, 대괄호 경로, 기본 보존, WhatIf, Skip, Open/SaveAs/빈 결과/Clear 실패, 원본 변경, 읽기 전용 삭제 실패, Overwrite, 삭제 승인 거절을 검사했다.
- 실제 사용자 문서를 변환하거나 삭제하지 않았다. 수정한 ps1 파일은 UTF-8 with BOM으로 저장했다.
- 기존 검증 한계는 유지된다. 결과 존재·크기 검사는 문서 내용이나 레이아웃의 변환 품질 검증은 아니다. 해시 검사와 삭제 사이의 외부 변경을 원자적으로 차단하는 기능은 없다.


## 2026-09-11 — 검증 결과 반영

CLAUDE.md와 AGENTS.md의 규칙을 적용했다. Convert-Hwp.ps1은 UTF-8 with BOM으로 저장했다. 공개 매개변수와 세 가지 변환 모드(Hwp2Hwpx, Hwp2Pdf, Hwpx2Pdf)를 유지했다.

### 검증 보고서 항목별 수정

| 보고서 번호 | 수정 내용 |
|---|---|
| 1 | 로그 경로와 입력·출력 경로를 쓰기 전에 비교한다. 잘못된 문서 지정 방지를 위해 LogPath의 .hwp/.hwpx/.pdf 확장자를 거부한다. 경로 충돌 시 코드 2로 종료한다. 탐색 이벤트는 경로 검증이 끝난 뒤 로그에 기록한다. |
| 2 | 로그 생성과 파일 변환에 ShouldProcess를 적용했다. 파일 변환 확인은 Open/SaveAs 및 COM 생성 전에 수행한다. 승인 거절은 SkippedDeclined로 집계한다. 정리 과정의 Remove-Variable을 변수에 null을 대입하는 방식으로 바꿔 불필요한 확인 요청을 제거했다. |
| 3 | SessionState.Path.GetUnresolvedProviderPathFromPSPath로 PowerShell의 현재 위치를 기준으로 상대 경로를 해석한다. 파일시스템 공급자만 허용하며 대괄호가 있는 실제 파일명도 리터럴 경로로 처리한다. |
| 4 | 중복 조기 종료 분기를 공통 요약·종료 경로로 통합했다. 대상 0개, WhatIf, 모두 Skip에서도 탐색 오류가 있으면 코드 1을 반환한다. |
| 5 | WhatIf에서는 로그 디렉터리 생성과 로그 쓰기를 모두 생략한다. COM 및 뮤텍스도 생성하지 않는다. |
| 6 | 입력·로그 경로 해석과 로그 초기화 예외를 코드 2로 처리한다. 두 PowerShell 버전에서 잘못된 Windows 경로 문자를 일관되게 거부한다. |
| 7 | 뮤텍스 획득 후 대상 존재 여부를 다시 확인한다. Skip의 최종 반영은 기존 파일을 덮어쓰지 않는 File.Move를 사용한다. 저장 중 다른 파일이 생성되면 해당 파일을 보존하고 Skip으로 기록한다. |
| 8 | 대상 폴더의 고유 임시 파일에 저장한다. SaveAs 성공, 파일 존재, 0보다 큰 크기를 확인한 뒤 최종 반영한다. Overwrite는 File.Replace로 교체하며 실패했다고 기존 파일을 삭제하는 우회 처리는 하지 않는다. 임시 파일은 finally에서 정리하고 정리 실패를 보고한다. |
| 9 | 뮤텍스 생성·획득을 try/finally 안으로 옮겼다. AbandonedMutexException은 소유권 획득 상태로 처리하고 경고 후 계속한다. 실제 소유한 경우에만 ReleaseMutex를 호출하고 생성된 핸들은 Dispose한다. 점유·환경 오류는 코드 4로 처리한다. |
| 10 | ShowWindow에 따라 Visible을 명시적으로 true 또는 false로 설정한다. 설정 실패는 경고로 기록한다. |
| 11 | Clear 실패를 문서 정리 오류로 별도 기록한다. 최종 반영이 성공했다면 Converted를 유지하면서 Errors도 증가시킨다. 정리 실패한 COM 세션은 종료·해제하고 다음 파일에서 새로 생성한다. |
| 12 | InnerException 체인을 따라 실제 COMException을 찾아 HRESULT를 안내한다. 경로 길이 안내는 경로 축소 또는 PowerShell 7 사용으로 정리했다. |
| 13 | 디렉터리 탐색에 Force를 추가해 숨김 파일·폴더를 포함한다. 도움말에도 이를 명시했다. |

### 기타 변경

- 변환 흐름과 요약을 통합했다. 결과 객체의 기존 필드(Mode, Total, Converted, SkippedExists, SkippedExt, Errors, Elapsed)를 유지하고 SkippedDeclined 및 WhatIf를 추가했다.
- 모의 실행·대상 없음·전체 Skip에서도 결과 객체와 공통 요약을 반환한다. 기존 조기 종료 분기와 콘솔 출력 형식은 달라졌다.
- Format 문자열에 빈 값이 들어가지 않도록 검증 속성을 추가했다.
- 더블클릭 실행 대기 문구를 실제 Read-Host 동작에 맞게 Enter 입력 안내로 수정했다.
- File.Replace의 백업 경로에는 PowerShell의 null→빈 문자열 변환을 피하기 위해 NullString.Value를 사용했다. 회귀 검사 중 발견된 호환성 문제를 수정한 것이다.

### 검증 결과

Windows PowerShell 5.1.26100.9278과 PowerShell 7.6.5에서 각각 19개 검사 통과:

1. UTF-8 BOM 및 구문 오류 없음
2. WhatIf의 로그·디렉터리·COM 무변경
3. 로그 경로 충돌 차단 및 입력 보존
4. 상대 경로와 대괄호 파일명
5. 잘못된 입력 경로와 로그 부모 경로의 코드 2
6. 비대화형 Confirm 환경에서 승인 없이 저장·COM 생성하지 않음
7. 신규 변환 및 명시적 창 표시
8. 기존 파일 Skip 및 COM 생성 생략
9. 저장 실패 시 기존 결과 보존 및 임시 파일 정리
10. 정상 덮어쓰기 및 명시적 창 숨김
11. 저장 중 생성된 경쟁 파일 보존
12. Clear 실패 시 Converted/Errors 별도 집계
13. Open 실패 보고
14. 대상 없음·WhatIf·전체 Skip의 탐색 오류 코드 1
15. 숨김 파일 포함 및 NoRecurse
16. Hwp2Hwpx/Hwpx2Pdf 변환 흐름
17. 로그 생성 및 Skip 이벤트 기록
18. 점유된 뮤텍스의 코드 4 및 COM 실행 차단
19. 버려진 뮤텍스 복구와 후속 재실행

검증 파일:
- hwp-convert/verification/Regression.ps1
- output/hwp-convert/regression51.txt
- output/hwp-convert/regression7.txt

검사는 실행마다 별도 fixture 디렉터리를 만들고, COM 대역 및 뮤텍스 이름만 변경한 스크립트 복사본을 사용했다. 기존 문서와 실제 한/글 프로세스를 조작하지 않았다. Windows PowerShell 5.1의 실행 정책 우회는 테스트 프로세스에만 적용했다.

### 남아 있는 한계

- 실제 한/글 COM 변환 품질, 임시 파일 SaveAs 후 Clear·이름 변경, 실제 창 표시 및 보안 대화상자 동작은 통합 검증이 필요하다. 대역 테스트 통과가 실제 한/글 환경에서의 성공을 보장하지 않는다.
- 파일 존재·크기 검사는 HWPX/PDF 내부 형식이나 내용의 유효성 검사까지 수행하지 않는다.
- File.Replace를 지원하지 않는 파일시스템 또는 잠긴 파일은 오류로 보고한다. 기존 파일을 삭제하고 재시도하지 않는다.
- 보안·암호 대화상자와 COM 응답 없음에 대한 워치독/타임아웃은 이번 변경에 포함하지 않았다. 사용자 한/글 세션과의 간섭 가능성도 기존 도움말의 운영 한계로 유지한다.
- 강제 프로세스 종료는 finally 실행을 보장하지 않으므로 고유 임시 파일이 남을 수 있다.
## 2026-09-11 — 실제 COM 재검증

- 스크립트 코드 변경 없음. COM 방식 유지.
- PowerShell 5.1/7 회귀 검사 각각 19개 통과.
- 실제 COM에서 세 변환 모드, Skip, Overwrite를 두 버전에서 검사하여 총 10개 통과.
- HWPX ZIP/XML 정상, 최종 PDF 각각 1페이지 및 한글·영문·숫자 원문 일치, 렌더링 확인.
- 입력 복사본 해시 보존 및 임시 파일 잔여 없음 확인.
- 초기 샌드박스 COM 시작 오류와 전역 뮤텍스 점유는 후속 실행에서 해소됨. 보안 모듈 미등록 및 COM 지연/타임아웃 부재는 기존 운영 한계로 남음.
- 상세 결과: agent-memory projects/docwork/docs/hwp-convert/COM_RETEST_REPORT.md.
## 2026-09-12 — 보안 모듈 설치 및 진단

- 승인된 한컴 공식 보안 모듈 DLL을 tools/HancomSecurityModule에 배치하고 HKCU의 HwpAutomation/Modules에 등록했다.
- x86 일치, 직접 DLL 로드, 필수 export, 등록값과 실행 계정 일치를 확인했다.
- RegisterModule은 PowerShell 5.1/7 모두 False로 적용 검증 실패. 후속 짧은 경로 시험은 COM 시작 오류 0x80080005로 실패했고 원래 등록 경로로 복원했다.
- 보안 승인 문제가 해결됐다고 판단하지 않는다. Convert-Hwp.ps1 코드는 이번 설치·진단에서 변경하지 않았다.
- 상세: docwork-archive tools/HancomSecurityModule/INSTALL_REPORT.md.
## 2026-09-13 — 비교 추적 및 설치 판정 정정

보안 모듈 값은 도구의 Silo 레지스트리에 존재했지만 한/글의 HKCU에는 없어 조회에 실패했다. 동일 추적에서 3회 재현했다. 이전 실제 사용자 등록 완료 판정을 정정하고 SECURITY_MODULE_TRACE_REPORT.md에 근거를 기록했다. Register-Hancom-User.reg를 준비했으며 실제 Windows 환경에서 가져온 뒤 재검증이 필요하다. Convert-Hwp.ps1 코드 변경 없음.

## 2026-09-13 — 실제 사용자 등록 후 검증 완료

Windows 탐색기 직접 등록 후 RegisterModule=True, PowerShell 5.1/7 실제 검사 총 10개 통과. HWPX/PDF 원문 텍스트 일치 및 원본 유지 확인. Convert-Hwp.ps1 도움말의 '항상 False' 설명을 실제 등록 조건으로 정정했다. 실행 로직 변경 없음. UTF-8 BOM 유지 및 두 엔진 구문 오류 0개. 상세 증거는 output/hwp-convert/security-fixed-20260913-001606 및 COM_RETEST_REPORT.md 참조.

## 2026-09-13 — 보안 모듈 등록 자동화 추가

Register-HwpSecurityModule.ps1 및 탐색기용 .cmd 실행 파일을 추가했다. DLL 해시 검증, 현재 사용자 HKCU 등록, 기존 값 JSON 백업, 동일 값 쓰기 생략, 실제 COM 적용 검증, VerifyOnly/WhatIf를 지원한다. PowerShell 5.1/7 검증 및 임시 키 백업·등록 검사 통과. 상세 사용법·제한은 Register-HwpSecurityModule_README.md 참조. Convert-Hwp.ps1 실행 로직 변경 없음.

## 2026-09-13 — 확대 검증에서 발견한 로그 원본 훼손 방지

### 오류 및 수정

- **하드링크 로그로 원본 변경(P1, 확신도 높음):** 입력 .hwp의 하드링크를 .log로 지정하면 문자열 경로 충돌 검사를 통과해 원본에 로그가 추가됐다. 두 PowerShell 버전에서 재현했다. 열린 핸들의 볼륨·파일 식별자로 입력과 로그를 비교하고 하드링크·재분석 지점 로그 파일을 거부한다.
- **기본 데이터 스트림 경로로 원본 변경(P1, 확신도 높음):** PS7의 LogPath=문서.hwp::$DATA가 문서 확장자 검사를 우회했다. 드라이브 루트 이후 콜론을 거부한다. 입력 스트림 경로가 성공/확장자 제외로 처리되던 PS7 동작도 인자 오류 2로 통일했다.
- 로그 파일은 검증한 스트림을 종료까지 유지하여 경로 교체·삭제 및 다른 쓰기를 막는다. 정상/파일 오류/환경 오류 종료에서 해제한다. UTF-8 BOM 없는 append 및 WhatIf 무변경 동작을 유지한다.
- 로그 사용 시 입력 파일을 읽어 식별자를 검증할 수 없으면 오류 2로 종료한다. 링크 로그·데이터 스트림 경로를 지원하지 않는다는 도움말을 추가했다. Convert-Hwp.ps1은 UTF-8 with BOM으로 저장했다.

### 검증

최종 코드에서 기존 회귀 19개 + 확대 회귀 38개 + 실제 COM 8개를 PS5.1/PS7 각각 통과: 총 130개. 의도된 오류 시나리오의 종료 1·원본 보존도 통과에 포함한다. 최종 HWPX/PDF 12개 텍스트 일치, 입력 복사본 10개 SHA-256 유지, 임시 변환 파일 0개. 구문/BOM 검사 통과.

새 재현기: hwp-convert/verification/ExpandedRegression.ps1, ExpandedCOM.ps1, CheckExpanded.py. 상세 실패 증거·최종 결과·미검증 범위는 agent-memory projects/docwork/docs/hwp-convert/EXPANDED_REPORT.md에 기록했다. COM 방식 유지. 시간 제한 미구현 등 기존 한계는 남아 있다.

## 2026-09-13 — COM 타임아웃 및 복잡 문서 배치 품질 검증

- Convert-Hwp.ps1 실행 코드 변경 없음. COM 방식 유지. 대상 SHA-256: 1F6837D619DDEE2B55FD54F4CB21E28C8D445725D911FAB5549E983E16F1B01A.
- TimeoutCase.ps1/TimeoutRegression.ps1을 추가해 PS5.1/PS7의 COM 생성·등록·Open·SaveAs·Clear·Quit 무응답 12개를 검사했다. 자체 타임아웃 없음, 강제 종료 시 SaveAs/Clear 임시 파일 잔류 및 Quit 완료 응답 대기를 확인했다. 제품용 워치독은 추가하지 않았다.
- 실제 문서 4개(70페이지, 표 165·그림 57·도형 112)에서 두 엔진의 4개 경로를 검사했다. 최종 32개 변환 결과 확보. PS7 최초 실행은 전체 600초 감독 제한을 초과했고, 복구에서 2개 변환·2개 Skip·오류 0으로 완료했다. 단일 COM 호출 교착 여부는 확정하지 않았다.
- 28개 PDF 비교 조합/490개 페이지 쌍의 페이지 수·크기·추출 텍스트 일치. 26개 조합은 픽셀 완전 동일, 장문 원본 HWPX→PDF의 4쪽은 두 엔진 모두 변화율 약 0.0102%. HWPX 8개 ZIP/개체 수/텍스트 일치. 미세 렌더링 차이 원인 미확정.
- ComplexBatch.ps1 검증 도우미의 Get-FileHash 사용을 .NET SHA256으로 변경하고 ValidateOnly를 추가했다. PS5.1 사후 검증 성공. 이는 변환 완료 후 도우미 오류 수정이며 제품 오류 수정이 아니다. 관련 .ps1 UTF-8 BOM 및 구문 정상 확인.
- 원본/입력 복사본 해시 유지. 활성 임시 파일 0개, 실제 중단 잔류 1개는 timeout-residue에 증거 보관. 사용자 한/글 프로세스 강제 종료 없음.
- 상세: agent-memory projects/docwork/docs/hwp-convert/TIMEOUT_QUALITY_REPORT.md 및 TIMEOUT_REPORT.md. 자체 시간 제한 부재는 미해결로 남는다.
## 2026-09-13 — 인프라 일괄 변환 중 HWPML 입력 형식 지정 지원

- 확장자가 .hwp이지만 실제 내용은 HWPML 2.1 XML인 법령 자료에서 Open(HWP)이 false를 반환했다(예상 심각도 중간, 확신도 높음). 원본 손상으로 단정하지 않는다.
- HwpFormatName 옵션을 추가했다. 기본값 HWP를 유지하고, 확인된 HWPML 파일만 HWPML2X를 지정해 재처리할 수 있다. Hwp2Hwpx/Hwp2Pdf에 적용된다. 일반 입력과 저장·원본 보호 로직은 유지한다.
- PowerShell 5.1/7 회귀 검사 각각 21개 통과. 기본 형식 및 두 출력 모드의 형식 전달을 검사했다. UTF-8 BOM 유지.
- 공식 한컴 자동화 포럼의 Open/SaveAs 지원 형식 안내: https://forum.developer.hancom.com/t/saveas/660 . 실제 재처리 및 전체 변환·검증 결과는 hwp-convert/verification/infra-20260913-181325/REPORT.md에 기록했다(실제 업무 문서 경로가 포함되어 2026-09-26 저장소와 이력에서 제거함).
### 인프라 실제 실행 결과

- 875개 중 871개 HWPX 생성·전수 ZIP/XML 무결성 검사 통과. 원본 875개 SHA-256 보존 및 임시 파일 0개.
- HWPML2X 지정 재처리 3개 실제 COM 성공. 암호 문서 3개와 내부 문서 스트림 없는 OLE 1개는 미변환으로 명시했다.
- 암호 문서 대기로 드라이버 중단·재개가 필요했다. 사용자가 검증을 사용량 한도 내로 제한했으며, 한도 도달 없이 자동 무결성 검증 완료. 전체 문서 배치/텍스트의 원본 동등성은 미검증.
- 재처리 도우미의 잠긴 파일 재탐색을 제거하고 기존 형식 진단 목록을 사용하도록 수정했다. 상세 보고서와 미변환 CSV는 hwp-convert/verification/infra-20260913-181325/에 있었다(위와 같은 이유로 제거함).
## 2026-09-14 — log3.txt 반복 실패 보완

- 로그 오류 65건/34개 파일 분석: Move 공유 위반 33건/27개(26개 후속 성공), Open=false 32건/7개. 마지막까지 성공 기록 없는 8개 목록을 저장했다.
- Move/Replace의 공유·잠금 위반(Win32 32/33)에만 최대 5회 시도, 합계 3초 대기를 추가했다. RETRY-COMMIT 로그를 남기고 Skip 경쟁/기존 결과 보존/원본 삭제 조건을 유지한다. 지속 잠금은 오류로 남는다.
- HwpFormatName 생략 시 HWPML 2.X XML 루트를 파일별 자동 감지한다. 명시한 형식 우선, 외부 DTD/엔터티 미해석 및 감지 문자 한도를 적용했다.
- 기본 Open 인자에 suspendpassword:true를 추가하고 -PromptForPassword로 대화를 명시적으로 허용하도록 했다. 열기 실패 메시지에 형식과 가능한 원인을 표시한다. 암호 해제나 COM 타임아웃 구현은 아니다.
- PS5.1/PS7 각각 회귀 34개·확대 38개·실제 파일 잠금 5개 통과. 두 엔진 실제 COM에서 HWP/HWPML 변환 2개 및 잘못된 입력 오류 1개를 확인했다. 실제 결과 HWPX 4개 ZIP/텍스트 및 입력 사본 보존 확인. UTF-8 BOM 유지.
- 원래 인프라 HWP들이 현재 경로에 없어 실제 시험은 검증 사본으로 수행했다. 실제 암호 문서 억제 동작은 이번에는 재검증하지 못했으며 API 인자 전달 검사와 공식 문서를 근거로 한다.
- 상세: hwp-convert/verification/log3-fix-20260914/REPORT.md(실제 업무 문서 경로가 포함되어 2026-09-26 저장소와 이력에서 제거함). 사용자 실제 파일의 재변환·삭제는 수행하지 않았다.
## 2026-09-14 — 암호화 문서 기본 건너뛰기

- 기본 실행에서 HWP FileHeader의 암호 비트 또는 HWPX META-INF/manifest.xml의 encryption-data를 확인하면 COM Open 전에 SKIP-ENCRYPTED로 건너뛴다. SkippedEncrypted를 요약 객체/콘솔에 추가했다. 다른 오류가 없다면 암호 건너뛰기는 종료 코드 0이다.
- -DeleteSource 지정 여부와 관계없이 건너뛴 원본은 보존한다. 다른 문서는 계속 처리한다. 암호화로 확인되지 않은 손상·열기 실패를 암호 건너뛰기로 잘못 분류하지 않는다.
- -PromptForPassword 지정 시 사전 건너뛰기를 생략하고 한/글 창을 표시하며 suspendpassword:false를 전달한다. 기본 suspendpassword:true도 유지하여 미확인 암호 입력 대기를 억제한다.
- HWPX 암호화 메타데이터에는 일부 배포용 문서도 포함될 수 있다. 해당 경우도 보호 문서로 건너뛴다. XML 외부 엔터티는 허용하지 않으며 검사 크기를 제한한다.
- PS5.1/PS7 각각 회귀 37개 통과. HWP 암호 비트 합성 사본, HWPX 암호화 메타데이터, 혼합 배치 계속 처리, 삭제 옵션 시 보존, 명시적 입력창 옵션을 검증했다. 암호 비트 사본은 실제 암호문이 아니며, 실제 암호 입력창의 화면 조작은 시험하지 않았다.
- UTF-8 BOM 유지. 일반 COM 타임아웃은 별도 미구현 상태다.

## 2026-10-03 — 변환 결과에 원본 수정 시간 적용

- 변환 결과(.hwpx/.pdf)의 LastWriteTime을 COM Open 전에 읽은 원본 수정 시간(UTC)으로 설정한다. 신규·Overwrite 모두 최종 경로 반영 직후 적용하며, File.Replace의 시간 보존 방식에 의존하지 않는다. 만든 날짜·액세스 시간은 변경하지 않는다.
- Skip 경쟁으로 보존한 외부 파일에는 적용하지 않는다.
- 시간 적용 실패는 Converted를 유지하면서 Errors를 증가시키고 종료 코드 1로 보고한다. -DeleteSource 사용 시 해당 원본은 삭제하지 않는다.
- 검증: Regression.ps1에 세 모드의 신규·Overwrite 시간 일치와 시간 적용 실패 시 원본 보존 검사 2개를 추가했다. PS5.1/PS7 각각 회귀 39개, 확대 회귀 38개 통과. UTF-8 BOM 유지. 실제 COM·실제 문서 시험은 수행하지 않았다.
