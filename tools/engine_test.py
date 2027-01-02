"""rhwp 엔진 트리에서 cargo test를 Docker로 돌리는 하나뿐인 길. 탐침(tools/hancom_layout_probe.sh)도 이것을 부른다.

사용: python3 tools/engine_test.py <트리> [docker run 옵션 ...] -- <cargo test 인자 ...>
  예: python3 tools/engine_test.py output/<폴더>/merge -- --lib -- inline_flow::tests
  컴파일만 볼 때: python3 tools/engine_test.py <트리> -- check
부르는 쪽의 RHWP_* 환경 변수는 컨테이너에 그대로 넘긴다.
이미지는 저장소 루트에서 만든다: docker build --target editor-toolchain -t docwork-editor-toolchain:latest .

손으로 쓴 docker run이 되풀이해 틀린 것을 여기서 맡는다.
- 트리마다 cargo target 볼륨을 따로 쓴다. 두 트리가 한 볼륨을 쓰면 cargo가 앞 트리의 빌드를 재사용한다.
- cargo는 수정 시각만 본다. 앞 실행 뒤 내용이 바뀐 소스는 시각을 새로 찍어 다시 짓게 한다(rsync -a는 옛 시각을 남긴다).
- 시험이 읽는 표본(samples/·mydocs/·pdf/)은 트리가 아니라 커밋에서 꺼내 컨테이너에 얹는다. 트리 안에 채우지 않는다.
  꺼낸 표본은 트리와 상관없이 본 작업 폴더의 output/rhwp-samples 하나에 두고, 트리마다 다른 파일만 받거나 치운다.
- 저장소가 아닌 트리에 mydocs/·pdf/ include 대상이 없으면 빌드 전에 경로를 알리고 멈춘다. 고르기는 editor/rust-source.mjs includedDocs와 같다.
- 시험이 하나도 돌지 않으면(이름 오타, 등록 안 된 시험) 성공으로 끝내지 않는다.
- 한 번에 하나만 돈다(컨테이너 이름이 같고 메모리가 모자란다). 다른 실행이 돌고 있으면 끝나기를 기다린다. 도는 사이에 소스가 바뀌면 어느 소스의 결과인지 모르므로 실패로 끝낸다.
- `--test`로 부른 tests/cases/의 시험이 Cargo.toml에 없으면 등록한 사본을 컨테이너에만 얹는다. 트리의 Cargo.toml은 고치지 않는다.
"""
from __future__ import annotations  # macOS의 python3은 3.9다

import hashlib
import json
import os
import re
import signal
import subprocess
import sys
import time
from pathlib import Path

try:
    import fcntl
except ImportError:  # Windows: 엔진 시험은 Docker가 있는 Mac에서만 돈다
    fcntl = None

IMAGE = "docwork-editor-toolchain:latest"
CONTAINER = "dw-engine-test"
WAIT_SECONDS = 15  # 다른 실행이 끝났는지 보는 간격
WAIT_LIMIT = 6 * 3600  # 이보다 오래 남은 컨테이너는 부른 쪽이 죽어 남긴 것으로 본다
CONFLICT = b"is already in use by container"
# Dockerfile의 같은 이름 단계(Rust 도구·패치한 원본). 이미지가 없으면 이 명령을 알리고 멈춘다.
BUILD_IMAGE = f"docker build --target editor-toolchain -t {IMAGE} ."
INCLUDE = re.compile(r'include_(?:str|bytes)!\(\s*"([^"]*(?:mydocs|pdf)/[^"{}*?]+)"')
MATERIALS = ("samples", "mydocs", "pdf")
RESULT = re.compile(rb"^test result: \w+\. (\d+) passed; (\d+) failed", re.M)
SOURCES = ("src", "crates", "vendor", "data", "tests", "build.rs", "Cargo.toml", "Cargo.lock")


