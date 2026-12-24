# hwp-convert

한/글 자동화(COM, `HWPFrame.HwpObject`)로 .hwp/.hwpx 문서를 .hwpx 또는 .pdf로 일괄 변환합니다. 무인 변환에 필요한 한/글 파일 경로 보안 모듈 등록 스크립트도 이 폴더에 있습니다.

| 파일 | 설명 |
|---|---|
| `Convert-Hwp.ps1` | 일괄 변환 스크립트 |
| `Register-HwpSecurityModule.cmd` / `.ps1` | 보안 모듈 HKCU 등록·검증 |
| `Register-HwpSecurityModule_README.md` | 등록 스크립트 설명 |
| `verification/` | 회귀·검증 스크립트 |

## Convert-Hwp.ps1

```powershell
.\Convert-Hwp.ps1 -Path .\문서 -Mode Hwp2Pdf -WhatIf        # 대상 목록만 확인
.\Convert-Hwp.ps1 -Path .\문서 -Mode Hwp2Pdf                # .hwp -> .pdf
.\Convert-Hwp.ps1 -Path .\work\report.hwp -Mode Hwp2Hwpx
.\Convert-Hwp.ps1 -Path .\문서 -Mode Hwp2Hwpx -DeleteSource # 새로 변환한 원본만 삭제
```

- **변환 방향(`-Mode`, 별칭 `-To`)**: `Hwp2Hwpx`, `Hwp2Pdf`, `Hwpx2Pdf`
- **결과 위치**: 원본과 같은 폴더에 저장합니다. 임시 파일에 먼저 저장해 확인한 뒤 최종 이름으로 옮깁니다. 결과 파일의 수정 시간은 원본의 수정 시간으로 맞춥니다(만든 날짜는 변환 시각).
- **주요 옵션**:

  | 옵션 | 동작 |
  |---|---|
  | `-NoRecurse` | 최상위 폴더만 처리(기본은 하위 폴더와 숨김 파일 포함) |
  | `-IfExists Skip\|Overwrite` | 결과 파일이 이미 있을 때(기본 Skip) |
  | `-DeleteSource` | 변환에 성공하고 원본 SHA256이 그대로일 때만 원본 삭제(휴지통 거치지 않음) |
  | `-ShowWindow` | 한/글 창 표시(보안 경고 대화상자 확인용) |
  | `-LogPath` | 로그 파일(UTF-8) |
  | `-PromptForPassword` | 암호 문서도 열도록 암호 입력 허용. 기본은 암호 문서를 `SKIP-ENCRYPTED`로 건너뜀 |
  | `-HwpxFormatName`, `-PdfFormatName`, `-HwpFormatName` | 한/글 버전에 따라 저장·열기 형식 문자열 교정 |

- **종료 코드**: 0 = 정상, 1 = 변환·탐색·정리·원본 삭제 오류, 2 = 인자·경로 오류, 3 = 사용자 중단, 4 = 실행 환경 오류(STA 아님, 한/글 미설치·COM 미등록, 중복 실행)
- **실행 환경**: COM은 STA 스레드가 필요합니다. `powershell.exe`와 `pwsh`(7.6)는 기본이 STA라 그대로 실행하면 됩니다. STA가 아니면 안내를 출력하고 종료 코드 4로 끝냅니다.

### 알려진 한계

- **COM 타임아웃 없음**: 한/글이 응답하지 않으면 배치 전체가 멈춥니다. 보안 경고 대화상자를 아무도 누르지 않아도 같은 증상으로 보입니다.
- **한/글 직접 실행**: 스크립트 중복 실행은 막지만, 사용자가 직접 띄운 한/글까지는 막지 못합니다. 실행 전에 한/글을 모두 종료합니다.
- **결과 확인의 범위**: 결과 파일이 있는지와 크기만 봅니다. 내용과 배치가 맞는지는 보지 않습니다.
- **잠긴 파일**: 다른 프로그램이 결과 파일을 잡고 있으면 3초 안에서 5번까지 다시 시도하고, 그래도 안 되면 오류로 남깁니다. 기존 파일을 지우고 다시 쓰지는 않습니다.
- **강제 종료**: 도중에 강제로 끝내면 `.convert-hwp-<GUID>.<확장자>` 임시 파일이 남을 수 있습니다. 다음 실행은 이 파일을 입력으로 받지 않습니다.
- **`-DeleteSource`**: 원본 해시를 확인한 뒤 지우기까지의 짧은 사이에 다른 프로그램이 원본을 고치는 것은 막지 못합니다.
- **변환하지 못하는 파일**: 암호 문서(기본)와 문서 스트림이 없는 OLE 파일입니다.
- **확인된 형식 문자열**: 한/글 2022(12.0.0.4605)에서 `HWP`/`HWPX`/`PDF`로 확인했습니다.

## 보안 모듈

무인 변환을 하려면 한/글의 "파일 경로 보안 경고" 대화상자를 막아야 합니다. 그러려면 공식 예제 `FilePathCheckerModuleExample.dll`을 현재 사용자 HKCU에 등록해야 합니다. 이 모듈은 모든 파일 경로를 허용합니다. 등록 방법은 `Register-HwpSecurityModule_README.md`에, DLL은 한컴 개발자 센터에서 받아 `tools/HancomSecurityModule/`(Git 제외)에 둡니다. 한컴 배포물은 재배포 조건이 확인되지 않아 저장소에 넣지 않습니다.

## 검증

`verification/`의 스크립트는 가짜 문서로 회귀 검사를 하고, 실제 COM 동작을 확인합니다. 원시 결과는 `output/hwp-convert/`(git 제외, 실행한 PC에만 있음)에 있습니다. 실제 업무 문서가 필요한 검증은 사본을 `output/hwp-convert/`에만 만들고, 보고서에는 제목·경로를 적지 않습니다.
