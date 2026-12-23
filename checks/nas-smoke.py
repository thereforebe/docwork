"""독립 컨테이너·가상 문서로 Python 실행 이미지의 로그인/저장/복원을 확인한다.

--compose를 붙이면 브라우저(Electron)로 새 문서를 10쪽 써서 저장하는 시험도 돈다(Mac에서만).
"""
from io import BytesIO
from hashlib import scrypt
from http.cookiejar import CookieJar
import base64
import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.request
import uuid
import zipfile


def hwpx(text):
    stream = BytesIO()
    with zipfile.ZipFile(stream, "w") as archive:
        archive.writestr("Contents/section0.xml", '<hp:sec xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph"><hp:p><hp:run><hp:t>' + text + '</hp:t></hp:run></hp:p></hp:sec>')
    return stream.getvalue()


def main():
    image = sys.argv[1]
    name = "docwork-migration-smoke-" + uuid.uuid4().hex[:10]
    password, salt = "synthetic-smoke-password", b"virtual-test-salt"
    digest = scrypt(password.encode(), salt=salt, n=16384, r=8, p=1)
    encoded = "scrypt$" + base64.b64encode(salt).decode() + "$" + base64.b64encode(digest).decode()
    docker = lambda *args: subprocess.check_output(["docker", *args], text=True).strip()
    # Docker Desktop의 macOS bind mount는 파일 UID를 가상화한다. 실제 Linux UID 검사는
    # 독립 named volume에서 수행하며 기존 사용자 볼륨은 건드리지 않는다.
    volumes = [name + "-documents", name + "-data"]
    for volume in volumes:
        docker("volume", "create", volume)
    docker("run", "--name", name + "-setup", "--user", "0:0", "--entrypoint", "sh",
           "-v", volumes[0] + ":/documents", "-v", volumes[1] + ":/data", image,
           "-c", f"chown {os.getuid()}:{os.getgid()} /documents /data")
    docker("run", "-d", "--name", name, "--user", f"{os.getuid()}:{os.getgid()}",
           "-p", "127.0.0.1::8787", "--read-only", "--tmpfs", "/tmp:rw,noexec,nosuid,size=128m",
           "-e", "DOCWORK_PASSWORD_HASH=" + encoded,
           "--mount", f"type=volume,source={volumes[0]},target=/documents,volume-nocopy",
           "--mount", f"type=volume,source={volumes[1]},target=/data,volume-nocopy", image)
    try:
        port = json.loads(docker("inspect", name))[0]["NetworkSettings"]["Ports"]["8787/tcp"][0]["HostPort"]
        url = "http://127.0.0.1:" + port
        opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(CookieJar()))

        def request(path, data=None, method="GET", headers=None):
            return opener.open(urllib.request.Request(url + path, data=data, method=method, headers=headers or {}), timeout=20)

        for attempt in range(90):
            try:
                assert json.load(request("/health"))["status"] == "ok"
                break
            except OSError:
                if attempt == 89:
                    raise
                time.sleep(1)
        with request("/api/login", json.dumps({"password": password}).encode(), "POST", {"Content-Type": "application/json"}) as response:
            csrf = json.load(response)["csrf"]
        headers = {"X-CSRF-Token": csrf, "Content-Type": "application/octet-stream",
                   "X-Export-Report": json.dumps({"schemaVersion": 1, "outputFormat": "hwpx", "count": 0, "losses": []})}
        original = hwpx("가상 구조 이관 시험")
        created = json.load(request("/api/documents?path=migration-smoke.hwpx", original, "POST", headers))
        assert created["saved"] and request(f"/api/documents/{created['id']}/content").read() == original
        next_headers = {**headers, "If-Match": '"' + created["hash"] + '"'}
        saved = json.load(request(f"/api/documents/{created['id']}/content", hwpx("가상 변경 시험"), "PUT", next_headers))
        assert saved["saved"]
        try:
            request(f"/api/documents/{created['id']}/content", original, "PUT", next_headers)
            raise AssertionError("오래된 원본 해시로 저장됨")
        except urllib.error.HTTPError as error:
            assert error.code == 412
        versions = json.load(request(f"/api/documents/{created['id']}/versions"))
        restore_headers = {**headers, "If-Match": '"' + saved["hash"] + '"'}
        restored = json.load(request(f"/api/documents/{created['id']}/versions/{versions[0]['id']}/restore", b"", "POST", restore_headers))
        assert restored["saved"] and request(f"/api/documents/{created['id']}/content").read() == original
        assert request("/rhwp/").status == 200
        checks = ["health", "login", "editor", "save", "etag-conflict", "restore"]
        if "--compose" in sys.argv:
            # 브라우저로 새 문서를 10쪽 쓰고 저장한다(Electron이 있는 Mac에서만, apps/macos/scripts/nas-compose-check.cjs).
            macos = os.path.join(os.path.dirname(__file__), "..", "apps", "macos")
            subprocess.run(["npx", "electron", "scripts/nas-compose-check.cjs", url], cwd=macos, check=True,
                           env={**os.environ, "DOCWORK_TEST_PASSWORD": password})
            checks.append("compose")
    except BaseException:
        # 실패하면 진단하도록 컨테이너와 가상 자료를 남기고 실행만 종료한다.
        # 여기서 난 실패가 원래 예외를 가리지 않게 결과를 묻지 않는다.
        subprocess.run(["docker", "stop", name], stdout=subprocess.DEVNULL)
        subprocess.run(["docker", "logs", name], stdout=sys.stderr)
        raise
    docker("rm", "-f", name, name + "-setup")
    docker("volume", "rm", *volumes)
    print(json.dumps({"ok": True, "checks": checks}, ensure_ascii=False))


if __name__ == "__main__":
    main()
