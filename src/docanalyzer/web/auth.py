from hashlib import scrypt, sha256
import base64
import getpass
import hmac
import secrets
import time

from .index import Index


def password_hash(password: str) -> str:
    salt = secrets.token_bytes(16)
    digest = scrypt(password.encode("utf-8"), salt=salt, n=16384, r=8, p=1)
    return "scrypt$" + base64.b64encode(salt).decode() + "$" + base64.b64encode(digest).decode()


def check_password(password: str, encoded: str) -> bool:
    try:
        algorithm, salt, expected = encoded.split("$")
        if algorithm != "scrypt" or len(password) > 1024:
            return False
        actual = scrypt(password.encode("utf-8"), salt=base64.b64decode(salt, validate=True), n=16384, r=8, p=1)
        return hmac.compare_digest(actual, base64.b64decode(expected, validate=True))
    except (ValueError, TypeError):
        return False


class Sessions:
    def __init__(self, index: Index):
        self.index = index

    def create(self) -> tuple[str, str]:
        token, csrf = secrets.token_urlsafe(32), secrets.token_urlsafe(32)
        with self.index.connection() as db:
            db.execute("DELETE FROM sessions WHERE expires<?", (time.time(),))
            db.execute("INSERT INTO sessions VALUES(?,?,?)", (sha256(token.encode()).hexdigest(), csrf, time.time() + 86400))
        return token, csrf

    def get(self, token: str) -> str | None:
        if len(token) > 128:
            return None
        with self.index.connection() as db:
            row = db.execute("SELECT csrf FROM sessions WHERE token=? AND expires>?",
                             (sha256(token.encode()).hexdigest(), time.time())).fetchone()
        return row[0] if row else None

    def remove(self, token: str):
        with self.index.connection() as db:
            db.execute("DELETE FROM sessions WHERE token=?", (sha256(token.encode()).hexdigest(),))


if __name__ == "__main__":
    import argparse
    import os
    from pathlib import Path
    parser = argparse.ArgumentParser(description="웹앱 비밀번호 해시 생성")
    parser.add_argument("--env-file", type=Path, help="기존 배포 설정에 해시 추가(해시를 화면에 출력하지 않음)")
    args = parser.parse_args()
    password = getpass.getpass("웹앱 비밀번호: ")
    if len(password) < 12:
        raise SystemExit("12자 이상 비밀번호를 사용하세요")
    if password != getpass.getpass("비밀번호 확인: "):
        raise SystemExit("비밀번호가 일치하지 않습니다")
    encoded = password_hash(password)
    if args.env_file:
        path = args.env_file
        if not path.is_file() or path.is_symlink():
            raise SystemExit("기존 일반 설정 파일을 지정하세요")
        contents = path.read_text(encoding="utf-8")
        lines = [line for line in contents.splitlines() if not line.startswith("DOCWORK_PASSWORD_HASH=")]
        # Compose single quotes preserve the dollar signs in the scrypt hash.
        lines.append("DOCWORK_PASSWORD_HASH='" + encoded + "'")
        path.write_text("\n".join(lines) + "\n", encoding="utf-8")
        os.chmod(path, 0o600)
        print("비밀번호 해시를 배포 설정에 저장했습니다")
    else:
        print(encoded)
