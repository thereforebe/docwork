#!/bin/sh
# 공유 원본은 macOS 앱이 아닌 docwork의 공통 준비 결과다.
set -eu
cd "$(dirname "$0")/../../.."
node editor/cli.mjs check-native ipad
