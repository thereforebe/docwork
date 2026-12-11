"""Tests create their own Git repositories."""
import os
import subprocess

# 훅과 git rebase --exec가 넘기는 GIT_DIR·GIT_INDEX_FILE을 물려받으면 임시 저장소가 아니라 작업 중인 저장소에 쓴다.
# 빼고 남기는 변수는 editor/git-env.mjs와 같다.
local = subprocess.run(["git", "rev-parse", "--local-env-vars"], capture_output=True, text=True, check=True).stdout.split()
for name in set(local) - {"GIT_CONFIG_PARAMETERS", "GIT_CONFIG_COUNT"}:
    os.environ.pop(name, None)
