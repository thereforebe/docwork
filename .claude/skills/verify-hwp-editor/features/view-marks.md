# 부호 보기

사용자가 문단 부호나 조판 부호를 켜면 화면에 문단 끝·탭·개체 자리 표시가 보이고, 끄면 사라진다. 문서 내용은 바뀌지 않는다.

## Sub-features

- `marks-para`: 문단 부호 켜고 끄기.
- `marks-ctrl`: 조판 부호 켜고 끄기.
- `marks-no-change`: 켜고 꺼도 저장한 문서가 같다.

## How to get to it (user POV)

- 메뉴 보기 > 문단 부호, 보기 > 조판 부호.

## Driving it with drive.cjs

전제:

- '점검'이 통과한다.
- 문단과 탭이 있는 문서. 새 문서에 `text:a` `key:Tab` `text:b` `key:Enter` `text:c`로 만든다.

- **켜기 전.** `shot:plain`.
- **문단 부호.** `cmd:view:para-mark` 뒤 `shot:para`. 문단 끝마다 표시가 보인다.
- **조판 부호.** `cmd:view:ctrl-mark` 뒤 `shot:ctrl`. 탭 자리에 표시가 보인다.
- **끄기.** 두 명령을 한 번 더 실행하고 `shot:off`. `plain`과 같은 화면이다.
- **증거.** `result.txt`가 부호를 켜지 않은 같은 단계의 실행과 같다(`diff`).

## Gotchas

- 조판 부호(`view:ctrl-mark`)를 켜면 문단 부호도 함께 켜지고, 끄면 함께 꺼진다(Studio `view.ts`). 끌 때도 켤 때처럼 문단 부호 → 조판 부호 순서로 돌려야 처음 화면과 같아진다.
- 이 지도를 만들 때 구동해 보지 않은 경로다. 처음 돌릴 때 화면 차이와 기대값을 확인하고 이 줄을 지운다.
- 화면 비교 전에 같은 문서·같은 엔진으로 두 번 찍어 실행 사이 차이(커서 깜박임)를 먼저 본다.
