// 상용구 점검(Electron, CDP 입력): 상용구 파일을 넣고 준말+Alt+I 바꾸기(글자·본문), 되돌리기, 블록 등록, 목록을 본다.
// 실행: npx electron scripts/autotext-check.cjs <상용구.json>   (import-hwp-autotext.mjs로 만든 파일)
// 한계: Alt+I는 CDP 키 이벤트다. macOS 실제 입력기의 Option+I는 ime-check.cjs로 본다.
'use strict';
const { checkWindow } = require('./check-env.cjs')('apps/macos/static');
const { app } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { listen } = require('../server.js');
const { hwpxTexts } = require('./hwpx-text.cjs');

const [FILE] = process.argv.slice(2);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  const { server, origin } = await listen(path.join(__dirname, '..', 'static'), 47957);
  const win = checkWindow({ show: false, width: 1400, height: 1000, webPreferences: { preload: path.join(__dirname, '..', 'preload.cjs') } });
  win.webContents.on('will-prevent-unload', (e) => e.preventDefault());
  const dbg = win.webContents.debugger;
  dbg.attach('1.3');
  await win.loadURL(`${origin}/index.html`);
  await win.webContents.executeJavaScript(`(async () => { const w = (ms) => new Promise((r) => setTimeout(r, ms));
    for (let i = 0; i < 120 && !window.__hwpStudio; i++) await w(500); await window.__hwpStudio.newDocument(); })()`);
  await wait(2000);
  const studio = win.webContents.mainFrame.frames.find((f) => f.url.includes('/studio/'));
  await studio.executeJavaScript(`localStorage.setItem('rhwp-autotext-v1', ${JSON.stringify(fs.readFileSync(FILE, 'utf8'))}); document.querySelector('textarea').focus(); true`);
  const key = async (k, code, vk, modifiers = 0) => {
    for (const type of ['rawKeyDown', 'keyUp']) await dbg.sendCommand('Input.dispatchKeyEvent', { type, key: k, code, windowsVirtualKeyCode: vk, modifiers });
    await wait(400);
  };
  const text = (t) => dbg.sendCommand('Input.insertText', { text: t });
  const paragraphs = async () => {
    const b64 = await win.webContents.executeJavaScript(`(async () => { const b = await window.__hwpStudio.exportHwpx();
      let s = ''; for (const x of b) s += String.fromCharCode(x); return btoa(s); })()`);
    const file = path.join(os.tmpdir(), `autotext-${process.pid}.hwpx`);
    fs.writeFileSync(file, Buffer.from(b64, 'base64'));
    const xml = execFileSync('unzip', ['-p', file, 'Contents/section0.xml']).toString();
    return { tables: (xml.match(/<hp:tbl\b/g) || []).length, text: (await hwpxTexts(win.webContents, xml, { unit: 'hp:t' })).join('|') };
  };
  const ALT = 1, CTRL = 2, META = 4, SHIFT = 8;
  const results = {};
  try {
    await text('앞 30');
    await key('i', 'KeyI', 73, ALT);
    results.glyph = await paragraphs(); // 글자 상용구: 30 → ㉚
    await text(' 동');
    await key('i', 'KeyI', 73, ALT);
    results.body = await paragraphs(); // 본문 상용구(표): 동
    await key('z', 'KeyZ', 90, process.platform === 'darwin' ? META : CTRL);
    results.undo = await paragraphs(); // 되돌리면 준말로
    // 블록 등록: 줄 처음까지 선택 → Alt+I → 준말 입력 → 확인
    await key('Home', 'Home', 36, SHIFT);
    await key('i', 'KeyI', 73, ALT);
    results.registerDialog = await studio.executeJavaScript(`(() => { const d = document.querySelector('.dialog-wrap');
      if (!d) return null; d.querySelector('input:not([type])').value = '앞줄';
      const title = d.querySelector('.dialog-title').textContent; d.querySelector('.dialog-btn-primary').click(); return title; })()`);
    await wait(300);
    results.registered = await studio.executeJavaScript(`JSON.parse(localStorage.getItem('rhwp-autotext-v1')).entries.filter((e) => e.abbr === '앞줄').map((e) => e.kind + ':' + e.text)`);
    await key('End', 'End', 35);
    await text(' 빈헤드');
    await key('i', 'KeyI', 73, ALT);
    results.table = await paragraphs(); // 표가 든 본문 상용구
    results.focusAfterRegister = await studio.executeJavaScript('document.activeElement?.tagName');
    await key('F3', 'F3', 114, process.platform === 'darwin' ? META : CTRL);
    results.list = await studio.executeJavaScript(`(() => { const d = document.querySelector('.dialog-wrap'); const n = d?.querySelectorAll('option').length;
      d?.querySelector('.dialog-close').click(); return n; })()`);
  } catch (e) {
    results.error = String(e);
  }
  const ok = results.glyph?.text.includes('앞 ㉚') && results.body?.text.includes('○') && !results.undo?.text.includes('○')
    && results.undo?.text.includes('동') && results.registered?.length === 1 && results.table?.tables === 1
    && !results.table?.text.includes('빈헤드') && results.list > 100;
  console.log(JSON.stringify({ ok, ...results }));
  server.close();
  app.exit(ok ? 0 : 1);
});
