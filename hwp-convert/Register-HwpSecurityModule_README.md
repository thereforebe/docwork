# 한/글 보안 모듈 자동 등록

Windows 탐색기에서 **Register-HwpSecurityModule.cmd**를 더블클릭한다. 관리자 권한은 필요 없다. 현재 Windows 사용자의 HKCU에 등록하며, DLL을 다운로드하거나 이동하지 않는다. 실행에 사용하는 공식 예제 DLL은 모든 파일 경로를 허용하며 기존 사용자 승인에 따라 사용한다.

직접 실행:

```powershell
powershell.exe -NoProfile -STA -ExecutionPolicy Bypass -File .\Register-HwpSecurityModule.ps1
```

`-VerifyOnly`는 기존 등록 및 COM만 검사한다. `-WhatIf`는 변경·백업·COM 실행 없이 계획을 출력한다. 실행 파일(.cmd)의 ExecutionPolicy Bypass는 해당 프로세스에만 적용된다.

- 기본 DLL: `tools/HancomSecurityModule/FilePathCheckerModuleExample.dll` (스크립트 위치 기준 상대경로)
- 저장소 경로는 하드코딩하지 않는다. 등록 시 DLL 전체 경로를 계산하며, 저장소를 옮기면 다시 등록한다.
- 등록값: HKCU\Software\HNC\HwpAutomation\Modules\FilePathCheckerModuleExample (REG_SZ)
- DLL의 승인된 SHA-256을 확인하고 불일치하면 중단한다.
- 등록값이 같으면 쓰기·백업을 생략하고 검증한다.
- 기존 값 변경 전 `output/hancom-security/registration-backups` 폴더(git 제외)에 사용자 SID·값·종류를 JSON으로 기록한다. 백업 실패 시 등록하지 않는다.
- 검증 실패 시 자동 롤백하지 않는다. 종료 코드 2와 백업 경로를 확인한다.
- 종료 코드 0: 검증 성공 또는 WhatIf/승인 거절, 1: 파일·등록 오류, 2: COM 검증 오류.
- Codex 도구에서 실행한 HKCU는 실제 Windows와 분리될 수 있다. Windows 탐색기에서 직접 실행할 것. COM 성공은 실제 모듈 적용을 확인하지만 등록 쓰기가 어느 저장소에 도달했는지 단독으로 입증하지는 않는다.

## 검증 — 2026-09-13

- Windows PowerShell 5.1: VerifyOnly 및 COM 적용 True, WhatIf 종료 0.
- PowerShell 7: 동일 값 재실행 RegistryChanged=False 및 COM 적용 True.
- 잘못된 DLL 해시: 등록 전 종료 1.
- 임시 키를 사용한 동일 코드의 등록 경로 시험: 기존 값과 종류 백업, 새 경로 기록 확인, 시험 키 삭제 완료. 실제 한/글 키는 교체하지 않았다. 증거: output/hwp-convert/registration-script-20260913-005305.
- UTF-8 BOM, 구문 검사 및 지침 파일 일치 확인.
- 검증 중 발견한 PS5.1 매개변수 기본 경로 초기화 문제와 WhatIf 영향으로 인한 Get-FileHash 실패를 수정했다(수정 전 예상 심각도 중간, 확신도 높음).

알려진 제한: COM 호출 시간 제한 미구현(예상 심각도 중간, 확신도 높음). 한/글이 멈추면 검증도 대기할 수 있다. 기존 한/글 프로세스가 있으면 사용자 창 보호를 위해 Quit을 호출하지 않아 자동화 프로세스가 남을 수 있다(예상 심각도 낮음, 확신도 중간). 이번 작성 과정에서 .cmd의 실제 탐색기 더블클릭은 자동 실행하지 않았다.