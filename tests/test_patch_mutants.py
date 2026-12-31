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


def test_accumulated_patch_checks_only_hunks_changed_since_origin_main(tmp_path, monkeypatch, capsys):
    # PR #179·#181: 누적 묶음 패치(81곳) 전체를 돌리면 이전 PR의 80곳을 1시간 넘게 다시 짓고 상관없는 '안 봄'으로 실패한다.
    owner, root = tmp_path / "owner", tmp_path / "tree"
    (owner / "editor/patches/wasm").mkdir(parents=True)
    (root / "src").mkdir(parents=True)
    for repo in (owner, root):
        subprocess.run(["git", "init", "-q", str(repo)], check=True)
    base_rs = "fn a() -> i32 {\n    0\n}\n\nfn b() -> i32 {\n    0\n}\n\nfn c() -> i32 {\n    0\n}\n\nfn d() -> i32 {\n    0\n}\n"
    main_rs = "fn a() -> i32 {\n    1\n}\n\nfn b() -> i32 {\n    1\n}\n\nfn c() -> i32 {\n    9\n}\n\nfn d() -> i32 {\n    0\n}\n"
    now_rs = "fn a() -> i32 {\n    1\n}\n\nfn b() -> i32 {\n    2\n}\n\nfn c() -> i32 {\n    9\n}\n\nfn d() -> i32 {\n    9\n}\n"

    def commit(repo, path, text, msg):
        (repo / path).write_text(text)
        for args in (["add", "-A"], ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-qm", msg]):
            subprocess.run(["git", "-C", str(repo), *args], check=True)
    commit(root, "src/lib.rs", base_rs, "base")
    (root / "src/kept_new.rs").write_text("pub fn k() -> i32 { 1 }\n")
    (root / "src/edited_new.rs").write_text("pub fn m() -> i32 { 1 }\n")
    commit(root, "src/lib.rs", main_rs, "old")
    # origin/main의 패치는 기본 -U3 문맥(a·b·c 합쳐짐)과 새 파일(--- /dev/null) 둘을 함께 담는다.
    old_patch = subprocess.check_output(["git", "-C", str(root), "show", "--format=", "-U3", "HEAD"], text=True)
    commit(owner, "editor/patches/wasm/a.patch", old_patch, "main")
    subprocess.run(["git", "-C", str(owner), "update-ref", "refs/remotes/origin/main", "HEAD"], check=True)
    subprocess.run(["git", "-C", str(root), "reset", "-q", "--hard", "HEAD~1"], check=True)
    (root / "src/kept_new.rs").write_text("pub fn k() -> i32 { 1 }\n")
    (root / "src/edited_new.rs").write_text("pub fn m() -> i32 { 2 }\n")
    commit(root, "src/lib.rs", now_rs, "wasm/a.patch")
    commit(root, "src/lib.rs", "fn e() -> i32 {\n    1\n}\n\n" + now_rs, "wasm/new.patch")
    git_dir = subprocess.check_output(["git", "-C", str(root), "rev-parse", "--git-dir"], text=True).strip()
    (root / git_dir / "docwork-repo").write_text(str(owner))

    overlays = []

    def run(_tree, _cargo, overlay):
        text = overlay["src/lib.rs"].read_text()
        overlays.append(text)
        # 이번 PR이 바꾼 b(1→2)와 새로 더한 두 번째 9(d)만 시험이 본다. 옛 변경 a(1)와 첫 9(c)는 안 본다.
        ok = "    2\n" in text and text.count("    9\n") == 2
        return (0, "test result: ok. 1 passed; 0 failed") if ok else (101, "test result: FAILED. 0 passed; 1 failed")
    monkeypatch.setattr(patch_mutants, "run_engine", run)
    assert patch_mutants.main(["", str(root), "wasm/a.patch", "--", "--lib"]) == 0
    first_out = capsys.readouterr().out
    assert "src/edited_new.rs" in first_out and "src/kept_new.rs" not in first_out
    assert len(overlays) == 3, "기준 1번 + 이번에 바뀐 b와 새 9 둘만 본다(옛 a·c와 안 바뀐 새 파일 kept_new는 건너뛴다)"
    assert patch_mutants.main(["", "--all", str(root), "wasm/a.patch", "--", "--lib"]) == 1
    assert "안 보는 변경" in capsys.readouterr().out
    # origin/main에 없는 새 패치는 모든 덩어리를 본다.
    overlays.clear()
    monkeypatch.setattr(patch_mutants, "run_engine", lambda *_: (101, "test result: FAILED. 0 passed; 1 failed") if overlays else (overlays.append("base") or (0, "test result: ok. 1 passed; 0 failed")))
    assert patch_mutants.main(["", str(root), "wasm/new.patch", "--", "--lib"]) == 0
    # 패치가 origin/main과 같으면(fold를 잊었거나 바뀐 게 없음) 안내하고 멈춘다.
    commit(owner, "editor/patches/wasm/same.patch", subprocess.check_output(["git", "-C", str(root), "show", "--format=", "-U3", "HEAD~1"], text=True), "same")
    subprocess.run(["git", "-C", str(owner), "update-ref", "refs/remotes/origin/main", "HEAD"], check=True)
    subprocess.run(["git", "-C", str(root), "checkout", "-q", "HEAD~1"], check=True)
    subprocess.run(["git", "-C", str(root), "-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "--amend", "-qm", "wasm/same.patch"], check=True)
    assert patch_mutants.main(["", str(root), "wasm/same.patch", "--", "--lib"]) == 2
    assert "fold" in capsys.readouterr().err
