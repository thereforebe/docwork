#!/usr/bin/env bash
set -euo pipefail
# 실기기는 HWP_DEVICE_UDID(xcrun xctrace list devices의 ID)로 돌린다. 시험용 앱을 프로젝트 번들 ID로 개발 서명해 설치한다.
if [ -n "${HWP_DEVICE_UDID:-}" ]; then
  destination=(-destination "id=$HWP_DEVICE_UDID" -allowProvisioningUpdates -collect-test-diagnostics never) # 실기기 실패 진단 수집은 10분 가까이 걸림
else
  : "${HWP_SIMULATOR_UDID:?시험 전용 iPad 시뮬레이터 ID를 HWP_SIMULATOR_UDID로(실기기는 HWP_DEVICE_UDID로) 지정하세요.}"
  destination=(-destination "platform=iOS Simulator,id=$HWP_SIMULATOR_UDID")
fi
cd "$(dirname "$0")/../../.."
node editor/cli.mjs check-native ipad
mkdir -p output/ipad-ui
result_dir=$(mktemp -d "$PWD/output/ipad-ui/run.XXXXXX")
echo "iPad UI 검사 결과: $result_dir"
# 시험마다 10분, 따로 늘린 시험(executionTimeAllowance)은 30분에서 끊고 다음 시험으로 넘어간다. 멈춘 시험은 스스로 끝나지 않아
# 실기기 실행 둘이 84분·174분을 돌았고 사용자가 화면을 보고 알려 주었다(2026-12-18~20). 통과한 시험 가운데 가장 긴 것은 16분이다.
xcodebuild -quiet -project apps/ipad/HwpEditor.xcodeproj -scheme EditorUITests \
  -test-timeouts-enabled YES -default-test-execution-time-allowance 600 -maximum-test-execution-time-allowance 1800 \
  "${destination[@]}" \
  -derivedDataPath output/ipad-ui/DerivedData -resultBundlePath "$result_dir/tests.xcresult" \
  -parallel-testing-enabled NO test "$@" 2>&1 | tee "$result_dir/xcodebuild.log" || {
  # 실기기는 앱을 새로 설치한 뒤 첫 실행마다 iPad 암호를 받아야 자동화 모드가 켜진다(2026-12-19, 15회).
  if grep -qE 'Timed out while enabling automation mode|may need to be unlocked' "$result_dir/xcodebuild.log"; then
    echo "시험 시작 실패: iPad 잠금을 풀고 암호를 입력한 뒤 같은 명령을 다시 실행하세요. 시험 여러 개는 이름을 한 번에 넘겨 암호 입력을 한 번으로 줄입니다." >&2
  fi
  exit 1
}
