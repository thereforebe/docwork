# 쪽 나누기

사용자가 커서 자리에서 쪽을 나누면 뒤의 글이 다음 쪽 맨 위에서 시작하고 쪽 수가 하나 는다.

## Sub-features

- `break-insert`: 쪽 나누기를 넣으면 쪽 수가 는다.
- `break-text-after`: 나눈 뒤 친 글이 새 쪽에 놓인다.
- `break-undo`: 되돌리기로 쪽 수가 돌아온다.

## How to get to it (user POV)

- 메뉴 쪽 > 쪽 나누기(⌘J). 본문에서는 ⌘Enter도 같다(메뉴 표시와 ⌘Enter는 소스로 본 것).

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

- 표 칸·머리말·꼬리말·각주 안에서는 쪽을 나누지 않고 본문에서만 된다고 알린다(소스로 본 것, 구동하지 않음).
- 화면은 커서를 따라간다. 1쪽을 다시 찍으려면 `key:Control+Home`처럼 커서를 그리로 옮긴다.
- 쪽 나누기는 뒤 문단의 속성이라 `result.txt`에 빈 줄을 만들지 않는다.
