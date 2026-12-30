"""고친 제품 코드를 한 덩어리씩 되돌린 사본에서 시험이 실패하는지 본다. 되돌려도 통과하면 그 변경은 어느 시험도 보지 않는다.

사용: python3 tools/unseen_changes.py <커밋 또는 범위> <경로 ...> -- <시험 명령 ...>
  예: python3 tools/unseen_changes.py origin/main...HEAD web/src -- node --test 'web/scripts/*.test.mjs'
TypeScript·JavaScript·Python을 본다. rhwp 엔진 패치는 tools/patch_mutants.py가 본다.
작업 트리는 건드리지 않는다: 커밋한 내용의 사본 셋에서 나눠 돌린다. 커밋하지 않은 변경과 새 파일은 보지 않는다.
되돌리면 문법이 깨지는 덩어리와, 지우기만 해서 되살려도 시험이 통과하는 덩어리는 알리기만 한다. 되돌려 시험이 끝나지 않으면 시험이 본 것이다.
시험할 수 없는 덩어리는 그 안에 `시험 없음(YYYY-MM-DD까지): 까닭`을 적는다. 새 예외는 사용자가 보고 받아들이고(pr-review.mjs가 병합을 막는다), 기한이 지나면 이 도구가 실패한다.
"""
from __future__ import annotations  # macOS의 python3은 3.9다

import ast
import datetime
import os
import re
import signal
import subprocess
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from queue import Queue

CODE = (".ts", ".mjs", ".cjs", ".js", ".py")
EXEMPT = re.compile(r"시험 없음\((\d{4}-\d\d-\d\d)까지\): \S")
TODAY = str(datetime.date.today())
RUNNING: set[subprocess.Popen] = set()
# 훅과 git rebase --exec가 넘기는 GIT_DIR를 물려받으면 사본이 아니라 작업 중인 저장소를 고친다(editor/git-env.mjs와 같다).
LOCAL = set(subprocess.run(["git", "rev-parse", "--local-env-vars"], check=True, capture_output=True, encoding="utf-8").stdout.split())
ENV = {name: value for name, value in os.environ.items() if name not in LOCAL - {"GIT_CONFIG_PARAMETERS", "GIT_CONFIG_COUNT"}}
# 자료형·주석·빈칸을 뺀 실행 코드(Python은 docstring도 뺀다)
STRIP = "let s='';process.stdin.setEncoding('utf8').on('data',d=>s+=d).on('end',()=>process.stdout.write(require('node:module').stripTypeScriptTypes(s).replace(/^\\s*\\/\\*[^]*?\\*\\/|\\/\\*.*?\\*\\//gm,'').replace(/(^|\\s)\\/\\/.*$/gm,'').replace(/\\s+/g,'')))"


def git(folder: Path | str, *args: str, **options) -> str:
    return subprocess.run(["git", "-C", str(folder), "-c", "core.quotePath=false", *args], check=True, capture_output=True, encoding="utf-8", env=ENV, **options).stdout


def runs(name: str, text: str) -> str:
    if name.endswith(".py"):
        tree = ast.parse(text)
        for node in ast.walk(tree):
            if isinstance(node, (ast.Module, ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef)) and ast.get_docstring(node) is not None:
                del node.body[0]
        return ast.dump(tree)
    return subprocess.run(["node", "--no-warnings", "-e", STRIP], input=text, check=True, capture_output=True, encoding="utf-8").stdout


def changes(folder: Path | str, revisions: str, paths: list[str]) -> list[tuple[str, int, str]]:
    span = [revisions] if ".." in revisions else [revisions + "^", revisions]
    diff = git(folder, "diff", "--no-color", "--no-ext-diff", "--no-renames", "--diff-filter=M", "-U0", *span, "--", *paths)
    found = []
    for part in re.split(r"^(?=diff --git )", diff, flags=re.M)[1:]:
        header, *hunks = re.split(r"^(?=@@ )", part, flags=re.M)
        name = re.search(r"^\+\+\+ b/(.+?)\t?$", header, re.M)[1]
        if name.endswith(CODE) and not re.search(r"(^|/)test", name):
            found += [(name, int(re.match(r"@@ -\S+ \+(\d+)", hunk)[1]), header + hunk) for hunk in hunks
                      if not any(row[:1] == "+" and EXEMPT.search(row) for row in hunk.splitlines())]
    return found


