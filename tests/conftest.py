"""Tests create their own Git repositories."""
import os

# 훅과 git rebase --exec가 넘기는 GIT_DIR·GIT_INDEX_FILE을 물려받으면 임시 저장소가 아니라 작업 중인 저장소에 쓴다.
for name in [name for name in os.environ if name.startswith("GIT_")]:
    del os.environ[name]
