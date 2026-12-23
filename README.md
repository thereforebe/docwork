# docwork

한컴오피스 한글 문서(HWP·HWPX)와 PDF를 변환·검색·편집하는 도구 저장소. 실제 업무문서는 사용자가 따로 관리하며 이 저장소에 올리지 않는다.

라이선스: [MIT](LICENSE). 편집기 패치는 [rhwp](https://github.com/edwardkim/rhwp)(MIT)의 파생물이며 제3자 고지는 [NOTICE.md](NOTICE.md)에 있다. 외부 기여자의 PR은 CI 실행 전에 승인을 거친다.

| 경로 | 용도 |
|---|---|
| `src/docanalyzer/`, `web/`, `mcp/` | NAS 웹앱: LLM 없이 문서를 색인·검색하고 브라우저에서 HWP·HWPX를 연다. 법령·논문·의안 등 공공 자료도 찾는다. `mcp/`는 문서 검색 MCP 서버 |
| `editor/` | 공통 편집기: rhwp 고정 커밋·패치·빌드([안내](editor/README.md), [패치 스택](docs/patch-stack.md)) |
| `packages/native-host/` | 두 앱이 함께 쓰는 호스트 페이지 |
| `apps/macos/`, `apps/ipad/` | 데스크톱·태블릿 앱([macOS](apps/macos/README.md), [iPad](apps/ipad/README.md)) |
| `hwp-convert/` | Windows 한/글 자동화로 일괄 변환([안내](hwp-convert/README.md)) |
| `tools/` | 글꼴 분석·폭 표, 엔진 시험·탐침, 패치 도구 |
| `checks/`, `tests/` | NAS 이미지·iPad 화면 시험, Python 시험([시험이 보지 않는 것](TESTS.md)) |
| `work/`, `input/`, `private/`, `output/`, `local/`, `.generated/` | Git 제외 로컬 폴더. `local/hancom-fonts/`에는 개인 기기의 한컴 글꼴을 둔다 |

설계와 결정 이유는 [docs/design.md](docs/design.md)에 있다.

## 새 PC 준비

1. `git config core.hooksPath .githooks`: 커밋 전에 문서 추적과 저장소 규칙을 검사한다(Python 3, Node 필요).
2. `gh auth login` 뒤 `gh auth setup-git`: `git push`가 gh 인증을 쓴다. 키체인 인증은 SSH 접속에서 잠겨 실패한다.
3. `python3 -m venv .venv && .venv/bin/pip install -e ".[dev,web,web-test]"`(Windows는 `.venv\Scripts\`). 한컴 바이너리 진단 도구까지 쓰면 `diagnostics`를 더한다.
4. Claude Code를 쓰면 `.claude/settings.json`의 `claudeMdExcludes`에 `**/docwork/output/**/CLAUDE.md`와 `**/docwork/output/**/AGENTS.md`를 넣는다. `output/`에 둔 rhwp 사본의 지침 약 3만 토큰이 문맥에 실리지 않게 한다.

## 문서 파일이 Git에 들어갔을 때

- `git rm --cached -- "상대경로"`로 그 파일만 추적에서 뺀다. `.gitignore`는 이미 추적된 파일을 빼지 않는다.
- 다른 PC에서 그 커밋을 pull하면 로컬 파일이 지워질 수 있으니 먼저 따로 보관한다.
- 과거 이력까지 보려면 `python tools/audit_git_documents.py --history`를 돌린다. 결과가 깨끗해도 GitHub 서버에 남은 객체까지 없어졌다는 뜻은 아니다. 이력에서 지우는 일은 따로 검토한 뒤에 한다.