def finish(command: list[str], folder: Path, limit: float | None, log=subprocess.DEVNULL) -> int | None:
    """종료 코드. 제한 시간을 넘기면 시험이 띄운 것까지 끊고 None."""
    process = subprocess.Popen(command, cwd=folder, env=ENV, stdout=log, stderr=log, start_new_session=True)
    RUNNING.add(process)
    try:
        return process.wait(limit)
    except subprocess.TimeoutExpired:
        return None
    finally:
        stop(process)


def stop(process: subprocess.Popen) -> None:
    if process.poll() is None:
        os.killpg(process.pid, signal.SIGKILL)
        process.wait()
    RUNNING.discard(process)


def main(argv: list[str]) -> int:
    if "--" not in argv[3:-1]:
        print(__doc__, file=sys.stderr)
        return 2
    split = argv.index("--")
    revisions, paths, command = argv[1], argv[2:split], argv[split + 1:]
    repo = git(".", "rev-parse", "--show-toplevel").strip()
    found = changes(repo, revisions, paths)
    end = git(repo, "rev-parse", re.split(r"\.\.\.?", revisions)[-1] or "HEAD").strip()
    listed = subprocess.run(["git", "-C", repo, "grep", "-nE", "시험 없음\\([0-9-]+까지\\)", end, "--", *paths], capture_output=True, encoding="utf-8", env=ENV).stdout
    expired = [row for row in listed.splitlines() if not re.search(r"(^|/)test", row.split(":", 2)[1]) and any(until < TODAY for until in EXEMPT.findall(row))]
    for row in expired:
        print("기한이 지난 예외  " + row.split(":", 1)[1])
    if not found:
        print("되돌려 볼 제품 변경이 없다(새 파일은 보지 않는다)")
        return 1 if expired else 0
    with tempfile.TemporaryDirectory(prefix="unseen-") as temp:
        copies: Queue[Path] = Queue()
        for index in range(min(3, len(found))):
            copy = Path(temp, str(index))
            git(repo, "clone", "-q", "--shared", "--no-checkout", repo, str(copy))
            git(copy, "checkout", "-q", end)
            copies.put(copy)
        started = time.monotonic()
        with open(Path(temp, "log"), "w+", encoding="utf-8", errors="replace") as log:
            if finish(command, copies.queue[0], None, log) != 0:
                log.seek(0)
                print("되돌리지 않은 사본에서 시험이 통과하지 않아 견줄 수 없다\n" + log.read()[-4000:], file=sys.stderr)
                return 2
        limit = 10 + 5 * (time.monotonic() - started)

        def judge(change: tuple[str, int, str]) -> str:
            name, _, diff = change
            copy = copies.get()
            try:
                now = (copy / name).read_text(encoding="utf-8")
                git(copy, "apply", "-R", "--unidiff-zero", "-", input=diff)
                try:
                    if runs(name, now) == runs(name, (copy / name).read_text(encoding="utf-8")):
                        return ""  # 실행되는 것이 같다
                except (SyntaxError, subprocess.CalledProcessError):
                    return "판정 못 함"
                if finish(command, copy, limit) != 0:
                    return ""
                return "안 보는 변경" if re.search(r"^\+", diff[diff.index("@@ "):], re.M) else "안 보는 삭제"
            finally:
                git(copy, "reset", "-q", "--hard")
                copies.put(copy)

        with ThreadPoolExecutor(copies.qsize()) as pool:
            try:
                verdicts = list(pool.map(judge, found))
            except BaseException:  # Ctrl-C나 종료 신호에도 시험을 남기지 않는다
                pool.shutdown(wait=False, cancel_futures=True)
                for process in list(RUNNING):
                    stop(process)
                raise
    for (name, line, diff), verdict in zip(found, verdicts):
        if verdict:
            print(f"{verdict}  {name}:{line}\n" + diff[diff.index("@@ "):])
    unseen = verdicts.count("안 보는 변경")
    print(f"제품 변경 {len(found)}곳 중 시험이 보지 않는 것 {unseen}곳, 판정하지 못한 것 {verdicts.count('판정 못 함')}곳, 시험이 보지 않는 삭제 {verdicts.count('안 보는 삭제')}곳")
    return 1 if unseen or expired else 0


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(143))
    sys.exit(main(sys.argv))
