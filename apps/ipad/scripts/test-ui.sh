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
xcodebuild -quiet -project apps/ipad/HwpEditor.xcodeproj -scheme EditorUITests \
  "${destination[@]}" \
  -derivedDataPath output/ipad-ui/DerivedData -resultBundlePath "$result_dir/tests.xcresult" \
  -parallel-testing-enabled NO test "$@"
