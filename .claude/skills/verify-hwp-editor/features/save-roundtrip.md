# F4 HWPX로 저장(내보내기) 왕복

## Sub-features
- 편집한 문서를 HWPX로 직렬화(`exportHwpx`, [파일-저장]과 같은 경로)
- 저장한 문서를 다시 열어 같은 글·쪽 수가 나오는지

## How to get to it (user POV)
[파일-저장] 또는 Cmd+S. 다른 이름으로 저장에서 HWPX 형식.

## Driving it with drive.cjs
```bash
cd apps/macos
R=../../output/verify-hwp-editor/F4-$(date +%H%M%S)
npx electron ../../.claude/skills/verify-hwp-editor/drive.cjs $R/1 new 'ime:ㄱ,가' 'key:Enter' 'text:x'
npx electron ../../.claude/skills/verify-hwp-editor/drive.cjs $R/2 $R/1/result.hwpx 'shot:reopened'
diff $R/1/result.txt $R/2/result.txt && echo 왕복-같음
```
증명: 두 `result.txt`가 같고, 두 `log.json`의 `pageCount`가 같다. `2/shots/NN-reopened.png`에 `가`·`x`가 보인다.

## Gotchas
- 실제 저장 대화상자·파일 쓰기(`host-save.js`)는 구동기가 거치지 않는다. 그 경로는 `apps/macos/scripts/menu-save-check.cjs`가 다룬다.
- 한/글 2022에서 다시 여는 왕복은 Windows VM에서 잰다(`agent-memory projects/docwork/skills/hancom-win-request/SKILL.md`).
