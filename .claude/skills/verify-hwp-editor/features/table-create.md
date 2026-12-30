# 표 만들기

사용자가 표 대화상자로 줄·칸 수를 정해 표를 넣고, 칸에 글을 치고, Tab으로 다음 칸으로 옮긴다. 넣은 표와 칸의 글이 화면과 저장한 문서에 남는다.

## Sub-features

- `table-dialog`: 표 만들기 대화상자가 열리고 확인으로 표가 들어간다.
- `table-type`: 칸에 친 글이 그 칸에 들어간다.
- `table-tab`: Tab이 다음 칸으로 옮긴다.

## How to get to it (user POV)

- 메뉴 표 > 표 만들기(Ctrl+N, T).
- 도구 상자의 표 단추.

## Driving it with drive.cjs

전제:

- '점검'이 통과한다.
- 새 문서로 시작한다.

- **대화상자.** `cmd:table:create` 뒤 `shot:dialog`. 표 만들기 대화상자가 보인다.
- **표 넣기.** `click:.dialog-btn-primary` 뒤 `shot:table`. 기본 줄·칸 수의 표가 보이고 커서가 첫 칸에 있다.
- **칸에 글.** `text:A1` `key:Tab` `text:B1` 뒤 `shot:cells`. 첫 줄 두 칸에 'A1', 'B1'.
- **증거.** `result.txt`에 `A1`·`B1`이 차례로 있다(표 칸 문단도 한 줄씩).

## Gotchas

- 이 지도를 만들 때 구동해 보지 않은 경로다. 대화상자의 확인 단추 선택자와 기본 줄·칸 수를 처음 돌릴 때 확인하고 이 줄을 지운다.
- 칸 글을 지우는 결함은 엔진이 연 상태를 되살려 가려질 수 있다. 넣은 상태와 지운 상태를 모두 본다.
- 글자처럼 취급한 표가 있는 문단은 조판이 다른 길을 탄다. 그 결함을 볼 때는 `samples/tac-case-001.hwp` 같은 표본을 연다.