def volume(tree: Path) -> str:
    # 뒤끝은 tools/patch_mutants.py가 붙인다. 볼륨을 함께 쓰면 다음 시험이 변이를 넣은 빌드를 그대로 쓴다.
    return "dw-rhwp-target-probe-" + hashlib.sha256(str(tree.resolve()).encode()).hexdigest()[:12] + os.environ.get("DOCWORK_TARGET_SUFFIX", "")


def samples_dir() -> Path:
    """표본 폴더는 하나다: worktree에서 불러도 저장소 본 작업 폴더의 output/rhwp-samples. 시험은 DOCWORK_SAMPLES로 바꾼다."""
    if override := os.environ.get("DOCWORK_SAMPLES"):
        return Path(override)
    here = Path(__file__).resolve().parents[1]
    common = subprocess.run(["git", "-C", str(here), "rev-parse", "--path-format=absolute", "--git-common-dir"],
                            capture_output=True, text=True).stdout.strip()
    return (Path(common).parent if common else here) / "output" / "rhwp-samples"


def materials(tree: Path) -> Path | None:
    """커밋한 표본을 표본 폴더(samples_dir)로 꺼낸다. 희소 트리 안에 채우면 git rebase·checkout이 시험 중에도 치운다(2026-12-21·23).
    mydocs/는 모두 12GB라 .rs에 적힌 경로로 시작하는 파일만 꺼낸다(폴더와 `{key}` 앞까지만 적은 것도 그 아래를 모두 꺼낸다)."""
    if not (tree / ".git").exists() or subprocess.run(["git", "-C", str(tree), "rev-parse"], capture_output=True).returncode:
        return None

    def git(*args: str, **options) -> bytes:
        return subprocess.run(["git", "-C", str(tree), *args], stdout=subprocess.PIPE, **options).stdout

    changes = git("status", "--porcelain", "--", *MATERIALS, check=True).decode().splitlines()
    if new := [line for line in changes if not line.startswith(" D")]:
        raise ValueError("커밋하지 않은 표본이 있다. 시험은 커밋한 표본만 읽는다:\n" + "\n".join(new[:20]))
    whole = {b"mydocs/", b"pdf/", b"mydocs/pr/assets", b"mydocs/pr/assets/"}  # 폴더 전체를 가리키는 말은 표본 이름이 아니다
    named = tuple(set(re.findall(rb'"[^"\n]*?((?:mydocs|pdf)/[^"{\n]*)', git("grep", "-hE", "(mydocs|pdf)/", "--", "*.rs"))) - whole)
    entries = [line.split(b"\t", 1) for line in git("ls-tree", "-r", "-z", "HEAD", "--", *MATERIALS, check=True).split(b"\0") if line]
    wanted = {path: meta for meta, path in entries if path.startswith((b"samples/", *named))}
    # 부분 복제본에서는 없는 표본을 하나씩 받아 모두 받으면 한 시간이 넘는다(2026-12-26). 트리마다 조금 다른 표본도 한 폴더에서 다른 것만 바꾼다.
    place = samples_dir()
    manifest = place / "manifest"  # 꺼내 둔 파일: 경로마다 git ls-tree의 모드·종류·blob

    def save(entries: dict[bytes, bytes]) -> None:
        part = manifest.with_name("manifest.part")  # 쓰다 끊겨도 manifest가 반쯤 남지 않게 바꿔 끼운다
        part.write_bytes(b"\0".join(meta + b"\t" + path for path, meta in entries.items()))
        os.replace(part, manifest)

    had = dict(line.split(b"\t", 1)[::-1] for line in manifest.read_bytes().split(b"\0") if line) if manifest.exists() else {}
    keep = {path: meta for path, meta in had.items() if wanted.get(path) == meta}
    fetch = [path for path in wanted if path not in keep]
    if keep != had or fetch:
        print(f"표본 {len(fetch)}개를 받고 {len(had) - len(keep)}개를 치운다: {place}", file=sys.stderr, flush=True)
        place.mkdir(parents=True, exist_ok=True)
        # 바꿀 파일은 '모름'으로 적어 둔다. 도중에 멈추면 다음 실행이 원하면 다시 받고, 원하지 않으면 치운다.
        save({**dict.fromkeys([*had.keys() - keep.keys(), *fetch], b"?"), **keep})
        for path in had.keys() - keep.keys():
            (place / os.fsdecode(path)).unlink(missing_ok=True)
        if fetch:
            # checkout은 부분 복제본에 없는 파일을 하나씩 받는다(1,415개에 한 시간 넘게, 2026-12-26·2027-01-02). 없는 것만 모아 한 번에 받는다.
            # 없는 객체를 이름으로 물으면 Git 2.39는 오류로 끝난다. 가진 객체를 모두 적어 빼 본다.
            held = set(git("cat-file", "--batch-all-objects", "--unordered", "--batch-check=%(objectname)", check=True).split())
            if lacking := {wanted[path].split()[2] for path in fetch} - held:
                git("-c", "fetch.negotiationAlgorithm=noop", "fetch", "-q", "origin", "--no-tags", "--no-write-fetch-head", "--recurse-submodules=no",
                    "--filter=blob:none", "--stdin", input=b"\n".join(lacking) + b"\n", check=True)
            index = place / "index"
            index.unlink(missing_ok=True)
            git("--literal-pathspecs", f"--work-tree={place}", "-c", "core.sparseCheckout=false", "checkout", "-q", "HEAD",
                "--pathspec-from-file=-", "--pathspec-file-nul", input=b"\0".join(fetch), check=True,
                env={**os.environ, "GIT_INDEX_FILE": str(index)})
            index.unlink()
        save(wanted)
    for name in MATERIALS:
        (place / name).mkdir(parents=True, exist_ok=True)
    for name in MATERIALS:
        (tree / name).mkdir(exist_ok=True)  # 읽기 전용으로 얹은 트리 안에는 docker가 자리를 만들지 못한다
    return place


