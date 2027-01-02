import os
import shutil
import signal
import subprocess
import sys
import time
from pathlib import Path

import pytest

import tools.engine_test as engine_test
from tools.engine_test import main, materials, missing_includes, touch_changed, volume

PROBE = Path(__file__).parents[1] / "tools/hancom_layout_probe.sh"


@pytest.fixture(autouse=True)
def samples(tmp_path, monkeypatch):
    """실제 output/rhwp-samples(와 그 잠금)를 건드리지 않는다. 하위 프로세스에도 넘어간다."""
    monkeypatch.setenv("DOCWORK_SAMPLES", str(tmp_path / "rhwp-samples"))
    return tmp_path / "rhwp-samples"


@pytest.fixture
def docker(tmp_path, monkeypatch):
    """받은 인자를 적고 정해 준 출력·summary.tsv만 내는 가짜 docker."""
    def install(output, summary=None, running=False, edits="pass", conflicts=0, new_ids=False):
        """running: True면 늘 돌고 있음, 숫자면 그만큼 물어볼 동안 돌고 있음. conflicts: 그만큼 run이 이름 충돌로 죽음."""
        stub = tmp_path / "bin/docker"
        stub.parent.mkdir(exist_ok=True)
        stub.write_text(f"""#!{sys.executable}
import sys, pathlib
def count(name):
    c = pathlib.Path({str(tmp_path)!r}, name)
    n = int(c.read_text()) if c.exists() else 0
    c.write_text(str(n + 1))
    return n
if sys.argv[1:3] == ["container", "inspect"]:
    print(f"id{{count('ids')}}" if {new_ids!r} else "id")
    sys.exit(0 if {running!r} is True or count("inspected") < {running!r} else 1)
if sys.argv[1] == "run":
    if count("runs") < {conflicts!r}:
        print('docker: Error response from daemon: Conflict. The container name "/dw-engine-test" is already in use by container "x".')
        sys.exit(125)
    {edits}
pathlib.Path({str(tmp_path / 'args')!r}).write_text("\\n".join(sys.argv[1:]))
out = [a[:-5] for a in sys.argv if a.endswith(":/out")]
if {summary!r} is not None and out:
    pathlib.Path(out[0], "summary.tsv").write_text({summary!r})
print({output!r})
""")
        stub.chmod(0o755)
        monkeypatch.setenv("PATH", f"{stub.parent}{os.pathsep}{os.environ['PATH']}")
        return tmp_path / "args"
    return install


def _tree(root, with_doc):
    (root / "src").mkdir(parents=True)
    (root / "src/main.rs").write_text('const M: &str = include_str!("../mydocs/manual/a.md");\n')
    if with_doc:
        (root / "mydocs/manual").mkdir(parents=True)
        (root / "mydocs/manual/a.md").write_text("x")
    return root


def test_each_tree_gets_its_own_target_volume(tmp_path):
    # 2026-12-10: 순수 v0.9.2·이관 스택 두 트리가 한 볼륨을 써서 이관 스택 출력이 순수와 바이트 동일했다.
    assert volume(tmp_path / "pure") != volume(tmp_path / "mig")
    assert volume(tmp_path / "pure") == volume(tmp_path / "pure")


def test_mutant_build_does_not_reuse_the_tree_volume(tmp_path, monkeypatch):
    plain = volume(tmp_path)
    monkeypatch.setenv("DOCWORK_TARGET_SUFFIX", "-mutant")
    assert volume(tmp_path) == plain + "-mutant"


def test_missing_stripped_include_fails_with_path(tmp_path, capsys, docker):
    # 2026-12-10: mydocs/를 뺀 원본 태그 트리 세 개가 빌드 몇 분 뒤 include_str! 오류로 멈췄다.
    tree = _tree(tmp_path / "t", with_doc=False)
    assert missing_includes(tree) == ["mydocs/manual/a.md"]
    args = docker("")
    assert main(["", str(tree), "--", "--lib"]) == 1
    assert "mydocs/manual/a.md" in capsys.readouterr().err
    assert not args.exists(), "빌드를 시작하기 전에 멈춰야 한다"


