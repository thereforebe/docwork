# 지름길 장부(shortcut debt)

코드 주석 `shortcut:`(옛 표기 `ponytail:`)이 원본이고 이 장부는 파생 자료다. 주석과 다르면 주석을 따른다.
다시 만들기(저장소 루트, `.gitignore` 경로 제외):

```bash
git grep --no-index --exclude-standard -nE '(#|//|/[*]) ?(shortcut|ponytail):'
```

확인 2026-12-03 · Mac: 표시 67개(같은 문구 3쌍 포함), 트리거 없는 표시 23개. 줄 번호는 그날 기준이다.

## 우선순위 기준

- **P1**: 실패가 소리 없이 틀린 값(판정 지표·운영 데이터)을 내거나, 주석의 트리거가 관찰될 수 없는 것. 바로 고친다.
- **P2**: 한계가 실제 결과에 닿을 수 있고 트리거가 관찰 가능한 것. 트리거가 보이면 고친다. 측정 도구는 발생 수를 세어 둔다.
- **P3**: 기능 범위 표시("X 없음")나 근거 대기. 사용자 요청이나 한/글 대조 근거가 생길 때 다룬다. 트리거 없는 표시는 이 장부의 기준을 트리거로 본다.

## P1 — 해결함(2026-12-03)

- `tools/hancom_layout_probe.rs`(옛 686행), segs.json 쓰기 실패를 무시함. 같은 출력 폴더를 다시 쓰면 앞 실행 파일이 남아 줄 지표(`tools/hancom_lineseg.py`, LY_C)가 옛 값을 읽을 수 있었음.
  - 해결: 실패하면 `SEGS_WRITE_FAILED` 로그를 남기고 파일을 지워 `segs-missing`으로 드러냄. summary 형식은 그대로임.
  - 확인: 측정 트리 사본(`comp/w39/clean/tests/cases/`)에도 같은 수정을 넣고 2문서로 실행함. 출력 json 9개가 `comp/w78p/Q`와 바이트 동일. segs 경로를 폴더로 막은 문서에서 로그가 남음.
- `src/docanalyzer/web/app.py:425`, 유휴 큐 예외를 `pass`로 삼켜 "로그에 보이면 backoff" 트리거가 관찰될 수 없었음.
  - 해결: 예외를 `logging.exception`으로 남김. 트리거는 "같은 로그가 반복되면"이 됨(P2로 남음).
  - 확인: `tests/test_web.py` 54개 통과. NAS 반영은 다음 push 때임.

## P2 — 트리거가 보이면 고침

측정 도구(지표에 닿음):
- `tools/hancom_pdf_glyphs.py:366`, Form XObject 안은 따라가지 않음. 확인 2026-12-03: pdf-v3 2,400건 중 skipped 합 3(1건, 원인 미분리, Form 상한 3). 트리거: skipped가 늘면 원인을 나눠 Form이면 재귀로 바꿈.
- `tools/hancom_compare.py:226`, 여러 글자 글리프 run(`len`) 건너뜀. 확인 2026-12-03: pdf-v3 2,400건 0건. 트리거: 0이 아니게 되면.
- `tools/hancom_compare.py:172`, 글꼴 쌍은 상위 50개 확인분만. 트리거: 새 묶음 fonts.tsv 상위에 같은 쌍이 보이면(미집계).
- `tools/hancom_layout_probe.rs:165`, 경로 클립 건너뜀. 트리거: 그림이 경로 클립에 자주 들면(미집계: 렌더 트리를 출력에 남기지 않음).
- `tools/hancom_layout_probe.rs:205`, 회전 그림은 외접 사각형. 트리거: 회전 그림이 지표에 많이 들면(미집계, 같은 이유).
- `tools/hancom_layout_probe.sh:30`, 오프라인 고정. 트리거: 패치가 새 크레이트를 더하면.
- `tools/hft_build.py:62`, 한 수준 안 블록을 파일 순서로 씀. 트리거: 저장·조합 블록이 섞인 글꼴(require가 실패시킴).

