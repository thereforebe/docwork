'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { resolveRequest, isOriginUrl, CSP, MIME } = require('../server');

const root = path.resolve('/srv/app');

// 경로·CSP·MIME 규칙은 iPad WebPathRules.swift와 같은 벡터로 확인한다(apps/ipad/Checks/main.swift가 같은 파일을 읽는다).
const rules = require('../../../packages/native-host/web-rules.json');
const FIX = '로컬 서버 규칙은 packages/native-host/web-rules.json, apps/macos/server.js, apps/ipad/HwpEditor/WebPathRules.swift를 함께 고친다';

test('경로 해석이 공통 벡터와 같다(루트 밖·서비스 워커·잘못된 인코딩·점 경로 거부 포함)', () => {
  for (const [target, want] of rules.resolve) {
    assert.strictEqual(resolveRequest(root, target), want === null ? null : path.join(root, ...want.split('/')), `${target}: ${FIX}`);
  }
  for (const blocked of rules.blocked) assert.strictEqual(resolveRequest(root, '/' + blocked), null, `${blocked}: ${FIX}`);
});

test('CSP·MIME이 공통 규칙과 같다', () => {
  assert.strictEqual(CSP, rules.csp.join('; '), FIX);
  // jpeg는 벡터에 없다: iPad는 image/jpeg, 여기는 기본값(application/octet-stream)으로 서로 다르다(기존 동작 보존).
  for (const [ext, type] of Object.entries(rules.mime)) assert.strictEqual(MIME['.' + ext] || 'application/octet-stream', type, `${ext}: ${FIX}`);
});

test('Host가 실제 주소가 아니거나 Origin이 앱 origin이 아니면 403, 정상 GET/HEAD는 200', async () => {
  const http = require('node:http');
  const { listen } = require('../server');
  const os = require('node:os');
  // Host/Origin 검사는 개인 글꼴·생성 앱 자원 설치 여부와 독립적이다.
  const static_ = fs.mkdtempSync(path.join(os.tmpdir(), 'hwp-host-boundary-'));
  fs.mkdirSync(path.join(static_, 'hancom-fonts'));
  fs.writeFileSync(path.join(static_, 'index.html'), 'synthetic host');
  fs.writeFileSync(path.join(static_, 'hancom-fonts', 'manifest.json'), '{"faces":[]}');
  const { server, origin } = await listen(static_, 47990);
  const port = Number(new URL(origin).port);
  const get = (headers, method = 'GET', p = '/index.html') => new Promise((resolve, reject) => {
    http.request({ host: '127.0.0.1', port, path: p, method, headers }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); })
      .on('error', reject).end();
  });
  try {
    const host = `127.0.0.1:${port}`;
    assert.strictEqual(await get({ Host: host }), 200);
    assert.strictEqual(await get({ Host: host }, 'HEAD'), 200);
    assert.strictEqual(await get({ Host: host, Origin: origin }), 200);
    assert.strictEqual(await get({ Host: host }, 'GET', '/hancom-fonts/manifest.json'), 200);
    assert.strictEqual(await get({ Host: 'foreign.invalid' }), 403);
    assert.strictEqual(await get({ Host: `localhost:${port}` }), 403);
    assert.strictEqual(await get({ Host: host, Origin: 'https://foreign.invalid' }), 403);
    assert.strictEqual(await get({ Host: host, Origin: 'null' }), 403);
    assert.strictEqual(await get({ Host: host }, 'POST'), 405);
  } finally {
    server.close();
  }
});

test('stat 뒤 파일을 읽지 못해도(권한 없음) 서버는 죽지 않고 다음 요청을 처리한다', async () => {
  const os = require('node:os');
  const http = require('node:http');
  const { listen } = require('../server');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hwp-server-'));
  fs.writeFileSync(path.join(dir, 'index.html'), 'ok');
  fs.writeFileSync(path.join(dir, 'locked.js'), 'x');
  fs.chmodSync(path.join(dir, 'locked.js'), 0o000);
  const { server, origin } = await listen(dir, 47991);
  const port = Number(new URL(origin).port);
  const get = (p) => new Promise((resolve) => {
    http.get({ host: '127.0.0.1', port, path: p, headers: { Host: `127.0.0.1:${port}` } }, (res) => {
      let body = '';
      res.on('data', (c) => (body += c)).on('end', () => resolve(`${res.statusCode} ${body}`)).on('error', () => resolve('aborted'));
    }).on('error', () => resolve('aborted'));
  });
  try {
    assert.match(await get('/locked.js'), /^(500|aborted)/);
    assert.strictEqual(await get('/index.html'), '200 ok');
  } finally {
    server.close();
    fs.chmodSync(path.join(dir, 'locked.js'), 0o600);
  }
});

test('Electron 권한 확인의 끝 / 붙은 origin도 앱 주소로 본다', () => {
  const origin = 'http://127.0.0.1:47823';
  assert.strictEqual(isOriginUrl('http://127.0.0.1:47823/', origin), true);
  assert.strictEqual(isOriginUrl('http://127.0.0.1:47823/studio/?a=1', origin), true);
  assert.strictEqual(isOriginUrl(origin, origin), true);
  assert.strictEqual(isOriginUrl('http://127.0.0.1:478230/', origin), false);
  assert.strictEqual(isOriginUrl('http://127.0.0.1:47823.evil/', origin), false);
  assert.strictEqual(isOriginUrl('http://127.0.0.1:47823/', null), false);
});

test('앱 창은 웹 내용을 Node·기기 파일과 떼어 놓는다', () => {
  const loosened = (text) => text.match(/['"]?(?:contextIsolation|sandbox|webSecurity)['"]?\s*:\s*false|['"]?(?:nodeIntegration|allowRunningInsecureContent)['"]?\s*:\s*true|no-sandbox/g) ?? [];
  assert.strictEqual(loosened(`{ contextIsolation:false, "sandbox": false, nodeIntegration : true, nodeIntegrationInSubFrames: true } '--no-sandbox'`).length, 4);
  const dir = path.join(__dirname, '..');
  const found = fs.readdirSync(dir).filter((name) => /\.c?js$/.test(name)).flatMap((name) => loosened(fs.readFileSync(path.join(dir, name), 'utf8')).map((text) => `${name}: ${text}`));
  assert.deepStrictEqual(found, [], '문서와 웹 내용은 믿지 않는다: 필요한 기능은 preload.cjs의 IPC로 연다');
});
