"""엔진 패치의 제품 변경을 한 덩어리씩 뺀 엔진에서 시험이 실패하는지 본다. 빼도 통과하면 그 변경은 어느 시험도 보지 않는다.

사용: python3 tools/patch_mutants.py <트리> <패치 이름> -- <cargo test 인자 ...>
  예: python3 tools/patch_mutants.py output/<폴더>/merge wasm/rhwp-edited-tac-table-growth.patch -- --lib -- tac_host_rows
트리는 patch-stack.mjs checkout으로 펼친 것이고 건드리지 않는다(고친 파일만 컨테이너에 얹는다). 덩어리마다 엔진을 다시 컴파일해 1분쯤 걸린다.
빼면 컴파일되지 않는 덩어리(새로 더한 함수처럼 다른 곳이 부르는 것)는 판정하지 못한다. 그런 함수 안의 조건은 손으로 바꿔 본다.
"""
from __future__ import annotations  # macOS의 python3은 3.9다

import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

ENGINE_TEST = Path(__file__).with_name("engine_test.py")


def git(tree: Path, *args: str, check: bool = True, **options) -> str:
    return subprocess.run(["git", "-C", str(tree), *args], check=check, capture_output=True, encoding="utf-8", **options).stdout


def product_changes(tree: Path, commit: str) -> list[tuple[str, int, str]]:
    """시험, 주석, use만 바꾼 덩어리는 뺀다. 새로 만든 파일은 빼 볼 수 없어 diff를 비워 둔다."""
    changes = []
    diff = git(tree, "show", "--format=", "--no-color", "--no-ext-diff", "--src-prefix=a/", "--dst-prefix=b/", "-U1", commit, "--", "src/**.rs", "crates/**.rs")
    for part in re.split(r"^(?=diff --git )", diff, flags=re.M)[1:]:
        header, *hunks = re.split(r"^(?=@@ )", part, flags=re.M)
        path = re.search(r"^\+\+\+ b/(.+)$", header, re.M)
        if not path or re.search(r"(^|[/_])tests?\.rs$|/tests/", path[1]):
            continue
        if "--- /dev/null" in header:
            changes.append((path[1], 1, ""))
            continue
        text = git(tree, "show", f"{commit}:{path[1]}")
        tests = [range(text.count("\n", 0, m.start()) + 1, text.count("\n", 0, m.end()) + 2)
                 for m in re.finditer(r"^#\[cfg\(test\)\]\nmod \w+ \{\n.*?^\}", text, re.M | re.S)]
        for hunk in hunks:
            line, changed = int(re.match(r"@@ -\S+ \+(\d+)", hunk)[1]), []
            for row in hunk.splitlines()[1:]:
                if row[:1] in "+-" and row[1:].strip() and not row[1:].strip().startswith(("//", "use ", "pub use ")):
                    changed.append(line)
                line += row[:1] != "-"
            if changed and not any(changed[0] in lines for lines in tests):
                changes.append((path[1], changed[0], header + hunk))
    return changes


def run_engine(tree: Path, cargo: list[str], overlay: dict[str, Path]) -> tuple[int, str]:
    mounts = [arg for path, file in overlay.items() for arg in ("-v", f"{file}:/src/{path}:ro")]
    # 덩어리마다 최적화 3은 9분, 1은 5분, 0은 1분 걸린다(첫 빌드는 7분).
    speed = ["-e", "CARGO_PROFILE_RELEASE_TEST_INCREMENTAL=true", "-e", "CARGO_PROFILE_RELEASE_TEST_OPT_LEVEL=0"]
    done = subprocess.run([sys.executable, str(ENGINE_TEST), str(tree), *mounts, *speed, "--", *cargo],
                          env={**os.environ, "DOCWORK_TARGET_SUFFIX": "-mutant"}, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    return done.returncode, done.stdout.decode(errors="replace")


def main(argv: list[str]) -> int:
    if len(argv) < 5 or argv[3] != "--":
        print(__doc__, file=sys.stderr)
        return 2
    tree, patch, cargo = Path(argv[1]).resolve(), argv[2], argv[4:]
    commit = next((line[:40] for line in git(tree, "log", "--format=%H %s").splitlines() if line[41:] == patch), None)
    changes = product_changes(tree, commit) if commit else []
    if not changes:
        print(f"{patch}: 빼 볼 제품 변경이 없다(커밋 제목은 lock의 패치 이름이다)", file=sys.stderr)
        return 2
    unseen = undecided = 0
    # Docker가 공유하는 폴더여야 하므로 트리 옆에 둔다.
    with tempfile.TemporaryDirectory(prefix="mutants-", dir=tree.parent) as temp:
        for name, line, diff in [(None, 0, ""), *changes]:
            if name and not diff:
                undecided += 1
                print(f"판정 못 함  {name}  새로 만든 파일이라 빼 볼 수 없다")
                continue
            # 앞에서 바꾼 파일도 새 시각으로 다시 얹어야 cargo가 되돌린 내용으로 짓는다.
            overlay = {}
            for index, path in enumerate(dict.fromkeys(path for path, _, _ in changes)):
                overlay[path] = Path(temp, f"{index}.rs")
                overlay[path].write_text((tree / path).read_text(encoding="utf-8"), encoding="utf-8")
            if name:
                work = Path(temp, "work", name)
                work.parent.mkdir(parents=True, exist_ok=True)
                work.write_text((tree / name).read_text(encoding="utf-8"), encoding="utf-8")
                undone = subprocess.run(["git", "apply", "-R", "--unidiff-zero", "-"], cwd=Path(temp, "work"), input=diff, capture_output=True, encoding="utf-8",
                                        env={**os.environ, "GIT_CEILING_DIRECTORIES": str(tree.parent)})
                if undone.returncode != 0:
                    undecided += 1
                    print(f"판정 못 함  {name}:{line}  뒤 패치가 같은 자리를 고쳐 뺄 수 없다")
                    continue
                overlay[name].write_text(work.read_text(encoding="utf-8"), encoding="utf-8")
            code, log = run_engine(tree, cargo, overlay)
            if not name:
                if code != 0:
                    print("고치지 않은 엔진에서 시험이 통과하지 않아 견줄 수 없다:\n" + log[-2000:], file=sys.stderr)
                    return 2
                continue
            # 시험 프로세스가 스택 넘침·abort로 죽으면 결과 줄 없이 이 줄만 남는다. 메모리가 모자라 강제로 끝난 것(9)은 판정이 아니다.
            seen = "test result: FAILED" in log or "error: test failed" in log and "signal: 9" not in log
            if code != 0 and not seen and "could not compile" not in log:
                print(f"{name}:{line}에서 시험을 돌리지 못했다:\n" + log[-2000:], file=sys.stderr)
                return 2
            if code == 0:
                unseen += 1
                print(f"안 보는 변경  {name}:{line}\n" + diff[diff.index("@@ "):])
            else:
                undecided += not seen
                print(f"{'시험이 봄' if seen else '판정 못 함'}  {name}:{line}" + ("" if seen else "  빼면 컴파일되지 않는다"))
            sys.stdout.flush()
    print(f"제품 변경 {len(changes)}곳 중 시험이 보지 않는 것 {unseen}곳, 판정하지 못한 것 {undecided}곳")
    return 1 if unseen or undecided == len(changes) else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
