"""NAS compose 설정 변경용 ZIP(compose.yaml 하나)을 만든다. 코드 배포는 nas-deployer가 한다.

Git 제외 private/nas.env의 경로·UID/GID·바인딩을 compose.yaml에 고정값으로 넣는다.
비밀번호 해시는 ZIP에 넣지 않고 NAS의 private/nas.env에서 env_file로 읽는다.
`build:`가 없어 DSM에서 빌드해도 앱 폴더의 옛 코드로 이미지를 만들지 않는다. 이미지 태그는 고정값이며
배포 컨트롤러가 배포할 때마다 이 태그를 새 이미지로 옮기므로, compose를 바꿔도 같은 이미지를 가리킨다.
"""
from hashlib import sha256
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
import subprocess

ROOT = Path(__file__).resolve().parents[1]
REQUIRED = ("DOCWORK_SOURCE_DIR", "DOCWORK_STATE_DIR", "DOCWORK_UID", "DOCWORK_GID", "DOCWORK_BIND_IP", "DOCWORK_PORT")

COMPOSE = """\
# NAS 반영 ZIP 전용(tools/package_nas.py, 커밋 {tag}에서 생성). 저장소의 compose.yaml과 달리 값이 고정되어 있다.
name: docwork-web
services:
  docwork:
    image: docwork-web:nas
    user: "{uid}:{gid}"
{group_add}    ports:
      - "{bind}:{port}:8787"
    # 비밀번호 해시·쿠키 설정은 NAS의 private/nas.env에서 읽는다(ZIP에 없음, 덮어쓰지 않음).
    env_file: private/nas.env
    volumes:
      - type: bind
        source: {source}
        target: /documents
        bind:
          create_host_path: false
      - type: bind
        source: {state}
        target: /data
        bind:
          create_host_path: false
    restart: unless-stopped
    init: true
    # Bounds a runaway parse or regular expression; raise mem_limit if a large document gets OOM-killed.
    mem_limit: 2g
    pids_limit: 256
    read_only: true
    tmpfs:
      - /tmp:size=128m,mode=1777,noexec,nosuid
    security_opt:
      - no-new-privileges:true
    cap_drop:
      - ALL
    stop_grace_period: 15s
"""

# Only when private/nas.env sets DOCWORK_READ_SUBNET and DOCWORK_READ_IP: a network with no internet route that
# the docwork-mcp project joins by this fixed name (external), so the read token's allowed address stays fixed.
READ_NETWORK = """\
    networks:
      default: {{}}
      read:
        ipv4_address: {ip}
networks:
  read:
    name: docwork-read
    internal: true
    ipam:
      config:
        - subnet: {subnet}
"""


def settings(path: Path) -> dict:
    values = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        if "=" in line and not line.lstrip().startswith("#"):
            key, value = line.split("=", 1)
            values[key.strip()] = value.strip().strip("'\"")
    if "DOCWORK_PASSWORD_HASH" in values or "DOCWORK_READ_TOKEN_HASH" in values:
        raise SystemExit("로컬 private/nas.env에 비밀번호·읽기 토큰 해시를 두지 마세요")
    missing = [key for key in REQUIRED if not values.get(key)]
    if missing:
        raise SystemExit("private/nas.env에 값 필요: " + ", ".join(missing))
    return values


def render(values: dict, tag: str) -> str:
    groups = [g.strip() for g in values.get("DOCWORK_GROUPS", "").split(",") if g.strip()]
    group_add = "    group_add:\n" + "".join(f'      - "{g}"\n' for g in groups) if groups else ""
    return COMPOSE.format(tag=tag, uid=values["DOCWORK_UID"], gid=values["DOCWORK_GID"], group_add=group_add,
                          bind=values["DOCWORK_BIND_IP"], port=values["DOCWORK_PORT"],
                          source=values["DOCWORK_SOURCE_DIR"], state=values["DOCWORK_STATE_DIR"]) + (
        READ_NETWORK.format(ip=values["DOCWORK_READ_IP"], subnet=values["DOCWORK_READ_SUBNET"])
        if values.get("DOCWORK_READ_SUBNET") and values.get("DOCWORK_READ_IP") else "")


def main():
    if subprocess.run(["git", "status", "--porcelain", "--untracked-files=no"], cwd=ROOT,
                      capture_output=True, text=True, check=True).stdout.strip():
        raise SystemExit("커밋하지 않은 변경이 있습니다. 커밋 후 묶으세요")
    tag = subprocess.run(["git", "rev-parse", "--short", "HEAD"], cwd=ROOT,
                         capture_output=True, text=True, check=True).stdout.strip()
    compose = render(settings(ROOT / "private/nas.env"), tag)
    output = ROOT / "output/docsearch" / f"docwork-web-nas-{tag}.zip"
    output.parent.mkdir(parents=True, exist_ok=True)
    with ZipFile(output, "w", ZIP_DEFLATED) as archive:
        archive.writestr("compose.yaml", compose)
    print(f"NAS 설정 묶음: {output.relative_to(ROOT).as_posix()} (이미지 docwork-web:nas)")
    print("SHA-256: " + sha256(output.read_bytes()).hexdigest())


if __name__ == "__main__":
    main()
