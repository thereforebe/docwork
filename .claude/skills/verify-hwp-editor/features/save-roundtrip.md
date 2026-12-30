# 저장 왕복

사용자가 편집한 문서를 HWPX로 저장하고 다시 열면 글과 문단이 그대로다. 이 편집기로 저장한 파일은 원본과 다른 처리를 타므로, 다시 연 파일에서 같은 조작을 한 번 더 본다.

## Sub-features

- `save-hwpx`: 편집한 문서를 HWPX로 낸다.
- `reopen-same`: 낸 파일을 다시 열면 문단마다 글이 같다.
- `reopen-edit`: 다시 연 파일에서도 편집이 같은 결과를 낸다.

## How to get to it (user POV)

- 메뉴 파일 > 저장(⌘S) 또는 파일 > HWPX로 저장….
- Finder나 메뉴 파일 > 열기로 그 파일을 다시 연다.

## Driving it with drive.cjs

전제:

- '점검'이 통과한다.
- 첫 실행 `<A>`와 다시 여는 실행 `<B>`의 이름을 따로 정한다.

- **편집하고 내기.** `drive.cjs ../../output/verify-hwp-editor/<A> new 'ime:ㅎ,하,한' 'key:Enter' 'text:abc' 'shot:edited'`. 구동기가 끝에 `<A>/result.hwpx`와 `<A>/result.txt`를 쓴다.
- **다시 열기.** `drive.cjs ../../output/verify-hwp-editor/<B> ../../output/verify-hwp-editor/<A>/result.hwpx 'shot:reopened'`. `<B>/log.json`의 `doc`이 `<A>/result.hwpx`다.
- **비교.** 저장소 루트에서 `diff output/verify-hwp-editor/<A>/result.txt output/verify-hwp-editor/<B>/result.txt`. 출력이 없다. 두 `pageCount`가 같다.
- **다시 연 파일에서 편집.** `<B>` 실행에 같은 편집 단계를 더해 `<A>`와 결과를 견준다.

## Gotchas

- 구동기의 `result.hwpx`는 Studio의 `exportHwpx()`로 낸다. 저장 대화상자, 파일 쓰기, 원본 형식(HWP) 유지는 거치지 않는다. 그 경로는 `apps/macos/scripts/file-dialog-check.cjs`와 `menu-save-check.cjs`가 대화상자를 대신해 보고, 실제 ⌘S는 사람이 확인한다.
- 같은 이름의 `.hwp`와 `.hwpx`가 한 폴더에 있으면 `log.json`의 `doc`으로 어느 파일을 열었는지 확인한다.
- 우리 엔진으로 다시 연 결과는 HWP·HWPX 저장 형식이 맞다는 근거가 아니다. 형식을 바꾼 변경은 한/글 2022가 저장한 파일의 구조와 대조한다(저장소 `AGENTS.md`).
