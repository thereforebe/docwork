import subprocess
import sys

import pytest

from tools import patch_mutants

LIB = """// 머리


fn grow(x: i32) -> i32 {
    x
}

fn shrink(x: i32) -> i32 {
    x
}

// 끝
"""
PATCHED = """use std::cmp::max;
// 머리


fn grow(x: i32) -> i32 {
    x + 1
}

fn shrink(x: i32) -> i32 {
    x - 1
}

// 끝

#[cfg(test)]
mod tests {
    #[test]
    fn grows() {}
}
"""


@pytest.fixture
def tree(tmp_path):
    """제품 변경 둘(grow, shrink)과 시험을 더하는 패치 하나, 그 위에 다른 패치 하나."""
    root = tmp_path / "tree"
    (root / "src").mkdir(parents=True)

    def commit(text, name):
        (root / "src/lib.rs").write_text(text)
        for args in (["add", "-A"], ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-qm", name]):
            subprocess.run(["git", "-C", str(root), *args], check=True)
    subprocess.run(["git", "init", "-q", str(root)], check=True)
    commit(LIB, "base")
    commit(PATCHED, "wasm/a.patch")
    commit("// 뒤 패치가 줄을 민다\n" + PATCHED, "wasm/b.patch")
    return root


def fake_run(seen):
    """엔진 대신 얹은 소스를 읽어, 시험이 보는 변경(seen)이 빠졌으면 실패한다."""
    calls = []

    def run(tree, cargo, overlay):
        text = overlay["src/lib.rs"].read_text()
        calls.append(text)
        if "x - 1" not in text and "shrink 컴파일" in seen:
            return 101, "error: could not compile `rhwp`"
        missing = [change for change in ("x + 1", "x - 1") if change not in text and change in seen]
        return (101, "test result: FAILED. 0 passed; 1 failed") if missing else (0, "test result: ok. 1 passed; 0 failed")
    return run, calls


def test_change_no_test_sees_is_reported(tree, monkeypatch, capsys):
    # PR #50: 표를 그리는 자리의 변경을 빼도 시험이 통과했다. 2026-12-23에는 행 지우기 수정을 빼도 통과했다.
    run, calls = fake_run({"x + 1"})
    monkeypatch.setattr(patch_mutants, "run_engine", run)
    assert patch_mutants.main(["", str(tree), "wasm/a.patch", "--", "--lib"]) == 1
    out = capsys.readouterr().out
    assert "src/lib.rs:10" in out and "x - 1" in out and "x + 1" not in out
    assert len(calls) == 3, "고치지 않은 엔진 한 번과 제품 변경 둘(use 줄과 시험은 빼 보지 않는다)"
    assert all("뒤 패치가 줄을 민다" in text for text in calls)
    assert (tree / "src/lib.rs").read_text().startswith("// 뒤 패치") and not subprocess.check_output(["git", "-C", str(tree), "status", "--porcelain"])


def test_every_change_seen_passes(tree, monkeypatch, capsys):
    monkeypatch.setattr(patch_mutants, "run_engine", fake_run({"x + 1", "x - 1"})[0])
    assert patch_mutants.main(["", str(tree), "wasm/a.patch", "--", "--lib"]) == 0


def test_change_that_cannot_be_removed_alone_is_not_called_seen(tree, monkeypatch, capsys):
    monkeypatch.setattr(patch_mutants, "run_engine", fake_run({"x + 1", "shrink 컴파일"})[0])
    assert patch_mutants.main(["", str(tree), "wasm/a.patch", "--", "--lib"]) == 0
    assert "판정 못 함" in capsys.readouterr().out


def test_failing_baseline_stops(tree, monkeypatch, capsys):
    monkeypatch.setattr(patch_mutants, "run_engine", lambda *_: (101, "test result: FAILED. 0 passed; 1 failed"))
    assert patch_mutants.main(["", str(tree), "wasm/a.patch", "--", "--lib"]) == 2
    assert "고치지 않은 엔진" in capsys.readouterr().err
