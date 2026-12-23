#!/bin/sh
# MCP 서버 시험. 의존성을 이미지와 같은 해시 목록으로 새 가상환경에 깔아 돈다(웹앱의 가상환경에는 mcp가 없다). CI와 로컬이 이 명령을 쓴다.
# Python 3.13 이상이 필요하다. python3이 더 낮으면 PYTHON=<경로> sh mcp/test.sh
set -eu
cd "$(dirname "$0")"
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
"${PYTHON:-python3}" -m venv "$dir/venv"
pip="$dir/venv/bin/pip install --quiet --disable-pip-version-check"
$pip --require-hashes -r requirements.txt
$pip pytest
"$dir/venv/bin/python" -m pytest -q test_server.py