@pytest.fixture
def sparse_tree(tmp_path):
    """patch-stack.mjs checkout이 펼친 것과 같은 트리."""
    tree = _tree(tmp_path / "sparse", with_doc=True)
    (tree / "mydocs/unused.md").write_text("시험이 이름을 적지 않은 파일")
    (tree / "samples").mkdir()
    (tree / "samples/[1] a.hwp").write_text("hwp")
    (tree / "pdf/keys").mkdir(parents=True)
    (tree / "pdf/keys/가.pdf").write_text("pdf")
    (tree / "pdf/이름 빈칸.pdf").write_text("pdf")
    (tree / "src/keys.rs").write_text('fn a(key: &str) { read(format!("pdf/keys/{key}.pdf")); read("pdf/이름 빈칸.pdf"); }')
    for args in (["init", "-q"], ["add", "-A"], ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-qm", "base"],
                 ["sparse-checkout", "set", "--no-cone", "/*", "!/mydocs/", "!/pdf/", "!/samples/"]):
        subprocess.run(["git", "-C", str(tree), *args], check=True)
    assert not (tree / "samples").exists() and not (tree / "mydocs").exists()
    return tree


def test_samples_come_from_the_commit_not_the_tree(sparse_tree, docker):
    # 2026-12-21·23: 시험 중에 돌린 git rebase가 트리에 채워 둔 samples/를 치워 컴파일이 깨졌다.
    args = docker("test result: ok. 2 passed; 0 failed")
    assert main(["", str(sparse_tree), "--", "--lib"]) == 0
    mounts = dict(arg.removesuffix(":ro").rsplit(":", 1)[::-1] for arg in args.read_text().split("\n") if arg.endswith(":ro"))
    assert Path(mounts["/src/samples"], "[1] a.hwp").read_text() == "hwp"
    assert [str(path.relative_to(mounts["/src/mydocs"])) for path in Path(mounts["/src/mydocs"]).rglob("*.md")] == ["manual/a.md"]
    assert sorted(path.name for path in Path(mounts["/src/pdf"]).rglob("*.pdf")) == ["가.pdf", "이름 빈칸.pdf"]
    assert not list((sparse_tree / "samples").iterdir()), "트리 안에는 채우지 않는다"


def test_trees_share_one_sample_folder_and_fetch_only_what_differs(tmp_path, sparse_tree, samples):
    # 2026-12-30: 트리마다 표본 목록의 해시로 폴더를 따로 두어, 한 파일만 달라도 부분 복제본에서 1만여 개를 하나씩 다시 받았다.
    first, second = tmp_path / "a/tree", tmp_path / "b/tree"
    for tree in (first, second):
        shutil.copytree(sparse_tree, tree)
    assert materials(first) == samples
    kept = (samples / "pdf/keys/가.pdf").stat().st_mtime_ns
    (second / "samples").mkdir()
    (second / "samples/new.hwp").write_text("new")
    (second / "samples/[1] a.hwp").write_text("changed")
    (second / "src/keys.rs").write_text('fn a(key: &str) { read(format!("pdf/keys/{key}.pdf")); }')
    subprocess.run(["git", "-C", str(second), "add", "-A", "--sparse"], check=True)
    subprocess.run(["git", "-C", str(second), "-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-qm", "b"], check=True)
    assert materials(second) == samples
    assert (samples / "samples/new.hwp").read_text() == "new" and (samples / "samples/[1] a.hwp").read_text() == "changed"
    assert not (samples / "pdf/이름 빈칸.pdf").exists(), "이 트리의 시험이 적지 않은 표본은 치운다"
    assert (samples / "pdf/keys/가.pdf").stat().st_mtime_ns == kept, "같은 표본은 다시 받지 않는다"
    assert materials(first) == samples and (samples / "samples/[1] a.hwp").read_text() == "hwp" and (samples / "pdf/이름 빈칸.pdf").exists()


