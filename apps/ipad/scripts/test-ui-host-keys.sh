#!/usr/bin/env bash
# testHancomHardwareKeys를 Mac 키 입력으로 실행한다(XCTest typeKey는 시뮬레이터에서 수정키를 빠뜨린다).
# Simulator에 하드웨어 키보드를 연결하고, 시험이 ready 파일을 쓰면 osascript로 ⌥⇧↑·⌘K·D를 보낸다.
# - Simulator의 "Send Keyboard Input to Device"(가로채기)를 켜면 osascript의 합성 키가 기기에 닿지 않아 쓰지 않는다.
# - ⌘K는 Simulator 메뉴 "Toggle Software Keyboard" 단축키라 실행 동안 ⌃⌥⇧⌘K로 바꾼다(NSUserKeyEquivalents, 끝나면 실행 전 값으로 되돌림).
# - 끝나면 하드웨어 키보드 연결을 끈다(화면 자판 시험은 연결을 끈 상태에서 돈다).
# 필요: 이 명령을 실행하는 앱의 손쉬운 사용 권한, 화면 잠금 해제, 시험 중 다른 창을 앞으로 가져오지 않기. Simulator를 다시 시작한다.
set -euo pipefail
: "${HWP_SIMULATOR_UDID:?시험 전용 iPad 시뮬레이터 ID를 HWP_SIMULATOR_UDID로 지정하세요.}"
cd "$(dirname "$0")/../../.."
mkdir -p output/ipad-ui
dir=$(mktemp -d "$PWD/output/ipad-ui/host-keys.XXXXXX")
window="$(xcrun simctl list devices | sed -n "s/^ *\(.*\) ($HWP_SIMULATOR_UDID).*/\1/p")"

start_simulator() {
  killall Simulator 2>/dev/null && sleep 3 || true
  xcrun simctl boot "$HWP_SIMULATOR_UDID" 2>/dev/null || true
  open -a Simulator --args -CurrentDeviceUDID "$HWP_SIMULATOR_UDID"
  for _ in $(seq 60); do
    osascript -e "tell application \"System Events\" to tell process \"Simulator\" to count (windows whose name starts with \"$window\")" 2>/dev/null | grep -qx '[1-9]' && return
    sleep 1
  done
  echo "Simulator 기기 창이 열리지 않음(화면 잠금 확인)" >&2; exit 1
}

# 메뉴의 켜짐 표시를 접근성으로 읽을 수 없어 Simulator 설정값으로 판정한다.
hardware_keyboard() {
  local now
  now=$(defaults read com.apple.iphonesimulator DevicePreferences 2>/dev/null \
    | awk -v id="\"$HWP_SIMULATOR_UDID\"" '$1==id{f=1} f&&/ConnectHardwareKeyboard/{gsub(/[^0-9]/,"");print;exit}')
  [ "${now:-0}" = "$1" ] && return
  osascript -e 'tell application "Simulator" to activate' \
    -e 'tell application "System Events" to tell process "Simulator" to click menu item "Connect Hardware Keyboard" of menu 1 of menu item "Keyboard" of menu 1 of menu bar item "I/O" of menu bar 1' >/dev/null
}

restore() {
  hardware_keyboard 0 || true
  if [ -n "$saved_keys" ]; then defaults write com.apple.iphonesimulator NSUserKeyEquivalents "$saved_keys"
  else defaults delete com.apple.iphonesimulator NSUserKeyEquivalents 2>/dev/null || true; fi
  kill "${sender:-}" 2>/dev/null || true
}
# 사용자가 따로 둔 Simulator 단축키는 실행 전 값 그대로 되돌린다.
saved_keys=$(defaults export com.apple.iphonesimulator - | plutil -extract NSUserKeyEquivalents xml1 -o - - 2>/dev/null || true)
trap restore EXIT
defaults write com.apple.iphonesimulator NSUserKeyEquivalents -dict-add "Toggle Software Keyboard" '@~^$k'
start_simulator
hardware_keyboard 1

# 시험이 ready를 쓸 때마다(반복 실행이면 회차마다) 키를 한 번 보낸다. key code는 물리 키(126 ↑, 40 K, 2 D).
while true; do
  until [ -e "$dir/ready" ]; do sleep 0.5; done
  rm "$dir/ready"
  osascript <<'AS'
tell application "Simulator" to activate
delay 1
tell application "System Events"
  key code 126 using {option down, shift down}
  delay 1
  key code 40 using command down
  delay 0.3
  key code 2
end tell
AS
  touch "$dir/done"
done &
sender=$!

TEST_RUNNER_HWP_HOST_KEYS_DIR="$dir" bash apps/ipad/scripts/test-ui.sh \
  -only-testing:EditorUITests/EditorUITests/testHancomHardwareKeys "$@"