def missing_includes(tree: Path, place: Path | None = None) -> list[str]:
    root = tree.resolve()
    missing = set()
    for rs in root.glob("src/**/*.rs"):
        for m in INCLUDE.finditer(rs.read_text(encoding="utf-8", errors="ignore")):
            target = (rs.parent / m.group(1)).resolve()
            rel = target.relative_to(root).as_posix() if target.is_relative_to(root) else str(target)
            if not target.exists() and not (place and (place / rel).exists()):
                missing.add(rel)
    return sorted(missing)


def touch_changed(tree: Path) -> list[str]:
    """앞 실행과 내용이 다른 소스의 수정 시각을 지금으로 바꾼다. 앞 기록이 없으면 모두 바꾼다."""
    state = tree / "target" / ".docwork-sources.json"  # 컨테이너에서는 target 볼륨이 이 폴더를 가린다
    old = json.loads(state.read_text()) if state.exists() else {}
    new = {}
    for name in SOURCES:
        top = tree / name
        for path in sorted(top.rglob("*")) if top.is_dir() else [top]:
            if path.is_file():
                new[path.relative_to(tree).as_posix()] = hashlib.sha256(path.read_bytes()).hexdigest()
    changed = [rel for rel, digest in new.items() if old.get(rel) != digest]
    for rel in changed:
        os.utime(tree / rel)
    state.parent.mkdir(exist_ok=True)
    state.write_text(json.dumps(new))
    return changed


def changed_since(tree: Path, started: float) -> list[Path]:
    # 내용을 견주면 바꿨다가 되돌린 것을 놓친다. 폴더도 봐야 지운 파일이 드러난다.
    return [path for name in SOURCES for path in (tree / name, *(tree / name).rglob("*"))
            if path.exists() and path.stat().st_ctime > started]


def registered_manifest(tree: Path, cargo: list[str]) -> list[str]:
    manifest, text = tree / "Cargo.toml", ""
    for name in (cargo[i + 1] for i, arg in enumerate(cargo[:-1]) if arg == "--test"):
        if (tree / f"tests/cases/{name}.rs").exists() and f'name = "{name}"' not in manifest.read_text(encoding="utf-8"):
            text += f'\n[[test]]\nname = "{name}"\npath = "tests/cases/{name}.rs"\n'
    if not text:
        return []
    copy = tree / "target" / "Cargo.toml"  # Docker가 볼 수 있는 폴더이고 Git이 보지 않는다
    copy.write_text(manifest.read_text(encoding="utf-8") + text, encoding="utf-8")
    return ["-v", f"{copy}:/src/Cargo.toml:ro"]


