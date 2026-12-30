# 글 입력

사용자가 새 문서나 연 문서에 한글(조합 과정을 거침)과 영문을 치고, Enter로 문단을 나누고, Backspace로 지운다. 친 글은 화면과 저장한 문서에 같은 순서로 남는다.

## Sub-features

- `type-hangul`: 한글 조합(초성→음절→받침)을 거쳐 확정한 글자가 커서 자리에 들어간다.
- `type-latin`: 조합 없는 글자가 그대로 들어간다.
- `type-enter`: Enter가 문단을 나눈다.
- `type-backspace`: Backspace가 커서 앞 글자 하나를 지운다.

## How to get to it (user POV)

- 앱에서 새 문서(⌥N, 메뉴 파일 > 새 문서. ⌘N은 한컴 연속 키의 앞 키라 새 문서가 아니다)를 열고 친다.
- 기존 문서를 열고 커서를 옮긴 뒤 친다.

## Driving it with drive.cjs

전제:

- '점검'이 통과한다.
- 새 문서로 시작한다(커서는 첫 자리).

- **한글 조합.** `ime:ㅎ,하,한` `ime:ㄱ,그,글`. 화면 첫 줄에 '한글'.
- **문단 나누기.** `key:Enter`. 커서가 둘째 문단으로 간다.
- **영문.** `text:abc`. 둘째 문단에 'abc'.
- **지우기.** `key:Backspace`. 둘째 문단이 'ab'가 된다.
- **증거.** 전후 `shot:`을 넣는다. 한 번에: `new 'ime:ㅎ,하,한' 'ime:ㄱ,그,글' 'shot:hangul' 'key:Enter' 'text:abc' 'key:Backspace' 'shot:typed'`. `result.txt`가 두 줄 `한글`·`ab`이고, `log.json`의 `pageCount`가 1, `error`가 없다.

## Gotchas

- `ime:`는 CDP가 만든 조합이다. 실제 macOS 입력기(자판 전환, 후보 창)는 거치지 않는다. 입력기 고유의 결함은 사람이 확인한다.
- 연 문서에서 커서는 저장된 자리에서 시작한다. 다른 문단으로는 `key:ArrowDown`을 되풀이해 옮기고, 글이 어디 들어갔는지는 `result.txt`로 본다.
- 표 칸에서 글을 지우면 엔진이 연 상태를 되살려 결함이 가려질 수 있다. 칸 타자는 넣은 상태와 지운 상태를 모두 본다.