def test_partial_clone_fetches_missing_samples_at_once(tmp_path, sparse_tree, samples):
    # 2026-12-26·2027-01-02: checkout이 없는 표본을 하나씩 받아 1,415개에 한 시간이 넘게 걸렸다.
    for name in ("uploadpack.allowFilter", "uploadpack.allowAnySHA1InWant"):
        subprocess.run(["git", "-C", str(sparse_tree), "config", name, "true"], check=True)
    tree = tmp_path / "partial"
    subprocess.run(["git", "clone", "-q", "--filter=blob:none", "--sparse", f"file://{sparse_tree}", str(tree)], check=True)
    subprocess.run(["git", "-C", str(tree), "sparse-checkout", "set", "--no-cone", "/src/"], check=True)
    packs = lambda: len(list((tree / ".git/objects/pack").glob("*.promisor")))
    before = packs()
    assert materials(tree) == samples and (samples / "samples/[1] a.hwp").read_text() == "hwp"
    assert packs() - before == 1, "없는 표본 여럿을 한 번에 받는다"


def test_interrupted_fetch_leaves_nothing_another_tree_cannot_clean(tmp_path, sparse_tree, samples, monkeypatch):
    # 받다가 멈춘 파일이 manifest에 없으면, 그 파일이 없는 트리에서도 남아 samples/를 통째로 읽는 시험이 없는 표본을 시험한다.
    first, second = tmp_path / "a/tree", tmp_path / "b/tree"
    for tree in (first, second):
        shutil.copytree(sparse_tree, tree)
    (second / "samples").mkdir()
    (second / "samples/new.hwp").write_text("new")
    subprocess.run(["git", "-C", str(second), "add", "-A", "--sparse"], check=True)
    subprocess.run(["git", "-C", str(second), "-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-qm", "b"], check=True)
    real = subprocess.run

    def broken(args, **options):
        done = real(args, **options)
        if "checkout" in args:
            raise subprocess.CalledProcessError(1, args)  # 받은 뒤 멈춤
        return done
    monkeypatch.setattr(engine_test.subprocess, "run", broken)
    with pytest.raises(subprocess.CalledProcessError):
        materials(second)
    assert (samples / "samples/new.hwp").exists()
    monkeypatch.setattr(engine_test.subprocess, "run", real)
    assert materials(first) == samples
    assert not (samples / "samples/new.hwp").exists() and (samples / "samples/[1] a.hwp").read_text() == "hwp"


@pytest.mark.parametrize("cargo", [["--lib"], ["--lib", "--", "mail*"], ["--test", "one"], ["check"], ["check", "--lib"]])
def test_single_target_builds_with_six_jobs_and_only_changed_parts(tmp_path, docker, cargo):
    args = docker("test result: ok. 1 passed; 0 failed")
    assert main(["", str(_tree(tmp_path / "t", with_doc=True)), "--", *cargo]) == 0
    # 2027-01-01: 한 곳만 고쳐도 엔진 전체를 8분 넘게 다시 지었다
    assert {"CARGO_BUILD_JOBS=6", "CARGO_PROFILE_RELEASE_TEST_INCREMENTAL=true", "CARGO_PROFILE_RELEASE_TEST_CODEGEN_UNITS=256"} <= set(args.read_text().split("\n"))


@pytest.mark.parametrize("cargo", [
    # 2026-12-31(3ecb6198): JOBS=2로도 --lib과 --test 넷을 함께 짓다가 11.6GB 컨테이너가 SIGKILL로 죽어 15분을 허비했다.
    ["--lib", "--test", "docwork_delete_marks", "--test", "issue_9630_hyperlink_end_typing"],
    ["--test", "old", "--test", "new"],
    ["--test", "*"],
    ["--test=one"],
    ["--lib", "--bins"],
    ["--lib", "--doc"],
    ["--tests"],
    ["--all-targets"],
    ["--no-fail-fast"],
    ["--test"],
    [],
])
def test_multiple_or_unbounded_targets_are_refused_before_docker_runs(tmp_path, docker, capsys, cargo):
    args = docker("test result: ok. 1 passed; 0 failed")
    assert main(["", str(_tree(tmp_path / "t", with_doc=True)), "--", *cargo]) == 2
    assert "한 번에 하나" in capsys.readouterr().err
    assert not args.exists()


