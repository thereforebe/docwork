# 지름길 장부(shortcut debt)

코드 주석 `shortcut:`(옛 표기 `ponytail:`)이 원본이고 이 장부는 파생 자료다. 주석과 다르면 주석을 따른다.
다시 만들기(저장소 루트, `.gitignore` 경로 제외):

```bash
git grep --no-index --exclude-standard -nE '(#|//!?|/[*]|^[+]?[[:space:]]*[*]|[.][[:space:]]) ?(shortcut|ponytail):'
```

파일마다 표시 수가 이 장부와 같은지 `editor/tests/repo-rules.test.mjs`가 본다. 줄 번호는 적지 않고, 한 파일에 둘 이상이면 파일 이름 뒤에 `N곳`을 적는다. 2026-12-03 장부(67개)에 있던 한/글 일치·편집 엔진 패치의 표시 대부분은 공개 저장소 시작본(334fb05)에 이미 없다(옛 장부: `git show c01b2c9:docs/shortcut-debt.md`).

## 우선순위 기준

- **P1**: 실패가 소리 없이 틀린 값(판정 지표·운영 데이터)을 내거나, 주석의 트리거가 관찰될 수 없는 것. 바로 고친다. 현재 없음(2026-12-03 두 건 해결: `tools/hancom_layout_probe.rs` segs.json 쓰기 실패, `src/docanalyzer/web/app.py` 유휴 큐 예외 삼킴).
- **P2**: 한계가 실제 결과에 닿을 수 있고 트리거가 관찰 가능한 것. 트리거가 보이면 고친다. 측정 도구는 발생 수를 세어 둔다.
- **P3**: 기능 범위 표시("X 없음")나 근거 대기. 사용자 요청이나 한/글 대조 근거가 생길 때 다룬다. 트리거 없는 표시는 이 장부의 기준을 트리거로 본다.

## P2 — 트리거가 보이면 고침

측정 도구(지표에 닿음):
- `tools/hancom_pdf_glyphs.py`, Form XObject 안은 따라가지 않음. 확인 2026-12-03: pdf-v3 2,400건 중 skipped 합 3. 트리거: skipped가 늘면 원인을 나눠 Form이면 따라간다.
- `tools/hancom_compare.py` 2곳. 여러 글자 글리프 run(`len`) 건너뜀. 확인 2026-12-03: pdf-v3 2,400건 0건. 트리거: 0이 아니게 되면.
  - 글꼴 쌍은 상위 50개 확인분만. 트리거: 새 묶음 fonts.tsv 상위에 같은 쌍이 보이면(미집계).
- `tools/hancom_layout_probe.rs` 3곳. 경로 클립 건너뜀. 트리거: 그림이 경로 클립에 자주 들면(미집계: 렌더 트리를 출력에 남기지 않음).
  - 둥근 모서리도 네 변 전체. 트리거: 둥근 테두리가 M8 손실에 크게 들면(미집계).
  - 회전 그림은 외접 사각형. 트리거: 회전 그림이 지표에 많이 들면(미집계).
- `tools/pr-review.mjs`, 목록마다 100개까지만 봄. 트리거: 넘는 PR이 생기면(도구가 실패로 알림).
- `tools/engine_test.py` 2곳. 오프라인 고정. 트리거: 패치가 새 크레이트를 더하면.
  - `samples/`·`mydocs/` include 자료가 바뀐 것은 보지 않음. 트리거: 그 자료를 고쳐 다시 짓는 일이 생기면.
- `tools/hft_build.py`, 한 수준 안 블록을 파일 순서로 씀. 트리거: 저장·조합 블록이 섞인 글꼴(require가 실패시킴).

한/글 일치 엔진 패치(`editor/patches/wasm/`, 트리거 = 반례·한/글 근거):
- `rhwp-hancom-float-after-tac.patch` 3곳, 오프셋 0·마지막 TAC 표·글자 없는 호스트만. 트리거: 각 경우의 한/글 근거, 또는 composer 줄 배정 단위.
- `rhwp-hancom-frame-line-end-tolerance.patch`, 실측 범위(줄 끝 토큰·상자 양 끝)로 제한. 트리거: 이를 가르는 한/글 요청.

앱·운영:
- `src/docanalyzer/web/app.py`, 유휴 큐 고정 1분 재시도. 트리거: `idle queue tick failed` 로그가 반복되면 backoff를 더함.
- `src/docanalyzer/web/index.py` 3곳. 모든 파일에 한 한도. 트리거: NAS에서 큰 정상 파일이 시간 초과되면.
  - 미색인 문서 목록은 처음 500건과 총건수만. 트리거: 500건 뒤를 봐야 하는 일이 생기면 쪽 넘김을 더함.
  - 중복 문서 목록도 처음 500건과 묶음·문서 수만. 트리거: 같은 조건.
