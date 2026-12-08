// 127.0.0.1 전용 정적 파일 서버.
// @rhwp/editor SDK와 Studio는 HTTP(S) origin에서만 동작하므로(file: 거부) 앱 안에서 띄운다.
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const { pipeline } = require('node:stream');
const path = require('node:path');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.gif': 'image/gif',
  '.jpg': 'image/jpeg',
  '.hwp': 'application/octet-stream',
  '.hwpx': 'application/octet-stream',
};

// 모든 응답에 붙이는 CSP. 호스트·Studio·인쇄 문서(print.html)·새 창에 같이 적용된다(iPad LoopbackServer와 같게 유지).
// 'wasm-unsafe-eval'은 rhwp·CanvasKit WASM 컴파일용이고 JS eval은 허용하지 않는다. 그림·글꼴·저장은 blob:/data:를 쓴다.
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data: blob:",
  "connect-src 'self' data: blob:",
  "media-src 'self' data: blob:",
  "worker-src 'self' blob:",
  "frame-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
  "frame-ancestors 'self'",
].join('; ');

// 서비스 워커는 막는다: 앱이 이미 모든 파일을 로컬에 갖고 있고, 캐시가 남으면 업데이트가 반영되지 않는다.
// 정규화한 루트 기준 경로로 비교하고 대소문자는 무시한다(macOS 파일 시스템은 대소문자를 가리지 않음).
const BLOCKED = new Set(['studio/sw.js', 'studio/registersw.js']);

// iPad HwpEditor/WebPathRules.swift의 resolve와 같은 규칙이다. 한쪽을 바꾸면 다른 쪽도 바꾼다.
// 두 구현은 packages/native-host/web-rules.json의 같은 벡터로 시험한다.
function resolveRequest(root, urlPath) {
  let p;
  try {
    p = decodeURIComponent(urlPath.split('?')[0]);
  } catch {
    return null;
  }
  if (!p.startsWith('/') || p.includes('\0')) return null;
  if (p.endsWith('/')) p += 'index.html';
  const parts = p.split('/').filter(Boolean);
  // '.'·'..'가 든 경로는 정규화 전에 거부한다(%2e%2e 등 인코딩 우회 포함).
  if (parts.some((x) => x === '.' || x === '..')) return null;
  const file = path.resolve(root, ...parts);
  if (file !== root && !file.startsWith(root + path.sep)) return null;
  if (BLOCKED.has(parts.join('/').toLowerCase())) return null;
  return file;
}

// 실제로 묶인 주소(127.0.0.1:<포트>)로 온 요청만 받고, Origin이 있으면 앱 origin이어야 한다.
// 다른 사이트의 요청·DNS rebinding으로 루프백 자원을 읽는 것을 막는다(같은 기기의 프로세스를 막는 인증은 아니다).
function allowedRequest(req) {
  const host = `127.0.0.1:${req.socket.localPort}`;
  if (req.headers.host !== host) return false;
  return req.headers.origin === undefined || req.headers.origin === `http://${host}`;
}

function createServer(root) {
  root = path.resolve(root);
  return http.createServer((req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405).end();
      return;
    }
    if (!allowedRequest(req)) {
      res.writeHead(403).end();
      return;
    }
    const file = resolveRequest(root, req.url || '/');
    if (!file) {
      res.writeHead(404).end();
      return;
    }
    fs.stat(file, (err, st) => {
      if (err || !st.isFile()) {
        res.writeHead(404).end();
        return;
      }
      const head = () => res.writeHead(200, {
        'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
        'Content-Length': st.size,
        // no-store: 앱을 갱신해도 옛 Studio를 디스크 캐시에서 다시 쓰지 않게 한다(iPad LoopbackServer와 같게).
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': CSP,
      });
      if (req.method === 'HEAD') {
        head().end();
        return;
      }
      // 파일을 연 뒤에 200을 보낸다. 열기 실패(권한·stat 뒤 삭제)는 500, 읽는 중 실패·클라이언트 중단은
      // pipeline이 양쪽을 닫는다(오류 처리기가 없으면 응답이 끝나지 않고 프로세스 예외가 된다).
      const stream = fs.createReadStream(file);
      stream.once('error', () => { if (!res.headersSent) res.writeHead(500).end(); });
      stream.once('open', () => {
        head();
        pipeline(stream, res, () => {});
      });
    });
  });
}

// 고정 포트를 쓴다: origin이 같아야 Studio의 자동 저장 복구본(IndexedDB)·설정이 다음 실행에도 남는다.
// ponytail: 47823~47832가 모두 사용 중이면 실패. 그때는 범위를 넓힌다.
function listen(root, firstPort = 47823, tries = 10) {
  return new Promise((resolve, reject) => {
    const attempt = (port, left) => {
      const server = createServer(root);
      server.once('error', (e) => {
        if (e.code === 'EADDRINUSE' && left > 1) attempt(port + 1, left - 1);
        else reject(e);
      });
      server.listen(port, '127.0.0.1', () => resolve({ server, origin: `http://127.0.0.1:${port}` }));
    };
    attempt(firstPort, tries);
  });
}

// url이 앱 origin 자체이거나 그 아래 주소인지. Electron 권한 확인은 origin을 끝에 '/'가 붙은 꼴로 넘긴다.
function isOriginUrl(url, origin) {
  return origin !== null && (url === origin || url.startsWith(origin + '/'));
}

module.exports = { listen, resolveRequest, isOriginUrl, CSP, MIME };