def test_stopping_the_tool_stops_the_container(tmp_path, docker):
    # 멈춘 뒤에도 컨테이너가 남아 다음 실행이 거절됐고, 중단된 증분 빌드가 캐시를 깨뜨렸다(#198).
    # 정리 중 재신호가 와도 컨테이너를 끝내고, 다음 실행 전에 incremental 캐시를 비운다.
    started, stopping, stopped = tmp_path / "started", tmp_path / "stopping", tmp_path / "stopped"
    tree = _tree(tmp_path / "t", with_doc=True)
    args = docker("", edits=f"import time; pathlib.Path({str(started)!r}).touch(); time.sleep(2)")
    stub = tmp_path / "bin/docker"
    stub.write_text(stub.read_text().replace(
        'if sys.argv[1] == "run":',
        f'if sys.argv[1] == "kill":\n    import time; pathlib.Path({str(stopping)!r}).touch(); time.sleep(0.3); pathlib.Path({str(stopped)!r}).write_text("\\n".join(sys.argv[1:])); sys.exit(0)\nif sys.argv[1] == "run":',
    ))
    tool = Path(__file__).parents[1] / "tools/engine_test.py"
    running = subprocess.Popen([sys.executable, str(tool), str(tree), "--", "--lib"])
    while not started.exists():
        assert running.poll() is None
        time.sleep(0.05)
    running.send_signal(signal.SIGTERM)
    while not stopping.exists():
        assert running.poll() is None
        time.sleep(0.05)
    running.send_signal(signal.SIGTERM)
    assert running.wait() == 1
    assert stopped.read_text().split("\n") == ["kill", "dw-engine-test"]
    # 중단된 실행 직후의 다음 실행은 incremental 캐시를 비우고 cargo를 실행한다.
    docker("test result: ok. 1 passed; 0 failed")
    assert main(["", str(tree), "--", "--lib"]) == 0
    got = args.read_text().split("\n")
    assert got[-11:] == ["sh", "-c", 'rm -rf /src/target/*/incremental && exec "$@"', "_", "cargo", "test", "--profile", "release-test", "-p", "rhwp", "--lib"]
    # 정상 종료 뒤에는 표식이 사라져 다음 실행은 incremental 캐시를 유지한다.
    assert main(["", str(tree), "--", "--lib"]) == 0
    assert "sh" not in args.read_text().split("\n")


@pytest.mark.parametrize("code", [137, 143])
def test_killed_or_failed_start_keeps_incremental_cleanup_marker(tmp_path, docker, code):
    # OOM·강제종료(137·143)로 죽은 실행과, 정리 전에 docker 실행 자체가 실패(125)한 경우 모두 다음 실행에서 incremental을 비운다.
    tree = _tree(tmp_path / "t", with_doc=True)
    args = docker("", edits="sys.exit(125)")
    assert main(["", str(tree), "--", "--lib"]) == 125
    docker("test result: ok. 1 passed; 0 failed")
    assert main(["", str(tree), "--", "--lib"]) == 0
    assert 'rm -rf /src/target/*/incremental && exec "$@"' not in args.read_text().split("\n")
    docker("", edits=f"sys.exit({code})")
    assert main(["", str(tree), "--", "--lib"]) == code
    docker("", edits="sys.exit(125)")
    assert main(["", str(tree), "--", "--lib"]) == 125
    docker("test result: ok. 1 passed; 0 failed")
    assert main(["", str(tree), "--", "--lib"]) == 0
    assert 'rm -rf /src/target/*/incremental && exec "$@"' in args.read_text().split("\n")
    assert main(["", str(tree), "--", "--lib"]) == 0
    assert 'rm -rf /src/target/*/incremental && exec "$@"' not in args.read_text().split("\n")


def test_rustc_oom_kill_keeps_incremental_cleanup_marker(tmp_path, docker):
    # Docker cgroups v2에서 rustc만 OOM(SIGKILL)으로 죽으면 cargo는 101로 끝난다. 이때도 다음 실행에서 incremental을 비운다.
    tree = _tree(tmp_path / "t", with_doc=True)
    args = docker("error: process didn't exit successfully: `rustc ...` (signal: 9, SIGKILL: kill)", edits="print(\"error: process didn't exit successfully: `rustc ...` (signal: 9, SIGKILL: kill)\"); sys.exit(101)")
    assert main(["", str(tree), "--", "--lib"]) == 101
    docker("test result: ok. 1 passed; 0 failed")
    assert main(["", str(tree), "--", "--lib"]) == 0
    assert 'rm -rf /src/target/*/incremental && exec "$@"' in args.read_text().split("\n")
    assert main(["", str(tree), "--", "--lib"]) == 0
    assert 'rm -rf /src/target/*/incremental && exec "$@"' not in args.read_text().split("\n")