한/글 일치 엔진 패치(`editor/patches/wasm/`, 트리거 = 반례·한/글 근거):
- `rhwp-hancom-blank-host-stacked-topbottom-line.patch:69`, `:196`, 세로 쌓음 모형. 트리거: 가로로 나란한 표.
- `rhwp-hancom-body-hangul-no-break-tolerance.patch:128`, 글상자도 true. 트리거: 그 경로가 허용 오차 채움을 쓰게 되면.
- `rhwp-hancom-cell-empty-float-picture-line.patch:111`, 그림·마지막 문단만. 트리거: 반례.
- `rhwp-hancom-cell-squeeze.patch:116`, 첫 공백 run 폭 하나. 트리거: run마다 폭이 다른 사례.
- `rhwp-hancom-control-line-before-tac.patch:12`, 첫 개체 뒤 컨트롤 줄 안 만듦. 트리거: 내어쓰기 경로를 찾으면.
- `rhwp-hancom-figure-space-hang.patch:12`, 한글 글자 단위 문단만. 트리거: 어절 모드 반례.
- `rhwp-hancom-float-after-tac.patch:49`, `:50`, `:51`, 오프셋 0·마지막 TAC 표·글자 없는 호스트만. 트리거: 각 경우의 한/글 근거.
- `rhwp-hancom-font-line-height.patch:93`, 실측 계수표. 트리거: 새 글꼴 표본.
- `rhwp-hancom-frame-line-end-tolerance.patch:29`, 실측 범위 제한. 트리거: 이를 가르는 한/글 요청.
- `rhwp-hancom-inline-table-justify-stored-lines.patch:23`, 압축 줄·Split 마지막 줄 제외. 트리거: 원장에 실패가 보이면.
- `rhwp-hancom-object-line-spacing.patch:274`, 마지막 슬롯 끝 사용. 트리거: 저장값과 갈리면.
- `rhwp-hancom-page-end.patch:427`, 표 이어짐은 종전 여유. 트리거: 한/글과 다르게 나오면.
- `rhwp-hancom-pdf-text-layer.patch:12`, 글자 수가 다르면 안 냄. 트리거: 측정에 보이면.
- `rhwp-hancom-reflow-caption-ladder.patch:32`(W77R), 모든 열기·모든 캡션 종류에서 HWP3 변형 앞 간격 보정 없음(지금 `hwp3_variant_flow_spacing_before`가 항등이라 결과 같음). 트리거: 그 보정이 값을 바꾸게 되면 프로파일을 넘김. W79(2026-12-03)에서 틀린 전제 문구를 고침.
- `rhwp-hancom-reflow-caption-ladder.patch:18`(W77R), 일부 문단만 다시 만든 캡션은 건너뛴 문단에 간격만 주고 높이는 주지 않음. 확인 2026-12-03: discovery 779 발생 0(W79 진단). 트리거: 그런 캡션이 나오면 한/글 근거로 다룸. 현재 동작 고정 시험 `w77_chain_skipped_middle_paragraph_pins_current_ladder`.
- `rhwp-hancom-tac-host-spacing-once.patch:47`(W78), owns_tac_band 호스트의 앞 글자 줄 이월은 앞 글자 줄이 없는 `ft.total_height`에서 그 높이를 빼고 포함 간격도 그대로 둠. 확인 2026-12-03: discovery 779 발생 0(W79 진단). 트리거: 그런 문서가 나오면 한/글 근거로 빼기와 포함 간격을 함께 고침.
- `rhwp-hancom-substitute.patch:107`, 대체 출처 구분 안 함. 트리거: 출처 표시가 생기면.

