// 문서 작성 점검(Electron, 실제 앱 페이지): 새 문서에 10쪽 내외의 공공문서를 실사용 순서로 쓴다(내용·입력은 compose-doc.cjs).
// 메뉴 저장(저장 대화상자 대역)으로 새 파일에 쓰고, 이어 쓴 뒤 ⌘S(앱 메뉴 단축키와 같은 file:save)가 묻지 않고 같은 파일에 쓰는지,
// 저장한 바이트를 다시 열어 쪽 수·문단·표·각주를 본다.
// 실행: npx electron scripts/compose-check.cjs   (hwp-mac 폴더에서)
'use strict';
const { checkWindow, staticDir } = require('./check-env.cjs')('apps/macos/static');
const { app, ipcMain } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { listen } = require('../server.js');
const { runCommandInWindow } = require('../host-save.js');
const { hwpxTexts } = require('./hwpx-text.cjs');
const { composer, verify } = require('./compose-doc.cjs');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  const { server, origin } = await listen(staticDir, 47981);
  const win = checkWindow({ show: false, width: 1400, height: 1000,
    webPreferences: { preload: path.join(__dirname, '..', 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegrationInSubFrames: true } });
  win.webContents.on('will-prevent-unload', (e) => e.preventDefault());
  const dbg = win.webContents.debugger;
  dbg.attach('1.3');
  // 앱 저장 대화상자 대역(main.js의 pick-save-file·save-file): 고른 번호마다 마지막에 쓴 바이트를 둔다.
  const files = new Map();
  let picks = 0;
  ipcMain.handle('pick-save-file', (_e, name) => { picks += 1; return { id: picks, name }; });
  ipcMain.handle('save-file', (_e, id, bytes) => { files.set(id, Buffer.from(bytes)); return true; });
  const host = (js) => win.webContents.executeJavaScript(js);
  const studio = () => win.webContents.mainFrame.frames.find((f) => f.url.includes('/studio/'));
  const isDirty = () => host('window.__hwpStudio.commands.context().then((c) => c.isDirty)');
  const doc = composer(dbg, studio, () => host('window.__hwpStudio.commands.context().then((c) => c.inTable)'));
  const out = {};
  try {
    await win.loadURL(`${origin}/index.html`);
    await host(`(async () => { for (let i = 0; i < 120 && !window.__hwpStudio; i++) await new Promise((r) => setTimeout(r, 500)); await window.__hwpStudio.newDocument(); })()`);
    await wait(1500);
    out.failed = await doc.compose();
    out.pagesWritten = await doc.pages();

    // 첫 저장: 메뉴 저장 → 저장 위치·이름 창 확인 → 저장 대화상자(대역)로 새 파일
    runCommandInWindow(win, 'file:save').catch(() => {});
    await studio().executeJavaScript(`(async () => { for (let i = 0; i < 30; i++) {
      const b = document.querySelector('.dialog-btn-primary'); if (b) { b.click(); return true; } await new Promise((r) => setTimeout(r, 100)); } return false; })()`);
    await wait(3000);
    out.picksAfterFirstSave = picks;
    out.dirtyAfterFirstSave = await isDirty();
    const first = files.get(1);
    // 이어 쓰기 뒤 ⌘S(앱 메뉴 단축키)는 묻지 않고 같은 파일(번호 1)에 쓴다.
    await doc.focus();
    await doc.key('Control+End'); await doc.key('Enter'); await doc.type('※ 문의: 정보통신담당관 데이터정책팀(내선 1234)');
    await runCommandInWindow(win, 'file:save');
    await wait(3000);
    out.picksAfterCmdS = picks;
    const second = files.get(1);
    out.secondWriteChanged = Boolean(first && second && !first.equals(second));
    out.dirtyAfterCmdS = await isDirty();

    // 다시 열기: 저장한 바이트를 열어 HWPX로 내보내 문단을 본다.
    await host(`window.__hwpStudio.loadFile(Uint8Array.from(atob(${JSON.stringify((second ?? Buffer.alloc(0)).toString('base64'))}), (x) => x.charCodeAt(0)), 'compose.hwp', true)`);
    await wait(3000);
    out.pagesReopened = await doc.pages();
    const b64 = await host(`(async () => { const b = await window.__hwpStudio.exportHwpx(); let s = ''; for (const x of b) s += String.fromCharCode(x); return btoa(s); })()`);
    const file = path.join(os.tmpdir(), `compose-${process.pid}.hwpx`);
    fs.writeFileSync(file, Buffer.from(b64, 'base64'));
    let xml;
    try { xml = execFileSync('unzip', ['-p', file, 'Contents/section0.xml'], { maxBuffer: 1 << 28 }).toString(); } finally { fs.rmSync(file); }
    const paras = await hwpxTexts(win.webContents, xml);
    Object.assign(out, verify(xml, paras), { appended: paras.some((p) => p.includes('※ 문의')) });
    out.ok = out.ok && out.failed.length === 0 && out.pagesWritten >= 9 && out.picksAfterFirstSave === 1 && out.dirtyAfterFirstSave === false
      && out.picksAfterCmdS === 1 && out.secondWriteChanged && out.dirtyAfterCmdS === false && out.appended && out.pagesReopened >= out.pagesWritten;
  } catch (e) { out.error = String(e && e.stack || e); out.ok = false; }
  console.log(JSON.stringify(out));
  server.close();
  app.exit(out.ok ? 0 : 1);
});