@pytest.mark.skipif(engine_test.fcntl is None, reason="Windows는 엔진 시험을 돌리지 않는다")
def test_run_waits_while_another_holds_the_sample_folder(tmp_path, docker, samples):
    # 표본 폴더가 하나라, 한 실행이 표본을 바꾸는 동안 다른 실행이 그 폴더를 얹고 돌면 안 된다.
    args = docker("test result: ok. 1 passed; 0 failed")
    samples.mkdir()
    with open(samples / "lock", "w") as held:
        engine_test.fcntl.flock(held, engine_test.fcntl.LOCK_EX)
        tool = Path(__file__).parents[1] / "tools/engine_test.py"
        running = subprocess.Popen([sys.executable, str(tool), str(_tree(tmp_path / "t", with_doc=True)), "--", "--lib"],
                                   stderr=subprocess.PIPE, text=True)
        assert "표본 폴더를 쓰고 있어" in running.stderr.readline()
        time.sleep(0.3)
        assert running.poll() is None and not args.exists()
    assert running.wait(timeout=30) == 0 and args.exists()


def test_tree_whose_repository_is_gone_is_a_plain_folder(tmp_path):
    # 탐침의 기본 트리는 지운 저장소의 worktree라 .git이 없는 곳을 가리킨다.
    tree = _tree(tmp_path / "gone", with_doc=True)
    (tree / ".git").write_text("gitdir: /없는/곳")
    assert materials(tree) is None


def test_uncommitted_sample_is_not_silently_hidden(sparse_tree, docker, capsys):
    # 치운 표본은 git이 삭제(' D')로 보지만 커밋에 있으므로 막지 않는다.
    (sparse_tree / "samples").mkdir()
    (sparse_tree / "samples/[1] a.hwp").write_text("hwp")
    subprocess.run(["git", "-C", str(sparse_tree), "status"], check=True, capture_output=True)
    (sparse_tree / "samples/[1] a.hwp").unlink()
    docker("test result: ok. 2 passed; 0 failed")
    assert main(["", str(sparse_tree), "--", "--lib"]) == 0
    (sparse_tree.parent / "args").unlink()
    (sparse_tree / "samples/new.hwp").write_text("x")
    args = docker("test result: ok. 2 passed; 0 failed")
    assert main(["", str(sparse_tree), "--", "--lib"]) == 1
    assert "samples/" in capsys.readouterr().err and not args.exists()


def test_missing_image_fails_with_build_command(tmp_path, monkeypatch, capsys):
    stub = tmp_path / "bin/docker"
    stub.parent.mkdir()
    stub.write_text(f"#!{sys.executable}\nimport sys\nsys.exit(1 if sys.argv[1:3] == ['image', 'inspect'] else 0)\n")
    stub.chmod(0o755)
    monkeypatch.setenv("PATH", f"{stub.parent}{os.pathsep}{os.environ['PATH']}")
    tree = _tree(tmp_path / "tree", with_doc=True)
    assert main(["engine_test.py", str(tree), "--", "--lib"]) == 1
    assert "docker build --target editor-toolchain -t docwork-editor-toolchain:latest ." in capsys.readouterr().err


def test_run_that_tests_nothing_is_a_failure(tmp_path, monkeypatch, docker):
    # Cargo.toml에 등록 안 된 시험·이름 오타는 cargo가 0개를 돌리고 성공으로 끝낸다(2026-12-04 공급 글꼴 폭 시험).
    tree = _tree(tmp_path / "t", with_doc=True)
    monkeypatch.setenv("RHWP_AB_X", "1")
    args = docker("test result: ok. 0 passed; 0 failed; 0 ignored; 9 filtered out")
    assert main(["", str(tree), "-v", "/a:/b:ro", "--", "--lib", "--", "typo"]) == 1
    docker("test result: ok. 2 passed; 0 failed; 0 ignored")
    assert main(["", str(tree), "-v", "/a:/b:ro", "--", "--lib", "--", "name"]) == 0
    got = args.read_text().split("\n")
    assert got[got.index("--name") + 1] == "dw-engine-test"  # 이 이름이 겹친 실행을 막는다
    assert f"{volume(tree)}:/src/target" in got and "/a:/b:ro" in got and "RHWP_AB_X" in got
    assert got[-3:] == ["--lib", "--", "name"]


