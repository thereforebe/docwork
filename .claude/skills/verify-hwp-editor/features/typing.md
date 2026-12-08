# F1 글 입력

## Sub-features
- 한글 조합 입력과 확정, 조합 없는 영문·숫자 입력
- Enter로 문단 나누기, Backspace로 지우기, Shift+화살표 선택 뒤 덮어쓰기
- 되돌리기(`key:Meta+z`)

## How to get to it (user POV)
문서를 열고 본문을 눌러 커서를 둔 뒤 키보드로 친다. 새 문서는 커서가 첫 문단에 있다.

## Driving it with drive.cjs
```bash
cd apps/macos
npx electron ../../.claude/skills/verify-hwp-editor/drive.cjs ../../output/verify-hwp-editor/F1-$(date +%H%M%S) new \
  'ime:ㅎ,하,한' 'ime:ㄱ,그,글' 'text: 2026' 'key:Enter' 'text:abc' 'shot:typed'
```
증명: `result.txt`가 두 줄 `한글 2026`·`abc`이고, `shots/NN-typed.png`에 같은 두 줄이 보인다. `log.json`의 `pageCount`는 1.

## Gotchas
- 조합 이벤트는 CDP가 만든 것이다. macOS 한글 IME의 실제 순서·속도는 사람이 확인한다(`apps/macos/scripts/edit-check.cjs` 머리말).
- 표가 첫 문단인 문서는 연 직후 커서가 입력을 받지 않는다. 표 시험은 표 위에 글 문단이 있는 문서를 쓴다.
- 큰 문서 중간 입력은 커서를 옮기는 단계(`key:ArrowDown` 반복 등)가 필요하다. 구동기에는 특정 문단으로 커서를 옮기는 단계가 없다.
