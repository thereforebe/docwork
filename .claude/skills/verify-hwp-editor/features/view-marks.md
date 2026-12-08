# F2 문단 부호·조판 부호 보기

## Sub-features
- 문단 부호(`view:para-mark`): 문단 끝 ↵, 강제 줄 나눔 ↓, 빈 문단·표 칸 ↵. 공백·탭 부호는 보이지 않는다(한/글 2022와 같음).
- 조판 부호(`view:ctrl-mark`): 문단 부호에 더해 공백 ∨·탭 →, 컨트롤 이름표(`[표]`, `[각주]`, `[날짜 코드 시작]` 등, 본문 크기 주황).
- 다시 실행하면 끈다.

## How to get to it (user POV)
[보기] 메뉴 또는 도구 모음의 '문단 부호'·'조판 부호' 단추.

## Driving it with drive.cjs
```bash
cd apps/macos
npx electron ../../.claude/skills/verify-hwp-editor/drive.cjs ../../output/verify-hwp-editor/F2-$(date +%H%M%S) \
  ../../apps/macos/static/studio/samples/footnote-01.hwp 'shot:off' 'cmd:view:para-mark' 'shot:para' 'cmd:view:para-mark' 'cmd:view:ctrl-mark' 'wait:3000' 'shot:ctrl'
```
증명: `NN-para.png`에 ↵가 보이고 `NN-off.png`에는 없다. `NN-ctrl.png`에 각주 이름표가 번호 바로 뒤에 보인다. 끔 상태(`NN-off.png`)는 부호 기능을 고치기 전 캡처와 화소가 같아야 한다(커서 4×26 화소 제외).

## Gotchas
- 조판 부호를 켠 직후 CanvasKit이 다시 그리는 데 시간이 걸린다. `wait:3000` 뒤에 찍는다.
- 한/글 쪽 기준 화면과 비교 기록은 `agent-memory projects/docwork/docs/hancom2022-windows-verification.md` §5.64와 `output/hancom2022-verify/marks-20261205/`에 있다.