def test_compile_only_run_is_not_an_empty_test_run(tmp_path, docker):
    tree = _tree(tmp_path / "t", with_doc=True)
    args = docker("    Finished `dev` profile")
    assert main(["", str(tree), "--", "check", "--lib"]) == 0
    assert args.read_text().split("\n")[-5:] == ["cargo", "check", "-p", "rhwp", "--lib"]


def test_source_with_old_mtime_is_rebuilt(tmp_path):
    # 2026-11-24·12-04: 내용은 바뀌었는데 수정 시각이 이른 소스를 cargo가 다시 짓지 않아 앞 엔진으로 쟀다.
    tree = _tree(tmp_path / "t", with_doc=True)
    main_rs = tree / "src/main.rs"
    (tree / "src/same.rs").write_text("")
    touch_changed(tree)
    main_rs.write_text("fn main() {}")
    for path in (main_rs, tree / "src/same.rs"):
        os.utime(path, (1, 1))
    assert touch_changed(tree) == ["src/main.rs"]
    assert main_rs.stat().st_mtime > 1 and (tree / "src/same.rs").stat().st_mtime == 1


HEAD = "id\tmode\tpages\toverflow_pages\tmax_overflow_px\tedits\tedit_fail\terror\n"


@pytest.mark.parametrize("docs, modes, summary, code", [
    ("a\t/pairs/a.hwp\n", "open", HEAD + "a\topen\t1\t0\t0\t0\t0\t\n", 0),
    ("a\t/pairs/a.hwp\n", ",", HEAD, 1),  # PR #11: 경로를 하나도 고르지 않은 실행이 성공으로 끝났다
    ("", "open", HEAD, 1),
    ("a\t/pairs/a.hwp\n", "open", HEAD + "a\topen\t-\t-\t-\t-\t-\tread-error\n", 1),
])
def test_probe_fails_when_nothing_was_measured(tmp_path, docker, docs, modes, summary, code):
    tree = _tree(tmp_path / "t", with_doc=True)
    (tree / "Cargo.toml").write_text("")
    (tmp_path / "pairs").mkdir()
    (tmp_path / "list.tsv").write_text(docs)
    docker("test result: ok. 2 passed; 0 failed", summary)
    run = subprocess.run(["sh", str(PROBE), str(tmp_path / "pairs"), str(tmp_path / "out")], capture_output=True, text=True,
                         env={**os.environ, "PROBE_TREE": str(tree), "PROBE_LIST_FILE": str(tmp_path / "list.tsv"), "PROBE_MODES": modes})
    assert run.returncode == code, run.stdout + run.stderr


def test_second_run_waits_for_the_running_one(tmp_path, docker, capsys, monkeypatch):
    # 2026-12-29: 두 작업자가 번갈아 돌려 변이 시험이 덩어리마다 거절당했고, 판정 못 한 줄을 일곱 번 다시 돌렸다.
    monkeypatch.setattr(engine_test, "WAIT_SECONDS", 0)
    tree = _tree(tmp_path / "t", with_doc=True)
    args = docker("test result: ok. 1 passed; 0 failed", running=2)
    assert main(["", str(tree), "--", "--lib"]) == 0
    assert "기다린다" in capsys.readouterr().err
    assert (tmp_path / "inspected").read_text() == "3" and "run" in args.read_text().split("\n")


def test_run_that_loses_the_name_race_waits_and_runs_again(tmp_path, docker, monkeypatch):
    # 2026-12-29: 비었다고 본 뒤 docker run 사이에 다른 실행이 이름을 먼저 잡아 "Conflict"로 죽었다.
    monkeypatch.setattr(engine_test, "WAIT_SECONDS", 0)
    tree = _tree(tmp_path / "t", with_doc=True)
    args = docker("test result: ok. 1 passed; 0 failed", conflicts=1)
    assert main(["", str(tree), "--", "--lib"]) == 0
    assert (tmp_path / "runs").read_text() == "2" and "sh" not in args.read_text().split("\n")


