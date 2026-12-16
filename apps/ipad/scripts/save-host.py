#!/usr/bin/env python3
"""원본 저장 UI 시험이 Mac 쪽 위치 폴더의 파일을 읽고 쓰는 HTTP 창구(test-ui-save.sh가 띄움).

실기기의 시험 실행 앱은 Mac 파일을 직접 읽지 못해 이 창구를 거친다(시뮬레이터도 같은 길을 쓴다).
GET /ping, GET /file/<이름>(없으면 404), PUT /file/<이름>[?future=초](쓴 뒤 수정 시각을 지금+초로), GET /sample/<이름>.
이름은 폴더 없는 .hwp·.hwpx 파일 이름만 받는다.
실행: save-host.py <위치 폴더> <샘플 폴더> <주소> <포트>
"""
import http.server
import os
import re
import sys
import time
import urllib.parse

save_dir, samples, address, port = sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4])
NAME = re.compile(r"[\w-]+\.hwpx?")


class Handler(http.server.BaseHTTPRequestHandler):
    def target(self):
        url = urllib.parse.urlsplit(self.path)
        kind, _, name = url.path.strip("/").partition("/")
        folder = {"file": save_dir, "sample": samples}.get(kind)
        path = os.path.join(folder, name) if folder and NAME.fullmatch(name) else None
        return kind, path, urllib.parse.parse_qs(url.query)

    def reply(self, code, body=b""):
        self.send_response(code)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        kind, path, _ = self.target()
        if kind == "ping":
            return self.reply(200)
        if not path:
            return self.reply(400)
        try:
            with open(path, "rb") as f:
                data = f.read()
        except FileNotFoundError:
            return self.reply(404)
        self.reply(200, data)

    def do_PUT(self):
        kind, path, query = self.target()
        if kind != "file" or not path:
            return self.reply(400)
        data = self.rfile.read(int(self.headers["Content-Length"]))
        with open(path, "wb") as f:
            f.write(data)
        if "future" in query:
            # 같은 초 안의 쓰기와 헷갈리지 않게 수정 시각을 뚜렷이 옮긴다(앱의 변경 판정은 수정 시각 비교).
            moved = time.time() + float(query["future"][0])
            os.utime(path, (moved, moved))
        self.reply(200)

    def log_message(self, fmt, *args):
        sys.stderr.write("save-host: " + fmt % args + "\n")


http.server.ThreadingHTTPServer((address, port), Handler).serve_forever()
