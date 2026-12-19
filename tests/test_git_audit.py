"""Exercise audit behavior against real temporary Git indexes and history."""
import json
import os
from pathlib import Path
import subprocess
import sys

AUDIT = Path(__file__).resolve().parents[1] / "tools/audit_git_documents.py"


def git(root, *args):
    subprocess.run(["git", *args], cwd=root, check=True, capture_output=True)


def repo(tmp_path):
    git(tmp_path, "init", "-b", "main")
    git(tmp_path, "config", "user.name", "Fixture")
    git(tmp_path, "config", "user.email", "fixture@example.invalid")
    return tmp_path


def audit(root, *args):
    result = subprocess.run([sys.executable, str(AUDIT), "--repo", str(root), *args],
                            capture_output=True, text=True, encoding="utf-8")
    return result.returncode, json.loads(result.stdout)


def test_document_in_index_is_rejected_without_printing_title(tmp_path):
    root = repo(tmp_path)
    (root / "sample.pdf").write_text("fictional")
    git(root, "add", "sample.pdf")
    code, result = audit(root)
    assert code == 1 and result["forbidden_tracked"] == 1
    assert "sample.pdf" not in json.dumps(result)
    hint = subprocess.run([sys.executable, str(AUDIT), "--repo", str(root)], capture_output=True, text=True, encoding="utf-8").stderr
    assert "--show-paths" in hint and "git rm --cached" in hint and "sample.pdf" not in hint


def test_private_markdown_is_rejected(tmp_path):
    root = repo(tmp_path)
    (root / "work").mkdir()
    (root / "work/notes.md").write_text("fictional")
    git(root, "add", "work/notes.md")
    code, result = audit(root)
    assert code == 1 and result["forbidden_tracked"] == 1


def test_only_named_synthetic_hwp_is_allowed(tmp_path):
    root = repo(tmp_path)
    fixture = root / "hwp-convert/verification/encrypted-header-fixture.hwp"
    fixture.parent.mkdir(parents=True)
    fixture.write_bytes(b"fictional fixture")
    git(root, "add", ".")
    code, result = audit(root)
    assert code == 0 and result["allowed_fixtures"] == 1


def test_ignore_does_not_hide_an_already_tracked_env_file(tmp_path):
    root = repo(tmp_path)
    (root / ".env").write_text("FICTIONAL=example")
    git(root, "add", ".env")
    (root / ".gitignore").write_text(".env\n")
    code, result = audit(root)
    assert code == 1 and result["ignored_but_tracked"] == 1


def test_history_finds_deleted_private_document(tmp_path):
    root = repo(tmp_path)
    (root / "work").mkdir()
    (root / "work/sample.pdf").write_text("fictional")
    git(root, "add", ".")
    git(root, "commit", "-m", "fictional document")
    git(root, "rm", "work/sample.pdf")
    git(root, "commit", "-m", "remove fictional document")
    code, result = audit(root, "--history")
    assert code == 0 and result["forbidden_tracked"] == 0
    assert result["historical_candidates"] == 1


def test_history_works_without_a_local_main_branch(tmp_path):
    root = repo(tmp_path)
    git(root, "checkout", "-b", "feature")  # main stays unborn: no local main ref
    (root / "private").mkdir()
    (root / "private/sample.docx").write_text("fictional")
    git(root, "add", ".")
    git(root, "commit", "-m", "fictional document")
    git(root, "rm", "private/sample.docx")
    git(root, "commit", "-m", "remove fictional document")
    code, result = audit(root, "--history")
    assert code == 0 and result["historical_candidates"] == 1


def test_outer_repository_from_a_git_hook_is_untouched(tmp_path):
    outer = repo(tmp_path)
    env = {**os.environ, "GIT_DIR": str(outer / ".git"), "GIT_INDEX_FILE": str(outer / ".git/index")}
    selected = [f"{__file__}::{name}" for name in globals() if name.startswith("test_") and "outer_repository" not in name]
    subprocess.run([sys.executable, "-m", "pytest", "-q", *selected], cwd=AUDIT.parents[1], env=env, check=True, capture_output=True)
    for args in (["ls-files"], ["for-each-ref"]):
        assert subprocess.check_output(["git", *args], cwd=outer) == b""
