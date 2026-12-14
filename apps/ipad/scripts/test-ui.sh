#!/usr/bin/env bash
set -euo pipefail
: "${HWP_SIMULATOR_UDID:?시험 전용 iPad 시뮬레이터 ID를 HWP_SIMULATOR_UDID로 지정하세요.}"
cd "$(dirname "$0")/../../.."
node editor/cli.mjs check-native ipad
mkdir -p output/ipad-ui
result_dir=$(mktemp -d "$PWD/output/ipad-ui/run.XXXXXX")
echo "iPad UI 검사 결과: $result_dir"
xcodebuild -quiet -project apps/ipad/HwpEditor.xcodeproj -scheme EditorUITests \
  -destination "platform=iOS Simulator,id=$HWP_SIMULATOR_UDID" \
  -derivedDataPath output/ipad-ui/DerivedData -resultBundlePath "$result_dir/tests.xcresult" \
  -parallel-testing-enabled NO test "$@"
