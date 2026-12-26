"""고친 제품 코드를 한 덩어리씩 되돌린 사본에서 시험이 실패하는지 본다. 되돌려도 통과하면 그 변경은 어느 시험도 보지 않는다.

사용: python3 tools/unseen_changes.py <커밋 또는 범위> <경로 ...> -- <시험 명령 ...>
  예: python3 tools/unseen_changes.py origin/main...HEAD web/src -- node --test 'web/scripts/*.test.mjs'
TypeScript·JavaScript·Python을 본다. rhwp 엔진 패치는 tools/patch_mutants.py가 본다.
작업 트리는 건드리지 않는다: 커밋한 내용의 사본 셋에서 나눠 돌린다. 커밋하지 않은 변경은 보지 않는다.
시험할 수 없는 줄은 그 줄에 `시험 없음(YYYY-MM-DD까지): 까닭`을 적는다. 병합하는 사람이 보고 받아들인다.
"""
from __future__ import annotations  # macOS의 python3은 3.9다

import ast
import datetime
import re
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from queue import Queue

CODE = (".ts", ".mjs", ".cjs", ".js", ".py")
EXEMPT = re.compile(r"시험 없음\((\d{4}-\d\d-\d\d)까지\): \S")
# 자료형·주석·빈칸을 뺀 실행 코드
STRIP = "let s='';process.stdin.setEncoding('utf8').on('data',d=>s+=d).on('end',()=>process.stdout.write(require('node:module').stripTypeScriptTypes(s).replace(/(^|\\s)\\/\\/.*$/gm,'').replace(/\\s+/g,'')))"


def git(folder: Path | str, *args: str, **options) -> str:
    return subprocess.run(["git", "-C", str(folder), *args], check=True, capture_output=True, encoding="utf-8", **options).stdout


def runs(name: str, text: str) -> str:
    if name.endswith(".py"):
        return ast.dump(ast.parse(text))
    return subprocess.run(["node", "--no-warnings", "-e", STRIP], input=text, check=True, capture_output=True, encoding="utf-8").stdout


def changes(folder: Path | str, revisions: str, paths: list[str]) -> list[tuple[str, int, str]]:
    span = [revisions] if ".." in revisions else [revisions + "^", revisions]
    diff = git(folder, "diff", "--no-color", "--no-ext-diff", "--no-renames", "--diff-filter=M", "-U0", *span, "--", *paths)
    found = []
    for part in re.split(r"^(?=diff --git )", diff, flags=re.M)[1:]:
        header, *hunks = re.split(r"^(?=@@ )", part, flags=re.M)
        name = re.search(r"^\+\+\+ b/(.+)$", header, re.M)[1]
        if name.endswith(CODE) and not re.search(r"(^|/)test", name):
            found += [(name, int(re.match(r"@@ -\S+ \+(\d+)", hunk)[1]), header + hunk) for hunk in hunks
                      if not any(until >= str(datetime.date.today()) for until in EXEMPT.findall(hunk))]
    return found


def main(argv: list[str]) -> int:
    if "--" not in argv[3:-1]:
        print(__doc__, file=sys.stderr)
        return 2
    split = argv.index("--")
    revisions, paths, command = argv[1], argv[2:split], argv[split + 1:]
    repo = git(".", "rev-parse", "--show-toplevel").strip()
    found = changes(repo, revisions, paths)
    if not found:
        print("되돌려 볼 제품 변경이 없다")
        return 0
    end = git(repo, "rev-parse", re.split(r"\.\.\.?", revisions)[-1] or "HEAD").strip()
    with tempfile.TemporaryDirectory(prefix="unseen-") as temp:
        copies: Queue[Path] = Queue()
        for index in range(min(3, len(found))):
            copy = Path(temp, str(index))
            git(repo, "clone", "-q", "--shared", "--no-checkout", repo, str(copy))
            git(copy, "checkout", "-q", end)
            copies.put(copy)

        def passes(change: tuple[str, int, str] | None) -> bool:
            copy = copies.get()
            try:
                if change:
                    file = copy / change[0]
                    now = file.read_text(encoding="utf-8")
                    git(copy, "apply", "-R", "--unidiff-zero", "-", input=change[2])
                    if runs(change[0], now) == runs(change[0], file.read_text(encoding="utf-8")):
                        return False  # 실행되는 것이 같다
                return subprocess.run(command, cwd=copy, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0
            finally:
                git(copy, "reset", "-q", "--hard")
                copies.put(copy)

        if not passes(None):
            print("되돌리지 않은 사본에서 시험이 통과하지 않아 견줄 수 없다", file=sys.stderr)
            return 2
        with ThreadPoolExecutor(copies.qsize()) as pool:
            unseen = [change for change, passed in zip(found, pool.map(passes, found)) if passed]
    for name, line, diff in unseen:
        print(f"안 보는 변경  {name}:{line}\n" + diff[diff.index("@@ "):])
    print(f"제품 변경 {len(found)}곳 중 시험이 보지 않는 것 {len(unseen)}곳")
    return 1 if unseen else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
