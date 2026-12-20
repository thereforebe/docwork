# iPad 실기기 UI 시험: 아직 시험하지 못한 항목

10쪽 공공문서 작성 시험(`testComposeTenPagePublicDocument`, 2026-12-19~20, 1~34차)과 그 결과로 고친 문제를 검증하는 시험(`testTableTabAndCreateDialog`)에서 다루지 못했거나 고치지 못한 것이다.
실행은 `apps/ipad/README.md`의 `test-ui-save.sh` 실기기 예에 시험 이름을 붙인다. 작성 시험은 iCloud 동기화가 3분을 넘기도 해 `HWP_SAVE_WAIT=600`으로 돌렸다(약 30분). 시험하거나 고치면 이 목록에서 지운다.

## 발견했지만 고치지 못한 것

- XCUITest의 키 하나가 앱이 쉬기를 120초씩 기다리는 멈춤(작성 시험 28·29·32·33차, 매번 다른 자리: 각주 뒤 문서 끝 이동, 서식 막대 글자 크기 칸에 초점이 간 뒤, 표 칸 입력 중). 34차(2026-12-20)는 15분에 끝까지 통과했다. 시험은 키·글자 하나가 30초를 넘으면 화면과 돌고 있는 애니메이션 목록(진단 `animations`)을 남기고 멈춘다. 평소에도 캐럿 깜박임(`UIView: _uitcvba`, `UIImageView: opacity`, `GlowContainerView`)은 늘 돌고 있어, 멈춘 순간의 목록과 비교해야 원인을 가릴 수 있다.

## 키보드

- 실제 키보드(Magic Keyboard)에서 ⌘↑↓·Home·⌘End·⌘PageUp/PageDown·⌃PageUp/PageDown·Escape(각주에서 나오기)·⌘Enter(쪽 나누기)가 편집기에 닿는지. XCUITest가 보내는 이 키들은 편집기에 닿지 않았지만, 그 키 입력은 앱 창(`EditorWindow.sendEvent`)도 거치지 않아(27차, 입력한 글은 들어갔는데 창이 받은 키 기록이 비어 있음) 실제 키보드와 같은지 알 수 없다. 확인 방법: 실제 키보드로 그 키를 누르고 문서 위치가 바뀌는지 본다. 안 되면 ⌘A·⌘S처럼 창에서 받아 넘기는 수정(로컬 브랜치 `backup/ipad-keyboard-forwarding`)을 실제 키보드로 시험한다.
- 화상 키보드만으로 작성. 시험은 하드웨어 키 입력(XCUITest `typeKey`·`typeText`)으로만 했다. 시뮬레이터의 화면 자판 시험(`testKoreanSoftwareKeyboard`)은 Simulator 앱 I/O → Keyboard에서 Connect Hardware Keyboard를 꺼야 돈다(설정 파일만 바꿔서는 자판이 올라오지 않았다).
- 공유 시트·알림창 말고 다른 창(Studio 안 대화상자는 닫을 때 편집 입력으로 초점을 돌림)을 닫은 뒤의 초점. 인쇄 공유 시트(`testPrintSheetKeepsKeyboardFocus`)와 메뉴·도구 막대(`testMenuKeepsKeyboardFocus`)는 실기기 30차에서 통과했다.

## 저장

- SMB 위치에 '다른 이름으로 저장'하고 이어서 ⌘S로 그 파일에 쓰기. iCloud Drive만 시험했다. 16차에는 내보내기 선택기의 위치 목록에 SMB 서버가 보이지 않아 저장하지 못했다.
- 파일 앱에서 제자리로 연 문서를 선택기로 다른 파일에 저장한 뒤의 ⌘S. 새 파일에 쓰고 앞 파일은 그대로여야 한다. 번호가 겹쳐 앞 파일에 쓰는 경합은 코드에서 막았다(`InPlaceTarget(id: -seq)`).
- 선택기로 저장한 직후 첫 ⌘S의 '다른 곳에서 바뀐 파일' 확인은 일부러 건너뛴다(`docs/shortcut-debt.md`). 그사이 다른 기기에서 바뀐 경우.
- 북마크를 만들 수 없는 저장 위치(다른 앱의 파일 공급자 등). 코드로는 번호 없이 알려 Studio가 파일 핸들을 비우므로(`completeHostSave`의 `currentFileHandle = null`) 다음 ⌘S가 선택기로 간다. 그런 위치를 실제로 써 보지 못했다.

## 편집

- 표 마지막 줄 둘째 칸에서 오른쪽 화살표가 표 밖으로 나감(22차 1회). 다시 보지 못해 원인을 찾지 않았다.
- 꼬리말에 엉뚱한 글자 `y`가 들어감(19차 1회). 그때는 꼬리말 편집에서 나오지 못한 상태였다.
- 손가락으로 서식 도구 막대·글자 모양 창을 써서 서식 바꾸기. 도구 막대를 누른 뒤 입력이 이어지는 것은 시뮬레이터 `testMenuKeepsKeyboardFocus`로 봤지만 서식 결과는 보지 않았다(진단에 글자 모양이 없다).
- 쪽 번호 모양 바꾸기, 그림. 머리말·미주·글상자는 시뮬레이터 `testHeaderAndEndnoteByMenu`·`testTextboxByMenu`로 넣고 글을 쓰는 것까지 봤다.
- 머리말·꼬리말 편집을 닫으면 캐럿이 그 쪽 본문 첫 문단 시작으로 간다(원본 `page:headerfooter-close`, 시뮬레이터에서 본문 끝에서 머리말을 넣고 닫은 뒤 친 글이 문서 앞에 들어감). 한/글 2022가 닫은 뒤 캐럿을 어디에 두는지 Windows에서 재 보고 정한다. 25·26차 작성 시험에서 이어 쓴 글이 문서 앞에 들어간 것도 같은 원인일 수 있다.

## 결과 확인

- 저장한 파일을 한/글 2022에서 열어 쪽 수·표·각주·꼬리말 쪽 번호를 대조. 우리 엔진으로 다시 연 결과만 봤다.
- 10쪽보다 큰 문서를 만들 때의 입력 지연. 9쪽 작성에서 화면 반영 중앙값 22~43ms였다.
- 다른 iPad 기종·iPadOS 버전. iPad Pro 13(M4)·iPadOS 27.2에서만 시험했다.