앱·운영:
- `src/docanalyzer/web/app.py:425`, 유휴 큐 고정 1분 재시도. 트리거: `idle queue tick failed` 로그가 반복되면 backoff를 더함.
- `src/docanalyzer/web/index.py:18`, 모든 파일에 한 한도. 트리거: NAS에서 큰 정상 파일이 시간 초과되면.
- `web/src/main.ts:18`, 탭 수 고정 상한. 트리거: 기기 메모리에 여유가 있으면.
- `apps/ipad/HwpEditor/LoopbackServer.swift:10` = `apps/macos/server.js:126`, 포트 47823~47832. 트리거: 모두 사용 중 실패가 보이면.
- `apps/ipad/HwpEditor/EditorViewController+Open.swift:93`, 메인 스레드 해석 30개. 트리거: 느린 파일 공급자.
- `apps/macos/main.js:135`, Studio 열기·다른 이름 저장은 다시 열기 목록에서 빠짐. 트리거: Studio 열기를 호스트로 넘기는 패치.
- `packages/native-host/host.js:49`, `modal-overlay` class에 기댐. 트리거: Studio가 열림 이벤트를 주면.
- `editor/patches/studio/rhwp-canvaskit-keep-fonts-studio.patch:257`, 지운 면 재생성 누수. 트리거: 상한을 넘나드는 세션이 잦으면.
- `editor/patches/studio/rhwp-edit-render-studio.patch:54`, 재시도 8번째에서 멈춤. 트리거: 더 필요하면.
- `agent-memory projects/docwork/tools/desktop-offload/dw-offload:26`, Mac Docker 필요. 트리거: Docker 없이 오프로드할 일이 잦아지면.

## P3 — 기능 범위·근거 대기(사용자 요청·한/글 대조 근거가 생길 때)

트리거 없음(`no-trigger`, 23개):
- Studio: `rhwp-canvaskit-keep-fonts-studio.patch:11` = `rhwp-typing-render-studio.patch:6`(먼 쪽 새 글꼴은 다시 열 때까지 대체 글꼴), `rhwp-edit-doc-info-studio.patch:139` = `rhwp-edit-table-tools-studio.patch:162`(표 거절·뒤집기·표 안 표 없음), `rhwp-edit-fields-studio.patch:336`(색인을 커서 자리에), `rhwp-edit-mail-merge-studio.patch:48`(자료 원본·출력 일부 없음), `rhwp-edit-memo-studio.patch:47`(모양 유지 선택 없음), `rhwp-edit-templates-studio.patch:403`(모양 일부 속성만), `rhwp-hancom-keys-studio.patch:349`(TAC 묶음 단위 이동).
- 편집 엔진(`editor/patches/wasm/`): `rhwp-edit-doc-info.patch:481`(원고지 문장 부호 칸), `rhwp-edit-fields.patch:510`·`:596`·`:652`·`:724`·`:987`(날짜 형식·참조 대상·차례·색인 범위), `rhwp-edit-followup.patch:673`(블록 내용 검증 미확인), `rhwp-edit-navigation.patch:108`(본문만 찾음), `rhwp-edit-table-tools.patch:150`·`:157`·`:223`(구역 전체 접기·글상자 제외·zones 지움), `rhwp-edit-text-convert.patch:356`(글상자 제외), `rhwp-inline-object-delete.patch:430`(전역 한 칸 상태, WASM 단일 스레드라 안전).
- 도구: `tools/hft_convert.py:90`(고유 힌팅 미포함, `hft_hint`로 대체).

트리거 있음:
- `editor/patches/studio/rhwp-edit-basics-studio.patch:220`(저장 형식 검증 뒤 추가), `editor/patches/wasm/rhwp-edit-drop-cap.patch:109`(글꼴별 폭이 필요하면), `rhwp-edit-numbering.patch:100`(필요하면 원본 시작값만), `rhwp-edit-security.patch:116`(필요해지면 경로 편집), `rhwp-edit-vertical.patch:320`(격자 칸 수를 조판에 넣음, 시점 미정), `rhwp-edit-vertical.patch:947`(여러 쪽 세로쓰기 PDF 대조가 가능해지면).
