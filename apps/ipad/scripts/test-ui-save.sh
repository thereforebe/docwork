#!/usr/bin/env bash
# 원본 저장 UI 시험(#43 기기 확인 1·4·6·7·8)을 파일 앱 위치에서 돌린다.
# 시험은 위치 폴더의 파일을 Mac 쪽 창구(save-host.py)로 읽고 쓴다. 실기기의 시험 실행 앱은 Mac 파일을 직접 못 읽기 때문이다.
# 시험 파일(save-*.hwp)은 위치에 남는다. '나의 iPad' 공급자는 Mac 쪽 삭제를 목록에 반영하지 않으므로 지울 때는 파일 앱에서 지운다.
# 시뮬레이터(HWP_SIMULATOR_UDID): 기본 위치는 '나의 iPad'.
# 실기기(HWP_DEVICE_UDID): Mac에서도 보이는 위치를 HWP_SAVE_DIR(그 위치의 Mac 쪽 폴더)·HWP_SAVE_PICKER(선택기 경로)로 준다.
# 동기화가 있는 위치는 HWP_SAVE_WAIT(초, 기본 30)를 늘린다. iPad와 Mac이 같은 Apple 계정이면 iCloud는:
#   HWP_SAVE_DIR="$HOME/Library/Mobile Documents/com~apple~CloudDocs/hwp-save-ui" HWP_SAVE_PICKER="iCloud Drive/hwp-save-ui" HWP_SAVE_WAIT=180
# 시험 파일의 원본 샘플은 HWP_SAVE_SAMPLE(apps/ipad/web/studio/samples의 이름, 기본 biz_plan.hwp)로 바꾼다. HWPX면 HWPX로 저장한다.
# 실기기는 iPad가 Mac과 같은 네트워크에 있어야 하고(창구 주소는 en0, 다르면 HWP_SAVE_HOST_IP), 첫 실행에 로컬 네트워크 허용을 시험이 누른다.
set -euo pipefail
cd "$(dirname "$0")/../../.."
if [ -n "${HWP_DEVICE_UDID:-}" ]; then
  : "${HWP_SAVE_DIR:?실기기는 Mac에서도 보이는 위치의 폴더를 HWP_SAVE_DIR로 지정하세요.}" "${HWP_SAVE_PICKER:?HWP_SAVE_PICKER도 지정하세요.}"
  address=0.0.0.0 ip="${HWP_SAVE_HOST_IP:-$(ipconfig getifaddr en0)}"
else
  : "${HWP_SIMULATOR_UDID:?시험 전용 iPad 시뮬레이터 ID를 HWP_SIMULATOR_UDID로(실기기는 HWP_DEVICE_UDID로) 지정하세요.}"
  address=127.0.0.1 ip=127.0.0.1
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
fi
[ -d "$HWP_SAVE_DIR" ] || { echo "위치 폴더가 없음: $HWP_SAVE_DIR" >&2; exit 1; }
port="${HWP_SAVE_PORT:-8765}"
python3 apps/ipad/scripts/save-host.py "$HWP_SAVE_DIR" apps/ipad/web/studio/samples "$address" "$port" &
server=$!
trap 'kill $server 2>/dev/null || true' EXIT
for _ in $(seq 20); do curl -fs "http://127.0.0.1:$port/ping" >/dev/null && break; sleep 0.5; done
curl -fs "http://127.0.0.1:$port/ping" >/dev/null || { echo "창구가 뜨지 않음(포트 $port)" >&2; exit 1; }
tests=(testSaveInPlaceTwiceWithoutPrompt testSaveInPlaceAfterExternalChange testPasswordSaveInPlace testSaveInPlaceWhileLocationUnreachable testCopiesSaveThroughExport)
# 인자로 시험 이름을 주면 그것만 돈다.
[ $# -gt 0 ] && tests=("$@")
only=(); for t in "${tests[@]}"; do only+=("-only-testing:EditorUITests/EditorUITests/$t"); done
TEST_RUNNER_HWP_SAVE_HOST="http://$ip:$port" TEST_RUNNER_HWP_SAVE_PICKER="$HWP_SAVE_PICKER" TEST_RUNNER_HWP_SAVE_WAIT="${HWP_SAVE_WAIT:-30}" \
TEST_RUNNER_HWP_SAVE_SAMPLE="${HWP_SAVE_SAMPLE:-biz_plan.hwp}" \
  bash apps/ipad/scripts/test-ui.sh "${only[@]}"
