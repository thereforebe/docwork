# 쪽 나누기

사용자가 커서 자리에서 쪽을 나누면 뒤의 글이 다음 쪽 맨 위에서 시작하고 쪽 수가 하나 는다.

## Sub-features

- `break-insert`: 쪽 나누기를 넣으면 쪽 수가 는다.
- `break-text-after`: 나눈 뒤 친 글이 새 쪽에 놓인다.
- `break-undo`: 되돌리기로 쪽 수가 돌아온다.

## How to get to it (user POV)

- 메뉴 쪽 > 쪽 나누기(Ctrl+Enter).

## Driving it with drive.cjs

전제:

- '점검'이 통과한다.
- 새 문서로 시작한다.

- **앞 글.** `text:first`. 1쪽에 'first'.
- **쪽 나누기.** `cmd:page:break` 뒤 `shot:broken`. 커서가 2쪽 맨 위로 간다.
- **뒤 글.** `text:second` 뒤 `shot:second`. 2쪽에 'second'.
- **증거.** 한 번에: `new 'text:first' 'cmd:page:break' 'text:second' 'shot:second'`. `log.json`의 `pageCount`가 2이고, `result.txt`에 `first`·`second`가 차례로 있다.
- **되돌리기.** 같은 실행 끝에 `cmd:edit:undo`를 두 번 더하면(글, 쪽 나누기) `pageCount`가 1이다.

## Gotchas

- 이 지도를 만들 때 구동해 보지 않은 경로다. 처음 돌릴 때 단계와 기대값을 확인하고 이 줄을 지운다.
- 화면은 커서를 따라간다. 1쪽을 다시 찍으려면 `key:Control+Home`처럼 커서를 그리로 옮긴다.
- 쪽 나누기가 든 문단이 `result.txt`에서 빈 줄로 나올 수 있다. 줄 수보다 글의 순서를 본다.
