---
name: verify-hwp-editor
description: docwork HWP/HWPX 편집기(macOS Electron 앱이 띄우는 rhwp Studio 페이지)를 실제 사용자 경로로 구동해 동작을 증명할 때 쓴다. 편집기 패치·Studio·apps/macos를 고친 뒤 "실제로 되는지" 화면·내보낸 문서·콘솔로 증거를 남겨야 할 때, 또는 한/글 2022와 같은 조작 결과를 편집기 쪽에서 재야 할 때 사용한다.
---

# verify-hwp-editor

대상은 사용자가 만지는 macOS 앱 화면이다. `apps/macos/static/`(release 산출물)을 `apps/macos/server.js`로 띄우고, `apps/macos/preload.cjs`를 넣은 Electron 창에서 Studio(`window.__hwpStudio`)를 연다. 웹앱(`web/`, NAS)과 iPad 앱도 같은 엔진을 쓰지만 이 스킬은 macOS 화면만 다룬다.

## Launch
1. 앱 자원(`apps/macos/static`, 직접 고치지 않음)이 지금 소스로 만든 것이어야 한다. 되풀이 확인은 빠른 빌드로 하고, 최종 증거만 release로 만든다(`editor/README.md` '빌드와 준비').
   ```bash
   npm run editor:native:fast   # 반복 확인용 빠른 빌드(준비 포함, 약 71초). 엔진·Studio를 바꾼 뒤에만
   npm run editor:native        # 최종 증거용 release 빌드(약 720초)
   npm run prepare:native       # release 빌드 뒤 앱 자원 생성
   ```
2. 구동은 한 번의 명령이다. 창을 띄우고, 단계를 실행하고, 증거를 쓰고, 자기 창과 서버만 닫고 끝난다. 따로 띄워 둘 서버는 없다.
   ```bash
   cd apps/macos
   npx electron ../../.claude/skills/verify-hwp-editor/drive.cjs ../../output/verify-hwp-editor/<실행 이름> <문서 경로|new> <단계>...
   ```
   - 준비 판정: 구동기가 `window.__hwpStudio`를 최대 60초 기다린 뒤 문서를 연다. 못 열면 `log.json`의 `error`에 `Studio 준비 안 됨`이 남고 종료 코드 1이다.
   - 마지막 줄 JSON(`{"out","pageCount","error","consoleErrors"}`)이 결과 요약이다.
   - `Error occurred in handler for 'start-screen'` 경고는 무시한다. `main.js` 없이 페이지만 띄워서 나는 것이고 기존 점검(`apps/macos/scripts/*-check.cjs`)도 같다.

## Doctor
구동 전, 또는 결과가 이상할 때 먼저 돌린다(읽기만 함).
```bash
node editor/cli.mjs check-native macos   # '네이티브 자원 일치: <engineId>'면 통과
lsof -nP -iTCP:47990-47999 -sTCP:LISTEN  # 구동기 포트. 끝난 뒤에도 남아 있으면 이전 실행이 비정상 종료한 것
```
- `artifact engine identity mismatch`면 release 빌드 뒤 `prepare:native`를 안 한 것이다. 지금 static은 이전 빌드라 새 변경을 증명하지 못한다.
- 빠른 자원이면 `check-native`는 거부한다. 구동기(`drive.cjs`)가 시작 때 자원이 지금 소스와 맞는지 확인하므로 따로 돌리지 않는다.
- 보고에는 어느 엔진(`check-native`의 engineId)으로 확인했는지 적는다. 빠른 빌드로 확인했으면 그렇다고 적는다.

## Drive
단계 문법은 `drive.cjs`의 `STEP_USAGE`가 원본이다. 인자 없이 실행하거나 모르는 단계를 주면 그 목록을 출력한다.

- 명령 id는 Studio 메뉴와 같다. 이 저장소에서 쓰이는 예: `view:para-mark`, `view:ctrl-mark`, `page:break`, `insert:bookmark`, `insert:hyperlink`, `insert:romanize`, `tool:sort`, `tool:personal-info-protect`, `security:password-set`. 전체 사용례는 `grep -oh "commands.execute('[a-z:-]*" apps/macos/scripts/*.cjs | sort -u`.
- 문서를 연 직후 구동기는 열려 있는 안내 대화상자(`.modal-overlay`, 예: '로컬 글꼴 감지')를 닫기 단추로 닫는다. 닫은 제목은 `log.json`의 `closedDialogs`에 남는다.
- 대화상자를 여는 명령은 `cmd:`로 열고 `click:<선택자>`로 고른 뒤 확인 단추를 누른다. 예: `cmd:insert:romanize` `click:input[name="char-convert-mode"][value="general"]` `click:.dialog-btn-primary`. 선택자는 `apps/macos/scripts/hancom2022-check.cjs`의 해당 부분에 있다.
- 커서는 문서 첫 위치에 있다. 표가 첫 문단인 문서는 커서가 입력을 받지 않는 곳에 있을 수 있다(`apps/macos/scripts/edit-check.cjs` 주석).

## Evidence
증거 폴더(`output/verify-hwp-editor/<실행 이름>/`, Git 제외)에 남는다.
- `shots/00-open.png`(연 직후), `shots/NN-<이름>.png`, `shots/99-final.png`
- `result.hwpx`: 마지막 상태를 Studio `exportHwpx()`로 내보낸 문서(저장 경로와 같은 직렬화)
- `result.txt`: `result.hwpx`의 `Contents/section*.xml` 글자. `apps/macos/scripts/hwpx-text.cjs`가 XML 파서로 뽑는다. 문단마다 한 줄이고, 탭은 `\t`로 적고, `&amp;` 같은 엔터티는 풀어서 적는다. 표 칸 문단은 그 표를 가진 문단 줄 다음에 온다.
- `log.json`: 실행한 단계, `pageCount`, 경고·오류 콘솔, 닫은 대화상자, 오류

증명 기준:
- 사용자 경로로 조작한다. 내부 API로 문서 모델을 직접 바꾸지 않는다. 입력은 CDP 키·조합, 기능은 메뉴 명령 id로 한다.
- 조작 전후 화면을 모두 남긴다(`00-open`과 `shot:` 단계). 마지막 화면만으로 판정하지 않는다.
- 화면과 함께 부수 효과(`result.hwpx`·`result.txt`의 내용, `pageCount`)를 확인한다.
- 화면 비교는 같은 문서·같은 엔진에서 두 번 이상 찍어 실행 사이 차이(커서 깜박임 4×26 화소)를 먼저 본다. 같은 이름의 `.hwp`와 `.hwpx`가 한 폴더에 있으면 어느 파일을 열었는지 `log.json`의 `doc`으로 확인한다(공유 메모리 `auto:docwork:capture-same-stem-hwp-hwpx`).

## Cleanup
- 구동기는 끝날 때 자기가 띄운 창과 서버만 닫는다(`win.destroy()`, `server.close()`). 다른 Electron·앱 프로세스를 이름으로 끄지 않는다.
- 비정상 종료로 Doctor의 `lsof`에 포트가 남았으면 그 PID만 끝낸다(`kill <PID>`). 그 PID가 이 구동기(`drive.cjs`)인지 `ps -p <PID> -o command=`로 먼저 확인한다.
- 증거 폴더는 지우지 않는다. 다 쓴 증거 정리는 저장소 doc-sync 규칙(휴지통으로 이동)을 따른다.

## Helpers
- `drive.cjs`(이 폴더, 실행 권한 있음): 위 Launch·Drive·Evidence를 한 번에 한다. 사용법은 Launch 2.
- 기능별 구동 예는 `features/README.md`.
