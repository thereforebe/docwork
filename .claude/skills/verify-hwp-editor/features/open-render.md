# F3 문서 열기와 쪽 그리기

## Sub-features
- HWP·HWPX 열기, 쪽 수, 쪽 그리기(CanvasKit)
- 열 때 뜨는 안내(로컬 글꼴 감지·문서 검증 안내)

## How to get to it (user POV)
[파일-열기] 또는 Finder에서 문서를 앱으로 연다.

## Driving it with drive.cjs
```bash
cd apps/macos
npx electron ../../.claude/skills/verify-hwp-editor/drive.cjs ../../output/verify-hwp-editor/F3-$(date +%H%M%S) \
  ../../apps/macos/static/studio/samples/biz_plan.hwp 'shot:page1'
```
증명: `log.json`의 `pageCount`가 기대 쪽 수이고 `error`가 없으며, `console`에 `렌더링 실패`가 없다. `00-open.png`에 첫 쪽 글이 보인다.

## Gotchas
- 구동기는 Studio 테스트 API `loadFile`로 문서 바이트를 넣는다. 실제 [파일-열기] 대화상자와 Finder 연결은 `apps/macos/scripts/window-check.cjs`·`menu-save-check.cjs`가 다룬다.
- 둘째 쪽 이후 화면은 구동기가 스크롤하지 않는다. 쪽별 화면이 필요하면 `output/hancom2022-verify/marks-20261205/editor-shot.cjs`(쪽 스크롤 캡처)를 쓴다.
