# 편집기 검증 지도

편집기(macOS 앱 화면) 사용자 기능을 검증하는 원본이다. 구동 전에 이 색인을 읽고, 맞는 기능 파일을 따라 한다.

## 기본 전제
- `node editor/cli.mjs check-native macos`가 '네이티브 자원 일치'여야 한다(`../SKILL.md` Doctor).
- 구동은 `apps/macos`에서 `npx electron ../../.claude/skills/verify-hwp-editor/drive.cjs <증거 폴더> <문서|new> <단계>...` 한 줄이다. 실행마다 새 창·새 서버를 띄우므로 두 실행이 서로의 상태를 공유하지 않는다.
- 시험 문서: `new`(빈 문서) 또는 `apps/macos/static/studio/samples/`의 표본(`kps-ai.hwp` 416문단, `footnote-01.hwp`, `form-002.hwpx` 등). 실제 업무 문서는 열지 않는다.

## 규칙
- 입력은 CDP 키·조합(`text:`·`ime:`·`key:`), 기능은 메뉴와 같은 명령 id(`cmd:`)로 한다.
- 조작 전후 화면과 `result.hwpx`·`result.txt`를 함께 증거로 낸다. 기능 ID와 쓴 단계 목록을 같이 적는다.
- 닿지 못한 경로는 시도한 명령과 채우지 못한 전제를 적고 실패로 보고한다. 경로를 약하게 바꿔 통과시키지 않는다.

## 기능
| ID | 기능 | 파일 |
|---|---|---|
| F1 | 글 입력(한글 조합·Enter·Backspace·선택 덮어쓰기) | `typing.md` |
| F2 | 문단 부호·조판 부호 보기 | `view-marks.md` |
| F3 | 문서 열기와 쪽 그리기 | `open-render.md` |
| F4 | HWPX로 저장(내보내기) 왕복 | `save-roundtrip.md` |
