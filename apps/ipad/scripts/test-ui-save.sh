#!/usr/bin/env bash
# 원본 저장 UI 시험(#43 기기 확인 1·4·6·7·8)을 시뮬레이터의 파일 앱 위치에서 돌린다.
# 시험 파일(save-*.hwp)은 위치에 남는다. 공급자가 Mac 쪽 삭제를 목록에 반영하지 않으므로 지울 때는 파일 앱에서 지운다.
# 기본 위치는 '나의 iPad'. 다른 위치는 HWP_SAVE_DIR(그 위치의 Mac 쪽 폴더)·HWP_SAVE_PICKER(선택기 경로)를 직접 주고,
# 동기화가 있는 위치는 HWP_SAVE_WAIT(초, 기본 30)를 늘린다. 시뮬레이터와 Mac이 같은 Apple 계정이면 iCloud는:
#   HWP_SAVE_DIR="$HOME/Library/Mobile Documents/com~apple~CloudDocs/hwp-save-ui" HWP_SAVE_PICKER="iCloud Drive/hwp-save-ui" HWP_SAVE_WAIT=180
set -euo pipefail
: "${HWP_SIMULATOR_UDID:?시험 전용 iPad 시뮬레이터 ID를 HWP_SIMULATOR_UDID로 지정하세요.}"
cd "$(dirname "$0")/../../.."
if [ -z "${HWP_SAVE_DIR:-}" ]; then
  # '나의 iPad'는 group.com.apple.FileProvider.LocalStorage 앱 그룹 폴더다(폴더 이름이 시뮬레이터마다 달라 찾는다).
  storage=""
  for d in ~/Library/Developer/CoreSimulator/Devices/"$HWP_SIMULATOR_UDID"/data/Containers/Shared/AppGroup/*/; do
    [ "$(plutil -extract MCMMetadataIdentifier raw "$d.com.apple.mobile_container_manager.metadata.plist" 2>/dev/null)" = \
      group.com.apple.FileProvider.LocalStorage ] && storage="${d}File Provider Storage"
  done
  [ -d "$storage" ] || { echo "'나의 iPad' 폴더가 없음: 시뮬레이터에서 파일 앱을 한 번 열기" >&2; exit 1; }
  # 공급자는 Mac에서 만든 폴더를 목록에 올리지 않아 맨 위에 둔다(시험이 앱의 내보내기로 파일을 만든다).
  HWP_SAVE_DIR="$storage" HWP_SAVE_PICKER="나의 iPad"
fi
tests=(testSaveInPlaceTwiceWithoutPrompt testSaveInPlaceAfterExternalChange testPasswordSaveInPlace testCopiesSaveThroughExport)
# 인자로 시험 이름을 주면 그것만 돈다.
[ $# -gt 0 ] && tests=("$@")
only=(); for t in "${tests[@]}"; do only+=("-only-testing:EditorUITests/EditorUITests/$t"); done
TEST_RUNNER_HWP_SAVE_DIR="$HWP_SAVE_DIR" TEST_RUNNER_HWP_SAVE_PICKER="$HWP_SAVE_PICKER" TEST_RUNNER_HWP_SAVE_WAIT="${HWP_SAVE_WAIT:-30}" \
  bash apps/ipad/scripts/test-ui.sh "${only[@]}"
