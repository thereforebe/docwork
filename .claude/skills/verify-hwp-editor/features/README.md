# 편집기 검증 지도

macOS 앱이 띄우는 Studio 화면에서 사용자가 쓰는 기능을 검증하는 원본이다. 구동 전에 이 목록을 읽고, 맞는 기능 파일을 구동법으로 쓴다. 구동기와 단계 문법은 `../SKILL.md`, 구동기는 `../drive.cjs`다.

## 기본 전제

- 저장소 루트에서 `../SKILL.md`의 '점검'이 통과한다(앱 자원이 지금 소스와 같음).
- 구동은 `apps/macos`에서 `npx electron ../../.claude/skills/verify-hwp-editor/drive.cjs ../../output/verify-hwp-editor/<실행 이름> <문서|new> <단계>...`로 한다. 실행마다 새 `<실행 이름>`을 쓴다.
- 문서는 `new`나 `apps/macos/static/studio/samples/`의 공개 표본만 쓴다. 실제 업무 문서는 열지 않는다.
- 구동기는 앱 데이터 폴더를 실행마다 빈 임시 폴더로 시작하고, 제 창과 서버만 닫는다.

## 구동 약속

- 입력은 `text:`·`ime:`·`key:`로, 기능은 메뉴와 같은 `cmd:<명령 id>`로 한다. 내부 API로 문서를 바꾸지 않는다.
- 대화상자는 `cmd:`로 열고 `click:<선택자>`로 누른다. 선택자 예는 `apps/macos/scripts/hancom2022-check.cjs`에 있다.
- 명령 id는 Studio 메뉴와 같다. 번들에서 찾으려면 `grep -oh "[\`\"']table:[a-z-]*[\`\"']" apps/macos/static/studio/assets/*.js | sort -u`처럼 묶음 이름으로 찾는다.

## 증거와 보고

- 증거는 `output/verify-hwp-editor/<실행 이름>/`에 남는다: `log.json`(단계·쪽 수·콘솔 경고와 오류·엔진), `shots/*.png`, `result.hwpx`, `result.txt`(문단마다 한 줄, 표 칸 문단도 한 줄씩, 탭은 실제 탭).
- 조작 전후 화면을 모두 찍는다(`shot:`). 화면 하나만으로 증명하지 않고 `result.txt`·쪽 수와 함께 본다.
- `log.json`의 `error`가 있거나 마지막 줄의 `error`가 비어 있지 않으면 그 실행은 실패다.
- 보고에는 기능 파일 이름, 실행 이름, `engine`(빠른 빌드·릴리스)을 적는다.
- 닿지 못한 경로는 해 본 명령과 못 채운 전제를 적고 실패로 보고한다. 다른 경로로 바꿔 통과로 적지 않는다.

## 기능 항목 꼴

각 파일은 H1 제목과 사용자가 보는 동작을 적은 한 문단으로 시작하고, H2 네 개를 이 순서로 둔다: `Sub-features`, `How to get to it (user POV)`, `Driving it with drive.cjs`, `Gotchas`. 구동 절은 `전제:`로 시작하고, 사용자 동작마다 단계와 보이는 결과를 짝지어 적는다.

## 기능

- [글 입력](./text-entry.md): 한글 조합·영문·Enter·Backspace. 2026-12-30 빠른 빌드에서 이 지도대로 구동해 확인함(`result.txt` 두 줄 `한글`·`ab`, 1쪽, 콘솔 오류 0).
- [저장 왕복](./save-roundtrip.md): HWPX로 내보내고 다시 열어 글이 같은지 본다.
- [쪽 나누기](./page-break.md): 쪽 나누기 명령과 쪽 수.
- [표 만들기](./table-create.md): 표 대화상자로 표를 넣고 칸에 글을 친다.
- [부호 보기](./view-marks.md): 문단 부호·조판 부호 켜고 끄기.

글 입력 밖의 넷은 아직 이 지도대로 구동해 보지 않았다.
