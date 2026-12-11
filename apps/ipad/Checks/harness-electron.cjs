// 어댑터 통합 점검(Chromium/Electron). host-adapter.js + 공유 static/host.js + Studio가 iPad와 같은 순서로 맞물리는지 본다.
// 실행: npx --prefix ../macos electron Checks/harness-electron.cjs  (apps/ipad 폴더에서)
// 한계: WebKit이 아니라 Chromium이다. WKWebView 동작은 시뮬레이터·기기에서 따로 확인한다.
'use strict';
require('../../macos/scripts/fresh-build.cjs')('apps/macos/static');
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const assert = require('node:assert/strict');
const { resolveRequest } = require('../../macos/server.js');

// 실행마다 새 Chromium 사용자 폴더(약 150 MB)를 OS 임시 폴더에 만들고 끝날 때 지운다.
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'ipad-harness.'));
app.setPath('userData', userData);
const exit = (code) => { fs.rmSync(userData, { recursive: true, force: true }); app.exit(code); };

const STATIC = path.resolve(__dirname, '../../macos/static');
const EXTRA = {
  '/harness.html': path.join(__dirname, 'harness.html'),
  '/host-adapter.js': path.join(__dirname, '../HwpEditor/host-adapter.js'),
};
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.wasm': 'application/wasm', '.json': 'application/json', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.TTF': 'font/ttf', '.css': 'text/css' };

const server = http.createServer((req, res) => {
  const file = EXTRA[req.url.split('?')[0]] || resolveRequest(STATIC, req.url);
  if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) return res.writeHead(404).end();
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});

app.whenReady().then(() => server.listen(0, '127.0.0.1', async () => {
  const origin = `http://127.0.0.1:${server.address().port}`;
  const win = new BrowserWindow({ show: false, width: 1376, height: 1032 });
  const fail = (e) => { console.log(JSON.stringify({ ok: false, error: String(e) })); exit(1); };
  try {
    await win.loadURL(`${origin}/harness.html`);
    const result = await win.webContents.executeJavaScript(`(async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      // 네이티브가 하는 것처럼 base64로 문서를 넘긴다. Studio 준비 전에 두 개를 연달아 보낸다.
      const buf = new Uint8Array(await (await fetch('studio/samples/biz_plan.hwp')).arrayBuffer());
      let s = ''; for (const b of buf) s += String.fromCharCode(b);
      const biz = btoa(s);
      const earlyAcks = await Promise.all([window.hwpHost.__deliver('first.hwp', biz), window.hwpHost.__deliver('biz_plan.hwp', biz)]);
      const studio = window.__hwpStudio;
      if (!studio) return { ok: false, error: 'Studio 준비 안 됨', posted: window.__posted };
      const names = () => window.__posted.filter((m) => m.type === 'title').map((m) => m.name);
      const pages = await studio.pageCount();
      // 손상 파일: 실패를 돌려주고 이전 문서·이름을 그대로 둔다.
      const broken = await window.hwpHost.__deliver('broken.hwp', btoa('not a hwp document'));
      const pagesAfterBroken = await studio.pageCount();
      // 미저장 변경 뒤 다른 문서: Studio 확인 창에서 취소하면 취소로 돌려준다.
      const sdoc = studio.element.contentDocument;
      sdoc.querySelector('textarea').focus();
      sdoc.execCommand('insertText', false, '가');
      await wait(500);
      const dirty = (await studio.commands.context()).isDirty;
      const cancelAck = window.hwpHost.__deliver('other.hwp', biz);
      let button = null;
      for (let i = 0; i < 40 && !button; i++) {
        await wait(250);
        button = [...sdoc.querySelectorAll('.dialog-footer button')].find((b) => b.textContent.trim() === '취소') || null;
      }
      if (button) button.click();
      const cancelled = await cancelAck;
      const context = await studio.commands.context();
      const b64 = await window.hwpHost.__exportRaw('hwpx');
      return { ok: true, earlyAcks, loaded: window.__hwpLoaded, pages, broken, pagesAfterBroken, dirty, dialog: Boolean(button), cancelled,
        names: names(), sourceFormat: context.sourceFormat, isDirty: context.isDirty, hwpxBase64Length: b64.length };
    })()`);
    // Swift 진단 표지가 자판/스크롤에 따른 배치 이동 뒤에도 실제 캐럿과 겹치는지 본다.
    const swift = fs.readFileSync(path.join(__dirname, '../HwpEditor/EditorViewController+Diagnostics.swift'), 'utf8');
    const caretScript = swift.match(/      const doc = s\.element\.contentDocument;[\s\S]*?(?=\n    }\n    let t =)/)?.[0];
    assert.ok(caretScript, 'Swift 캐럿 진단 스크립트');
    const caret = await win.webContents.executeJavaScript(`(async () => {
      const holder = document.createElement('div');
      holder.style.cssText = 'position:absolute;left:50px;top:100px;';
      holder.innerHTML = '<div class="caret" style="position:absolute;left:20px;top:30px;width:2px;height:15px;display:block"></div>';
      document.body.appendChild(holder);
      const original = holder.firstChild;
      const s = { element: { contentDocument: document } };
      const refresh = () => { ${caretScript} };
      const aligned = () => {
        const a = original.getBoundingClientRect();
        const b = document.querySelector('.docwork-test-caret').getBoundingClientRect();
        return a.x === b.x && a.y === b.y && a.height === b.height;
      };
      refresh();
      const first = document.querySelector('.docwork-test-caret');
      const before = aligned();
      holder.style.transform = 'translateY(122px)';
      await new Promise(requestAnimationFrame);
      const moved = aligned();
      const exposed = document.querySelector('.docwork-test-caret').parentElement === document.body;
      refresh();
      const fresh = first !== document.querySelector('.docwork-test-caret') && document.querySelectorAll('.docwork-test-caret').length === 1;
      original.style.display = 'none';
      refresh();
      const hidden = !document.querySelector('.docwork-test-caret');
      holder.remove();
      return { before, moved, exposed, fresh, hidden };
    })()`);
    console.log(JSON.stringify({ caret }));
    assert.deepEqual(caret, { before: true, moved: true, exposed: true, fresh: true, hidden: true });
    console.log(JSON.stringify(result));
    const pass = result.ok && result.pages > 0 && result.hwpxBase64Length > 0
      && result.earlyAcks.every((a) => a.ok) && result.loaded === 'biz_plan.hwp'
      && result.broken.ok === false && !result.broken.cancelled && result.pagesAfterBroken === result.pages
      && result.dirty && result.dialog && result.cancelled.ok === false && result.cancelled.cancelled === true
      && result.isDirty && result.names.at(-1) === 'biz_plan.hwp';
    exit(pass ? 0 : 1);
  } catch (e) { fail(e); }
}));
