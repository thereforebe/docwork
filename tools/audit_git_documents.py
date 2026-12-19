"""Report Git document tracking without disclosing paths by default."""
import argparse
import json
from pathlib import Path
import subprocess
import sys

SUFFIXES = {".hwp", ".hwpx", ".pdf", ".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx"}
PRIVATE_DIRS = {"work", "input", "private", "output", "작업물", "[인프라]", "인프라", "mdphd"}
ALLOWED = {"hwp-convert/verification/encrypted-header-fixture.hwp"}


def git(root, *args):
    return subprocess.check_output(["git", "-c", "core.quotepath=false", *args], cwd=root)


def forbidden(path):
    item = Path(path)
    return (any(part.lower() in PRIVATE_DIRS for part in item.parts)
            or (item.suffix.lower() in SUFFIXES and path not in ALLOWED))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument("--history", action="store_true")
    # HEAD, not "main": a clone without a local main branch (CI checkout, a fresh worktree) failed here.
    parser.add_argument("--ref", default="HEAD", help="history to scan with --history (default: HEAD)")
    parser.add_argument("--show-paths", action="store_true")
    args = parser.parse_args()
    root = args.repo.resolve()
    tracked = [p for p in git(root, "ls-files", "-z").decode().split("\0") if p]
    documents = [p for p in tracked if Path(p).suffix.lower() in SUFFIXES]
    blocked = [p for p in tracked if forbidden(p)]
    ignored = [p for p in git(root, "ls-files", "--cached", "--ignored", "--exclude-standard", "-z").decode().split("\0") if p]
    result = {"tracked_documents": len(documents), "allowed_fixtures": len(set(documents) & ALLOWED),
              "forbidden_tracked": len(blocked), "ignored_but_tracked": len(ignored)}
    if args.history:
        paths = set(p for p in git(root, "log", args.ref, "--pretty=format:", "--name-only", "-z").decode().split("\0") if p)
        historical = sorted(p for p in paths if forbidden(p))
        result["historical_candidates"] = len(historical)
        if args.show_paths:
            result["historical_paths"] = historical
    if args.show_paths:
        result.update(forbidden_paths=blocked, ignored_paths=ignored, document_paths=documents)
    print(json.dumps(result, ensure_ascii=False, indent=2))
    if blocked or ignored:
        # CI 기록은 공개라 경로는 내지 않고 볼 명령과 고칠 방법만 알린다.
        print("추적하면 안 되는 파일이 있다: python3 tools/audit_git_documents.py --show-paths 로 경로를 보고 "
              "git rm --cached <경로> 로 추적에서 뺀다(파일은 input/·private/·output/ 등 Git 제외 폴더나 agent-memory projects/docwork/로 옮긴다). "
              "합성 시험 자료만 ALLOWED에 더한다", file=sys.stderr)
    return 1 if blocked or ignored else 0


if __name__ == "__main__":
    raise SystemExit(main())