def test_limit_counts_from_each_new_run(tmp_path, docker, monkeypatch):
    # 다른 실행들이 이어 돌면 기다린 시간이 길어도 남은 컨테이너가 아니다. 지우라고 하면 살아 있는 실행을 죽인다.
    monkeypatch.setattr(engine_test, "WAIT_SECONDS", 0)
    monkeypatch.setattr(engine_test, "WAIT_LIMIT", 0)
    tree = _tree(tmp_path / "t", with_doc=True)
    docker("test result: ok. 1 passed; 0 failed", running=3, new_ids=True)
    assert main(["", str(tree), "--", "--lib"]) == 0


def test_container_left_past_the_limit_is_reported(tmp_path, docker, capsys, monkeypatch):
    # --rm 컨테이너가 끝없이 남으면 부른 쪽이 죽어 남은 것이다. 기다리지 않고 지우는 명령을 알린다.
    monkeypatch.setattr(engine_test, "WAIT_SECONDS", 0)
    monkeypatch.setattr(engine_test, "WAIT_LIMIT", 0)
    tree = _tree(tmp_path / "t", with_doc=True)
    args = docker("test result: ok. 1 passed; 0 failed", running=True)
    assert main(["", str(tree), "--", "--lib"]) == 1
    assert "docker rm -f dw-engine-test" in capsys.readouterr().err
    assert not (tree / "target").exists() and "run" not in args.read_text().split("\n")


@pytest.mark.parametrize("edits", ["p.write_text('// 옛 소스'); p.write_text(old)", "p.unlink()"])
def test_source_changed_during_the_run_fails(tmp_path, docker, capsys, edits):
    # 옛 소스로 바꿨다가 되돌리면 끝난 뒤의 내용은 같다.
    tree = _tree(tmp_path / "t", with_doc=True)
    docker("test result: ok. 1 passed; 0 failed", edits=f"p = pathlib.Path({str(tree / 'src/main.rs')!r}); old = p.read_text(); {edits}")
    assert main(["", str(tree), "--", "--lib"]) == 1
    assert "도는 사이에" in capsys.readouterr().err


def test_new_case_runs_without_editing_the_manifest(tmp_path, docker):
    # tests/cases/의 새 시험은 등록해야 돈다. 손으로 등록한 줄이 트리에 남아 패치 내보내기를 막았다.
    tree = _tree(tmp_path / "t", with_doc=True)
    (tree / "Cargo.toml").write_text('[[test]]\nname = "old"\npath = "tests/cases/old.rs"\n')
    (tree / "tests/cases").mkdir(parents=True)
    for name in ("old", "new"):
        (tree / f"tests/cases/{name}.rs").write_text("")
    args = docker("test result: ok. 1 passed; 0 failed")
    assert main(["", str(tree), "--", "--test", "new"]) == 0
    mounted = [a[: -len(":/src/Cargo.toml:ro")] for a in args.read_text().split("\n") if a.endswith(":/src/Cargo.toml:ro")]
    assert [Path(m).read_text().count('name = "new"') for m in mounted] == [1]
    assert Path(mounted[0]).read_text().count('name = "old"') == 1
    assert "new" not in (tree / "Cargo.toml").read_text()


def test_refused_probe_leaves_the_running_one_alone(tmp_path, docker):
    # 같은 명령을 또 돌리면 도는 탐침의 목록과 트리를 바꿔 그 결과까지 버리게 했다.
    tree, out = _tree(tmp_path / "t", with_doc=True), tmp_path / "out"
    out.mkdir()
    (out / "list.tsv").write_text("앞 목록")
    (tmp_path / "list").write_text("a\t/pairs/a\n")
    docker("", running=True)
    done = subprocess.run(["bash", str(PROBE), str(tmp_path), str(out)], capture_output=True, encoding="utf-8",
                          env={**os.environ, "PROBE_TREE": str(tree), "PROBE_LIST_FILE": str(tmp_path / "list")})
    assert done.returncode != 0 and "dw-engine-test" in done.stderr
    assert (out / "list.tsv").read_text() == "앞 목록" and not (tree / "tests/cases").exists()
