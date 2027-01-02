---
name: verify-hwp-editor
description: docwork HWP/HWPX 편집기(macOS Electron 앱이 띄우는 rhwp Studio 페이지)를 실제 사용자 경로로 구동해 동작을 증명할 때 쓴다. 편집기 패치·Studio·apps/macos를 고친 뒤 "실제로 되는지" 화면·내보낸 문서·콘솔로 증거를 남겨야 할 때, 또는 한/글 2022와 같은 조작 결과를 편집기 쪽에서 재야 할 때 사용한다.
---

# verify-hwp-editor

사용자가 만지는 macOS 앱 화면을 실제 경로로 움직여 증거를 남긴다. 웹앱과 iPad 앱은 다루지 않는다.

## 구동

창을 띄우고, 단계를 실행하고, 증거 폴더에 화면·`result.hwpx`·`result.txt`·`log.json`을 쓰고 끝난다.

```bash
cd apps/macos
npx electron ../../.claude/skills/verify-hwp-editor/drive.cjs ../../output/verify-hwp-editor/<실행 이름> new 'ime:ㅎ,하,한' 'ime:ㄱ,그,글' 'key:Enter' 'text:abc' 'shot:typed'
```

- 단계 문법은 인자 없이 실행하면 나온다. 명령 id는 Studio 메뉴와 같다(예: `view:para-mark` 문단 부호, `view:ctrl-mark` 조판 부호). 점검이 쓰는 것은 `grep -oh "commands.execute('[a-z:-]*" apps/macos/scripts/*.cjs | sort -u`로 찾는다.
- 문서는 `new`나 `apps/macos/static/studio/samples/`의 표본을 쓴다. 표본에 없는 구조는 가상 글로 만든다. HWPML 문자열을 `new HwpDocument(bytes)`로 열고, HWPML로 넣지 못하는 각주·누름틀은 `insert…ByPath`로 넣은 뒤 `exportHwpx()`로 낸다(틀: `rhwp-studio/tests/support/cell-delete-wasm.runner.mjs`). 실제 업무 문서는 열지 않는다.
- 앱 자원이 지금 소스와 다르면 구동기가 시작하지 않고 만들 명령을 알려 준다. 확인은 빠른 빌드로 하고, 앱을 설치하기 전의 증거는 릴리스로 남긴다. 어느 빌드였는지는 마지막 줄의 `engine`에 나온다.
- 대화상자를 여는 명령은 `cmd:`로 열고 `click:<선택자>`로 고른다. 선택자의 예는 `apps/macos/scripts/hancom2022-check.cjs`에 있다.
- 커서는 문서에 저장된 자리에서 시작한다(`new`는 첫 자리). 다른 문단으로는 `key:ArrowDown`을 되풀이해 옮기고, 글이 어디에 들어갔는지는 `result.txt`로 확인한다.
- 화면은 커서를 따라간다. 뒤쪽을 찍으려면 커서를 그리로 옮긴다. `shot:`은 화면이 멈출 때까지 스스로 기다린다.
- 한글 조합(`ime:`)은 CDP가 만든 것이고, 실제 입력기와 저장 대화상자, Finder 열기는 거치지 않는다. 저장 처리는 `file-dialog-check.cjs`와 `menu-save-check.cjs`가 대화상자를 대신해 보고, 실제 조작은 사람이 확인한다.

## 점검

구동하기 전과 구동이 이상하게 끝난 뒤마다 돌린다. 모두 읽기만 한다.

```bash
DOCWORK_ALLOW_FAST_WASM=1 node --input-type=module -e "const { checkNativeDirectory } = await import('./editor/native.mjs'); checkNativeDirectory(process.cwd(), 'apps/macos/static'); console.log('앱 자원이 지금 소스와 같다')"
lsof -nP -iTCP:47990-47999 -sTCP:LISTEN
ls apps/macos/node_modules/.bin/electron
```

- 첫 줄은 저장소 루트에서 돌린다. `artifact engine identity mismatch` 따위로 실패하면 자원이 지금 소스와 다르다. `npm run editor:native:fast`로 다시 만든다(Docker, 수 분. 엔진 시험과 함께 돌리면 메모리가 모자랄 수 있다).
- 둘째 줄에 포트가 남아 있으면 그 PID를 `ps -p <PID> -o command`로 본다(lsof의 이름 열은 `Electron`이다). `drive.cjs`면 앞 실행이 비정상으로 끝난 것이다. 아래 '정리'대로 그것만 끝낸다. 다른 프로그램이 포트를 쥐고 있으면 구동기는 다음 포트를 쓴다.
- 셋째 줄이 없으면 `apps/macos`에서 `npm ci`를 한다(새 worktree는 원래 폴더의 `node_modules`를 복사해도 된다).

## 기능 지도

기능별 구동법과 증거는 `features/README.md`에서 고른다. 지도에 없는 기능을 증명했으면 그 기능 파일을 더한다.

## 증명

- 입력은 키·조합으로, 기능은 메뉴 명령 id로 한다. 내부 API로 문서를 직접 바꾸지 않는다.
- 조작 전후 화면을 모두 남긴다. 화면과 함께 `result.txt`와 쪽 수도 확인한다.
- 저장 왕복은 `result.hwpx`를 다시 열어 두 `result.txt`를 `diff`하고, 재개방 쪽 수와 배치 화면도 편집 직후와 견준다. 입력 자리는 화면을 확대해 그림·표에 가리지 않는지 본다.
- 타자 결함은 글을 넣은 상태와 지운 상태를 모두 본다. 칸은 지우면 엔진이 연 상태를 되살려 결함이 가려진다. 이 편집기로 저장해 다시 연 파일도 하나 본다(원본과 다른 처리를 탄다).
- 엔진 탐침으로 타자나 저장을 재면 Studio가 부르는 함수를 쓴다(엔진 트리의 `rhwp-studio/src/engine/command.ts`, 저장은 `rhwp-studio/src/main.ts`).
- 고치기 전과 견주려면 기준 커밋의 worktree에서 같은 단계를 한 번 더 돌린다. 새 worktree에는 `apps/macos/node_modules`가 없으니 복사하고, 자원은 빠른 빌드로 만든다.
- 화면을 비교할 때는 같은 문서·같은 엔진으로 두 번 찍어 실행 사이 차이(커서 깜박임)를 먼저 본다. 같은 이름의 `.hwp`와 `.hwpx`가 한 폴더에 있으면 `log.json`의 `doc`으로 어느 파일을 열었는지 확인한다.
- 닿지 못한 경로는 해 본 명령과 못 채운 전제를 적고 실패로 보고한다. 경로를 약하게 바꿔 통과시키지 않는다.

## 정리

구동기는 자기 창과 서버만 닫는다. 비정상으로 끝나 다음 실행이 포트를 못 잡으면 `lsof -nP -iTCP:47990-47999 -sTCP:LISTEN`에서 찾은 PID가 `drive.cjs`인지 확인하고 그것만 끝낸다. 다른 Electron을 이름으로 끄지 않는다. 증거 폴더는 지우지 않는다.
