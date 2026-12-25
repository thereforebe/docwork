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
    # PR #50: 표를 그리는 자리의 변경을 빼도 시험이 통과했다.
    run, calls = fake_run({"x + 1"})
    monkeypatch.setattr(patch_mutants, "run_engine", run)
    assert patch_mutants.main(["", str(tree), "wasm/a.patch", "--", "--lib"]) == 1
    out = capsys.readouterr().out
    assert "src/lib.rs:10" in out and "x - 1" in out and "x + 1" not in out
    assert len(calls) == 3, "고치지 않은 엔진 한 번과 제품 변경 둘(use 줄과 시험은 빼 보지 않는다)"
    assert all("뒤 패치가 줄을 민다" in text for text in calls)
    assert (tree / "src/lib.rs").read_text().startswith("// 뒤 패치") and not subprocess.check_output(["git", "-C", str(tree), "status", "--porcelain"])


def test_code_after_a_test_module_counts_and_test_files_do_not(tmp_path, monkeypatch, capsys):
    # 병합 전 검토: typeset.rs는 시험 모듈 뒤에 제품 코드가 7천 줄 더 있어, 패치 10개의 변경 26곳을 말없이 빠뜨렸다.
    src = tmp_path / "tree/src"
    src.mkdir(parents=True)
    module = "#[cfg(test)]\nmod early {\n    #[test]\n    fn t() { assert_eq!(1, %d); }\n}\n"
    late = "\n\nfn late() -> i32 {\n    %d\n}\n"
    for name, before, after in (("base", 1, 0), ("wasm/a.patch", 2, 9)):
        (src / "lib.rs").write_text(module % before + late % after)
        (src / "tests.rs").write_text(f"fn t() {{ {before}; }}\n")
        if after:
            (src / "new.rs").write_text("fn new() {}\n")
        for args in (["init", "-q"], ["add", "-A"], ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-qm", name]):
            subprocess.run(["git", "-C", str(src.parent), *args], check=True)
    monkeypatch.setattr(patch_mutants, "run_engine", lambda *_: (0, "test result: ok. 1 passed; 0 failed"))
    assert patch_mutants.main(["", str(src.parent), "wasm/a.patch", "--", "--lib"]) == 1
    out = capsys.readouterr().out
    assert "안 보는 변경  src/lib.rs:9" in out and "판정 못 함  src/new.rs" in out and "tests.rs" not in out
    assert "2곳 중 시험이 보지 않는 것 1곳, 판정하지 못한 것 1곳" in out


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


def test_run_that_never_started_is_not_a_verdict(tree, monkeypatch, capsys):
    # 다른 실행이 돌고 있어 거절된 것을 "빼면 컴파일되지 않는다"로 읽으면 0으로 끝난다.
    results = iter([(0, "test result: ok. 1 passed; 0 failed"), (101, "test result: FAILED. 0 passed; 1 failed"), (1, "다른 엔진 시험이 돌고 있다")])
    monkeypatch.setattr(patch_mutants, "run_engine", lambda *_: next(results))
    assert patch_mutants.main(["", str(tree), "wasm/a.patch", "--", "--lib"]) == 2
    assert "다른 엔진 시험이 돌고 있다" in capsys.readouterr().err


@pytest.mark.parametrize("signal, code", [("signal: 6, SIGABRT: process abort signal", 0), ("signal: 9, SIGKILL: kill", 2)])
def test_change_that_kills_the_test_process_is_seen(tree, monkeypatch, capsys, signal, code):
    # 스택 넘침은 "test result:" 줄 없이 끝난다. 강제로 끝난 것(메모리 부족)은 시험이 잡은 것이 아니다.
    died = f"error: test failed, to rerun pass `--lib`\n\nCaused by:\n  process didn't exit successfully: `/target/rhwp` ({signal})"
    results = iter([(0, "test result: ok. 1 passed; 0 failed"), (101, died), (101, "test result: FAILED. 0 passed; 1 failed")])
    monkeypatch.setattr(patch_mutants, "run_engine", lambda *_: next(results))
    assert patch_mutants.main(["", str(tree), "wasm/a.patch", "--", "--lib"]) == code
    assert capsys.readouterr().out.count("시험이 봄") == (2 if code == 0 else 0)
