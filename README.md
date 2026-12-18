# docwork

한컴오피스 한글 문서 형식(HWP·HWPX)과 PDF 작업을 위한 변환·분석·검증 도구 저장소.
실제 업무문서는 사용자가 별도로 관리하며 이 저장소에 올리지 않는다.

라이선스: [MIT](LICENSE). 편집기 패치는 [rhwp](https://github.com/edwardkim/rhwp)(MIT)의 파생물이며 제3자 고지는 [NOTICE.md](NOTICE.md)에 있다. 외부 기여자의 PR은 CI 실행 전에 승인을 거친다.

NAS Docker 문서 검색·편집 웹앱(`src/docanalyzer/web`, `web/`): LLM 없이 HWP·HWPX·텍스트 PDF를 검색하고, rhwp로 HWP·HWPX를 조회·생성·수정한다.

| 경로 | 용도 |
|---|---|
| `hwp-convert/` | 한/글 COM 변환과 보안 모듈 등록 |
| `hwp-convert/verification/` | 가상 문서 회귀검사 스크립트 |
| `tools/HancomSecurityModule/` | (Git 제외) 한컴 공식 보안 모듈 DLL을 받아 두는 자리. [한컴 개발자 센터](https://developer.hancom.com/)의 한/글 자동화 보안 모듈 예제에서 받는다 |
| `src/docanalyzer/`, `tests/` | NAS 서버·문서 파서 Python 패키지와 테스트 |
| `tools/audit_git_documents.py` | 현재·과거 Git 문서 추적 검사 |
| `tools/package_nas.py` | NAS compose 설정 변경용 ZIP 생성(코드 배포는 nas-deployer 자동 배포) |
| `docs/` | [설계서](docs/design.md), [패치 스택](docs/patch-stack.md) |
| `work/`, `input/`, `private/`, `output/` | Git 제외 로컬 폴더 |

## 경로와 보안 모듈

저장소 루트에서 다음을 실행한다. 실행 위치와 저장소의 드라이브를 바꾸더라도
스크립트 내부의 도구 경로는 스크립트 위치에서 계산한다.

```powershell
powershell.exe -NoProfile -STA -ExecutionPolicy Bypass -File .\hwp-convert\Register-HwpSecurityModule.ps1
powershell.exe -NoProfile -STA -ExecutionPolicy Bypass -File .\hwp-convert\Register-HwpSecurityModule.ps1 -VerifyOnly
powershell.exe -NoProfile -STA -ExecutionPolicy Bypass -File .\hwp-convert\Convert-Hwp.ps1 -Path .\work -Mode Hwp2Pdf -WhatIf
```

한컴 등록값에는 DLL 전체 경로가 필요하므로, 새 위치로 옮기면 등록 스크립트를 다시 실행한다.
기존 값은 `output/hancom-security/registration-backups/`에 백업한다.
자세한 설명은 [등록 안내](hwp-convert/Register-HwpSecurityModule_README.md)를 참고한다.

## 커밋 전 검사 설치

새 PC에서 복제한 뒤 저장소 루트에서 `git config core.hooksPath .githooks`를 실행한다. `gh auth login` 뒤 `gh auth setup-git`도 한 번 실행해 `git push`가 gh 인증을 쓰게 한다(키체인 인증은 SSH 접속에서 잠겨 실패한다).
문서 추적 검사는 커밋 전에 실행되며 CI에서도 검사한다. Python 3가 필요하다.

## Git 추적 확인

```powershell
python .\tools\audit_git_documents.py
python .\tools\audit_git_documents.py --history
git ls-files --cached --ignored --exclude-standard
git ls-files -- '*.hwp' '*.hwpx' '*.pdf' '*.docx' '*.xlsx' '*.pptx'
```

감사 스크립트는 금지된 파일이 없으면 종료 코드 0, 현재 추적에 문제가 있으면 1을 반환한다.
기본 출력은 경로를 공개하지 않고 건수만 표시한다. `--show-paths`는 로컬에서 상세 점검할 때만 사용한다.
과거 이력 검사는 로컬 `main`에 도달 가능한 이력만 집계하며 GitHub 서버의 잔존 객체 제거를 입증하지 않는다.
`.gitignore`는 이미 추적된 파일을 제외하거나 이전 커밋에서 삭제하지 않는다.
잘못 추적된 파일은 해당 파일만 `git rm --cached -- "상대경로"`로 추적 해제한 뒤 확인한다.
이 작업은 로컬 파일을 보존하지만, 다른 PC에서 해당 삭제 커밋을 pull하면 기존 추적 파일이 삭제될 수 있으므로 먼저 별도 보관한다.
과거 이력의 민감자료 삭제는 별도 검토 후 수행한다.
현재 유일한 문서 형식 허용 예외는 가상 회귀검사 자료 `encrypted-header-fixture.hwp`다.

## Python 시험

NAS 서버(`src/docanalyzer/web/`)와 HWP·HWPX·PDF·검색 전용 xlsx·docx·pptx·txt·md 파서(`src/docanalyzer/parsers/`)의 오프라인 시험이다. 전체 시험 자산과 iPadOS 전용 검사 명령·실행 근거는 [TESTS.md](TESTS.md)에 정리한다.

```bash
python3 -m venv .venv
.venv/bin/pip install -e ".[dev,web,web-test]"
.venv/bin/pytest -q
```
Windows에서는 `.venv/bin/` 대신 `.venv\Scripts\`를 쓴다.

## 진단 의존성 및 오프라인 설치

한컴 바이너리 진단 도구를 사용할 Windows 환경에서는 선택 의존성도 설치한다.
변환 검증의 `olefile`은 기존 필수 의존성을 사용한다.

```powershell
.\.venv\Scripts\python.exe -m pip install -e ".[dev,diagnostics]"
.\.venv\Scripts\python.exe -m pip wheel --wheel-dir .\output\ponytail-audit\wheelhouse ".[dev,diagnostics]"
```

wheel 묶음에는 프로젝트와 테스트·진단 의존성이 포함된다. 아래 명령은 인터넷 없이
별도 환경에 설치한다. 묶음은 생성한 OS·CPU·Python 버전용이며 다른 환경은 별도로 만든다.

```powershell
python -m venv .\output\ponytail-audit\offline-venv
.\output\ponytail-audit\offline-venv\Scripts\python.exe -m pip install --no-index --find-links .\output\ponytail-audit\wheelhouse "docanalyzer[dev,diagnostics]==0.1.0"
.\output\ponytail-audit\offline-venv\Scripts\python.exe -m pip check
```

wheel·환경·검증 출력은 Git 제외 `output/ponytail-audit/`에만 보관한다. 2026-10-10 Windows BC의 기존 wheel·환경·검증 출력은 정리했으므로 오프라인 설치가 필요하면 온라인에서 wheel을 다시 받는다.

## HFT 읽기 전용 분석

HMKSM.HFT에서 관찰한 HFT 1.0 구조와 윤곽선은 분석 보고서(비공개: `agent-memory projects/docwork/docs/hft-hmksm-analysis.md`)에 정리한다. `tools/hft_inspect.py`는 표준 라이브러리만 사용하여 JSON과 소수 글자 SVG를 생성하는 분석 도구이며 웹 폰트 변환 도구는 아니다(변환은 `tools/hft_convert.py`·`tools/hft_build.py`). HMKSM 현대 한글의 윤곽·조합·전진폭과 정해진 크기의 힌팅은 한글 2022 출력과 대조했다. 다른 HFT와 화면 전체·재조판의 일치 범위는 보고서와 한글 2022 검증 문서(비공개: `agent-memory projects/docwork/docs/hancom2022-windows-verification.md`)를 따른다. 원본과 결과는 Git에 포함하지 않는다.
## 편집기 구성

- `editor/`: rhwp 고정 커밋·패치·공통 Docker 빌드·자원 manifest 검사 원본.
- `packages/native-host/`: macOS·iPad가 공유하는 HTML·JavaScript 호스트.
- `apps/macos/`, `apps/ipad/`: Electron·Swift 플랫폼 소스와 검사.
- `web/`, `src/docanalyzer/web/`: NAS 전용 화면과 Python 서버.
- `.generated/`: 프로필별 빌드·공통 자원·교체 전 백업(Git 제외).
- `local/hancom-fonts/`: 개인 기기의 한컴 글꼴(Git·NAS 빌드 제외).

공통 엔진/앱 빌드는 [editor/README.md](editor/README.md), 운영 전환 상태와 미완료 검증은 작업노트(비공개: `agent-memory projects/docwork/worklog/editor-consolidation.md`)가 원본이다. HFT 변환 도구는 `tools/hft_*.py`에 있고, REA(한컴 바이너리 분석) 도구는 이 저장소에 두지 않는다.