def wait_for_container() -> bool:
    """Waits while another run holds CONTAINER (one at a time: same name, and memory); False (reported) once one run outlives WAIT_LIMIT."""
    last, deadline, said = None, 0.0, False
    while (found := subprocess.run(["docker", "container", "inspect", "-f", "{{.Id}}", CONTAINER], capture_output=True)).returncode == 0:
        if found.stdout != last:  # 다른 실행으로 바뀌었으면 남은 시간을 그 실행부터 다시 잰다
            last, deadline = found.stdout, time.time() + WAIT_LIMIT
        elif time.time() >= deadline:
            print(f"다른 엔진 시험({CONTAINER})이 {WAIT_LIMIT // 3600}시간 넘게 남아 있다. "
                  f"부른 쪽이 죽어 남은 것이면 docker rm -f {CONTAINER}", file=sys.stderr)
            return False
        if not said:
            print(f"다른 엔진 시험이 돌고 있어 끝나기를 기다린다({CONTAINER})", file=sys.stderr, flush=True)
            said = True
        time.sleep(WAIT_SECONDS)
    return True


def main(argv: list[str]) -> int:
    if len(argv) < 3 or "--" not in argv:
        print(__doc__, file=sys.stderr)
        return 2
    split = argv.index("--")
    tree, options, cargo = Path(argv[1]).resolve(), argv[2:split], argv[split + 1:]
    check = cargo[:1] == ["check"]  # 컴파일만 본다(패치 스택 다시 얹기)
    targets = cargo[:cargo.index("--")] if "--" in cargo else cargo
    # 시험 실행 파일 하나를 짓는 rustc가 4~5GB를 쓴다. JOBS=2로도 여럿을 함께 지으면 11.6GB 컨테이너가 죽는다(2026-12-26·31).
    if not check and (targets.count("--lib") + targets.count("--test") != 1 or targets[-1] == "--test"
                      or any("*" in arg or arg in ("--tests", "--all-targets")
                             or arg.startswith(("--test=", "--bin", "--example", "--bench", "--doc")) for arg in targets)):
        print("시험 바이너리는 한 번에 하나(--lib 또는 --test <이름> 하나)만 돌린다: 여럿을 함께 지으면 컨테이너가 메모리 부족으로 죽는다", file=sys.stderr)
        return 2
    # 표본 폴더를 바꾸는 동안 다른 실행이 그 폴더를 얹고 돌지 않게, 끝날 때까지 잠근다(프로세스가 끝나면 풀린다).
    samples_dir().mkdir(parents=True, exist_ok=True)
    lock = open(samples_dir() / "lock", "w")
    if fcntl:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            print("다른 엔진 시험이 표본 폴더를 쓰고 있어 끝나기를 기다린다", file=sys.stderr, flush=True)
            fcntl.flock(lock, fcntl.LOCK_EX)
    try:
        place = materials(tree)
    except ValueError as error:
        print(error, file=sys.stderr)
        return 1
    missing = missing_includes(tree, place)
    if missing:
        print(f"엔진 트리 {tree}에 include 대상 {len(missing)}개가 없다. 원본 커밋에서 받는다: "
              f"git -C {tree} checkout <원본 커밋> -- <경로>", file=sys.stderr)
        for path in missing[:20]:
            print("  " + path, file=sys.stderr)
        return 1
    if subprocess.run(["docker", "image", "inspect", IMAGE], capture_output=True).returncode != 0:
        print(f"Docker 이미지 {IMAGE}가 없다. 저장소 루트에서 만든다: {BUILD_IMAGE}", file=sys.stderr)
        return 1
    if not wait_for_container():
        return 1
    touch_changed(tree)
    marker = tree / "target" / f".docwork-running-{volume(tree)}"
    # 컨테이너 제한(2026-11-24): 권한 제거·권한 상승 금지·네트워크 차단·소스 읽기 전용. 결과는 제한 없는 실행과 바이트 동일(QS 457/457 확인).
    # shortcut: 오프라인 고정(CARGO_NET_OFFLINE), 패치가 새 크레이트를 더하면 --network none을 잠시 빼고 받은 뒤 되돌린다.
    base = ["docker", "run", "--rm", "--name", CONTAINER, "--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--network", "none",
            "--pids-limit", "4096", "-e", "CARGO_NET_OFFLINE=true", "-e", "CARGO_BUILD_JOBS=6",
            # 한 곳만 고쳐도 엔진 전체를 8분 넘게 다시 지었다(2027-01-01에 약 20번). 조각을 잘게 나눠 바뀐 조각만 짓는다(2~4분).
            "-e", "CARGO_PROFILE_RELEASE_TEST_INCREMENTAL=true", "-e", "CARGO_PROFILE_RELEASE_TEST_CODEGEN_UNITS=256",
            "-v", f"{tree}:/src:ro", *(x for name in MATERIALS if place for x in ("-v", f"{place / name}:/src/{name}:ro")),
            "-v", "dw-cargo-reg:/opt/cargo/registry", "-v", f"{volume(tree)}:/src/target", "-w", "/src",
            *(x for name in sorted(os.environ) if name.startswith("RHWP_") for x in ("-e", name)),
            *registered_manifest(tree, cargo), *options, IMAGE]
    cargo_cmd = ["cargo", *(["check"] if check else ["test", "--profile", "release-test"]), "-p", "rhwp", *cargo[check:]]
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(1))
    while True:  # 비었다고 본 뒤 docker run 사이에 다른 실행이 이름을 먼저 잡으면 다시 기다린다
        ran, started, lost, killed, dirty = 0, time.time(), False, False, marker.exists()
        # 앞 실행이 중단·강제종료됐으면 깨진 incremental 캐시를 먼저 비운다(#198).
        clean = ["sh", "-c", 'rm -rf /src/target/*/incremental && exec "$@"', "_"] if dirty else []
        if not dirty:
            marker.touch()
        with subprocess.Popen([*base, *clean, *cargo_cmd], stdout=subprocess.PIPE, stderr=subprocess.STDOUT) as process:
            try:
                for line in process.stdout:
                    sys.stdout.buffer.write(line)
                    sys.stdout.buffer.flush()
                    lost = lost or CONFLICT in line
                    killed = killed or b"(signal: 9, SIGKILL" in line
                    if m := RESULT.match(line):
                        ran += int(m[1]) + int(m[2])
            except BaseException:  # 멈춰도 컨테이너의 cargo는 신호를 받지 않아 계속 돌고, 다음 실행을 막는다
                if not lost:
                    for sig in (signal.SIGTERM, signal.SIGINT):
                        signal.signal(sig, signal.SIG_IGN)
                    subprocess.run(["docker", "kill", CONTAINER], capture_output=True)
                raise
        if not (lost and process.returncode == 125):
            break
        if not dirty:
            marker.unlink(missing_ok=True)
        if not wait_for_container():
            return 1
        touch_changed(tree)
    if not killed and process.returncode not in (137, 143) and (process.returncode != 125 or not dirty):
        marker.unlink(missing_ok=True)
    if changed := changed_since(tree, started):
        for path in changed:
            os.utime(path)  # 다음 실행이 다시 짓게 한다
        print("도는 사이에 소스가 바뀌어 결과를 쓸 수 없다. 다시 돌린다: " + ", ".join(map(str, changed[:5])), file=sys.stderr)
        return 1
    if process.returncode == 0 and ran == 0 and not check:
        print("시험이 하나도 돌지 않았다: 시험 이름을 확인한다", file=sys.stderr)
        return 1
    return process.returncode


if __name__ == "__main__":
    sys.exit(main(sys.argv))