- `web/src/main.ts`, 탭 수 고정 상한. 트리거: 기기 메모리에 여유가 있으면.
- `apps/ipad/HwpEditor/LoopbackServer.swift` = `apps/macos/server.js`, 포트 47823~47832. 트리거: 모두 사용 중 실패가 보이면.
- `apps/ipad/HwpEditor/EditorViewController+Open.swift`, 메인 스레드 해석 30개. 트리거: 느린 파일 공급자.
- `checks/ipad-ui/EditorUITests.swift`, 실기기 로컬 네트워크 허용을 시험 앱을 앞으로 불러 받는 커뮤니티 우회. 트리거: 허용 창이 안 뜨면 창구를 devicectl 파일 복사로 바꿈.
- `apps/ipad/HwpEditor/EditorViewController+Save.swift` 2곳.
  - 원본 저장 조정 15초 고정. 트리거: 진단 `lastInPlaceSave`가 느린 SMB의 정상 저장에서 timeout.
  - 선택기로 저장한 직후 첫 ⌘S는 바깥 변경을 확인하지 않음. 트리거: 공급자(iCloud·SMB)가 복사 뒤 수정 시각을 안정되게 주는 것을 확인하면.
- `apps/ipad/HwpEditor/EditorViewController+Navigation.swift`, 선택기·공유 시트를 닫고 0.5초 뒤 한 번 웹 화면 초점을 되돌림. 트리거: 닫힘이 늦어 초점이 안 돌아오는 기기가 보이면 dismiss 완료 처리로.
- `packages/native-host/host.js`, `modal-overlay` class에 기댐. 트리거: Studio가 열림 이벤트를 주면.

편집 기능 패치·CI:
- `editor/patches/studio/rhwp-search-jump-studio.patch`, 한 문단 안에서는 글의 일치를 그 문단에 놓인 표의 칸보다 먼저 봄(엔진 검색 순서). 트리거: 표 뒤에 글이 이어지는 문단에서 뒤쪽 글로 간다는 말이 나오면 엔진 순서를 고침.
- `editor/patches/wasm/rhwp-edit-line-numbers.patch`, 앞 쪽 줄 수를 쪽 나눔 결과로 셈(렌더 때 다시 짠 줄 수와 다르면 쪽 경계에서 번호가 어긋날 수 있음). 트리거: 그런 어긋남이 보이면.
- `.github/workflows/ci.yml`, 실행기 디스크를 빌드 앞에서 비우고 끝나기를 기다리지 않음. 트리거: 디스크 부족 실패가 나오면.
- `apps/macos/scripts/compose-doc.cjs`, 표 칸은 값마다 문단 수만 맞추고 칸 위치는 보지 않음. 트리거: 칸이 서로 바뀌는 결함이 나오면 행·열로 맞춤.
- `editor/tests/repo-rules.test.mjs`, tsc의 CommonJS 출력만 알아봄. 트리거: 다른 생성 파일이 패치에 섞이면.

## P3 — 기능 범위·근거 대기(트리거 없음, `no-trigger` 15개)

- `editor/patches/studio/rhwp-canvaskit-keep-fonts-studio.patch` = `rhwp-typing-render-studio.patch`, 캐럿에서 먼 쪽 새 글꼴은 다시 열 때까지 대체 글꼴.
- `editor/patches/studio/rhwp-edit-doc-info-studio.patch` = `rhwp-edit-table-tools-studio.patch`, 크기 고정·개체 보호 표 거절, 셀 테두리 방향 뒤집기, 표 안 표 없음.
- `editor/patches/wasm/rhwp-edit-table-tools.patch` = `rhwp-edit-text-convert.patch`, 글상자 안은 보지 않음.
- `editor/patches/studio/rhwp-edit-fields-studio.patch`, 사용자 정의 탭 없음, 글자·셀 모양 복사 안 함.
- `editor/patches/studio/rhwp-edit-inline-marks-studio.patch` = `rhwp-edit-memo-studio.patch`, 숨은 설명은 한컴의 별도 편집 화면 대신 여러 줄 입력란(글자 모양 없음).
- `editor/patches/studio/rhwp-edit-navigation-studio.patch`, 줄 찾기 없음.
- `editor/patches/studio/rhwp-edit-table-tools-studio.patch` = `rhwp-edit-text-convert-studio.patch`, 글자처럼 취급한 개체가 든 문단은 거절.
- `editor/patches/studio/rhwp-edit-text-convert-studio.patch`, 셀 안 문단·중첩 표 정렬 없음.
- `editor/patches/wasm/rhwp-edit-mail-merge.patch`, 메일 머지 필드가 아닌 `{{…}}` 글자만 맞춤, 출력은 화면(새 문서)만.
- `tools/hft_convert.py`, 고유 HFT 힌팅 미포함(`hft_hint`로 대체).
