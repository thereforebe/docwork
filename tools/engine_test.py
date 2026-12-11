"""rhwp 엔진 트리에서 cargo test를 Docker로 돌리는 하나뿐인 길. 탐침(tools/hancom_layout_probe.sh)도 이것을 부른다.

사용: python3 tools/engine_test.py <트리> [docker run 옵션 ...] -- <cargo test 인자 ...>
  예: python3 tools/engine_test.py output/<폴더>/merge -- --lib -- inline_flow::tests
  컴파일만 볼 때: python3 tools/engine_test.py <트리> -- check
부르는 쪽의 RHWP_* 환경 변수는 컨테이너에 그대로 넘긴다.
이미지는 저장소 루트에서 만든다: docker build --target editor-toolchain -t docwork-editor-toolchain:latest .

손으로 쓴 docker run이 되풀이해 틀린 것을 여기서 맡는다.
- 트리마다 cargo target 볼륨을 따로 쓴다. 두 트리가 한 볼륨을 쓰면 cargo가 앞 트리의 빌드를 재사용한다.
- cargo는 수정 시각만 본다. 앞 실행 뒤 내용이 바뀐 소스는 시각을 새로 찍어 다시 짓게 한다(rsync -a는 옛 시각을 남긴다).
- 원본 태그가 뺀 mydocs/·pdf/ include 대상이 없으면 빌드 전에 경로를 알리고 멈춘다. 고르기는 editor/rust-source.mjs includedDocs와 같다.
- 시험이 하나도 돌지 않으면(이름 오타, 등록 안 된 시험) 성공으로 끝내지 않는다.
"""
import hashlib
import json
import os
import re
import subprocess
import sys
from pathlib import Path

IMAGE = "docwork-editor-toolchain:latest"
# Dockerfile의 같은 이름 단계(Rust 도구·패치한 원본). 이미지가 없으면 이 명령을 알리고 멈춘다.
BUILD_IMAGE = f"docker build --target editor-toolchain -t {IMAGE} ."
INCLUDE = re.compile(r'include_(?:str|bytes)!\(\s*"([^"]*(?:mydocs|pdf)/[^"{}*?]+)"')
RESULT = re.compile(rb"^test result: \w+\. (\d+) passed; (\d+) failed", re.M)
# shortcut: samples/·mydocs/ include 자료의 바뀜은 보지 않는다, 그 자료를 고쳐 다시 짓는 일이 생기면 목록에 더한다.
SOURCES = ("src", "crates", "vendor", "data", "tests", "build.rs", "Cargo.toml", "Cargo.lock")


def volume(tree: Path) -> str:
    return "dw-rhwp-target-probe-" + hashlib.sha256(str(tree.resolve()).encode()).hexdigest()[:12]


def missing_includes(tree: Path) -> list[str]:
    root = tree.resolve()
    missing = set()
    for rs in root.glob("src/**/*.rs"):
        for m in INCLUDE.finditer(rs.read_text(encoding="utf-8", errors="ignore")):
            target = (rs.parent / m.group(1)).resolve()
            if not target.exists():
                missing.add(target.relative_to(root).as_posix() if target.is_relative_to(root) else str(target))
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


def main(argv: list[str]) -> int:
    if len(argv) < 3 or "--" not in argv:
        print(__doc__, file=sys.stderr)
        return 2
    split = argv.index("--")
    tree, options, cargo = Path(argv[1]).resolve(), argv[2:split], argv[split + 1:]
    missing = missing_includes(tree)
    if missing:
        print(f"엔진 트리 {tree}에 include 대상 {len(missing)}개가 없다. 원본 커밋에서 받는다: "
              f"git -C {tree} checkout <원본 커밋> -- <경로>", file=sys.stderr)
        for path in missing[:20]:
            print("  " + path, file=sys.stderr)
        return 1
    if subprocess.run(["docker", "image", "inspect", IMAGE], capture_output=True).returncode != 0:
        print(f"Docker 이미지 {IMAGE}가 없다. 저장소 루트에서 만든다: {BUILD_IMAGE}", file=sys.stderr)
        return 1
    touch_changed(tree)
    check = cargo[:1] == ["check"]  # 컴파일만 본다(패치 스택 다시 얹기)
    # 컨테이너 제한(2026-11-24): 권한 제거·권한 상승 금지·네트워크 차단·소스 읽기 전용. 결과는 제한 없는 실행과 바이트 동일(QS 457/457 확인).
    # shortcut: 오프라인 고정(CARGO_NET_OFFLINE), 패치가 새 크레이트를 더하면 --network none을 잠시 빼고 받은 뒤 되돌린다.
    command = ["docker", "run", "--rm", "--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--network", "none",
               "--pids-limit", "4096", "-e", "CARGO_NET_OFFLINE=true", "-e", "CARGO_BUILD_JOBS=6",
               "-v", f"{tree}:/src:ro", "-v", "dw-cargo-reg:/opt/cargo/registry", "-v", f"{volume(tree)}:/src/target", "-w", "/src",
               *(x for name in sorted(os.environ) if name.startswith("RHWP_") for x in ("-e", name)),
               *options, IMAGE, "cargo", *(["check"] if check else ["test", "--profile", "release-test"]), "-p", "rhwp", *cargo[check:]]
    ran = 0
    with subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.STDOUT) as process:
        for line in process.stdout:
            sys.stdout.buffer.write(line)
            sys.stdout.buffer.flush()
            if m := RESULT.match(line):
                ran += int(m[1]) + int(m[2])
    if process.returncode == 0 and ran == 0 and not check:
        print("시험이 하나도 돌지 않았다: 시험 이름과 Cargo.toml [[test]] 등록을 확인한다", file=sys.stderr)
        return 1
    return process.returncode


if __name__ == "__main__":
    sys.exit(main(sys.argv))
