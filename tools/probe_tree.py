"""측정 트리 점검: tools/hancom_layout_probe.sh가 Docker 빌드 전에 부른다.

- 트리마다 따로 쓰는 cargo target 볼륨 이름을 표준 출력으로 낸다. 서로 다른 트리가 한 볼륨을 같이 쓰면
  cargo가 /src 경로와 수정 시각만 보고 앞 트리의 빌드를 재사용해, 다른 엔진인데 출력이 바이트 동일해진다.
- 원본 태그가 뺀 mydocs/·pdf/ 아래 include_str!/include_bytes! 대상이 트리에 없으면 경로를 들고 실패한다
  (Docker 빌드 몇 분 뒤 컴파일 오류로 알게 되는 대신). 대상 고르기는 editor/rust-source.mjs includedDocs와 같다.
사용: python3 tools/probe_tree.py <트리>
"""
import hashlib
import re
import sys
from pathlib import Path

INCLUDE = re.compile(r'include_(?:str|bytes)!\(\s*"([^"]*(?:mydocs|pdf)/[^"{}*?]+)"')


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


def main(argv: list[str]) -> int:
    tree = Path(argv[1])
    missing = missing_includes(tree)
    if missing:
        print(f"측정 트리 {tree}에 include 대상 {len(missing)}개가 없다. 원본 커밋에서 받는다: "
              f"git -C {tree} checkout <원본 커밋> -- <경로>", file=sys.stderr)
        for path in missing[:20]:
            print("  " + path, file=sys.stderr)
        return 1
    print(volume(tree))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
