#!/usr/bin/env node
// verify-hwp-editor 구동기: 실제 앱 페이지(apps/macos/static + preload.cjs)를 Electron 창에 띄우고 단계를 실행해 증거를 남긴다.
// 실행(apps/macos에서): npx electron ../../.claude/skills/verify-hwp-editor/drive.cjs <증거 폴더> <문서 경로|new> <단계>...
// 증거: <증거 폴더>/log.json(단계·쪽 수·콘솔 오류), shots/*.png, result.hwpx(내보낸 문서), result.txt.
// result.txt는 section*.xml의 문단마다 한 줄이고, 탭은 \t로 적는다.
'use strict';
const { app, ipcMain } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '../../..');
const MAC = path.join(ROOT, 'apps/macos');
const { checkWindow, staticDir } = require(path.join(MAC, 'scripts/check-env.cjs'))('apps/macos/static');
const { listen } = require(path.join(MAC, 'server.js'));
const { hwpxTexts } = require(path.join(MAC, 'scripts/hwpx-text.cjs'));
const manifest = JSON.parse(fs.readFileSync(path.join(staticDir, 'manifest.json'), 'utf8'));
const ENGINE = manifest.engineId.slice(0, 12) + (manifest.files.some((f) => f.path.endsWith('/DOCWORK-FAST-WASM.txt')) ? ' 빠른 빌드' : ' 릴리스');
const STEP_USAGE = `단계(순서대로 실행):
  text:<글>                       조합 없이 글 입력(CDP Input.insertText)
  ime:<조합1>,<조합2>,<확정>        한글 조합 단계를 거쳐 확정(예: ime:ㅎ,하,한)
  key:[Meta+|Shift+|Alt+|Control+]<키>  Enter·Backspace·Tab·Escape·Delete·화살표·Home·End·글자 하나
  cmd:<Studio 명령 id>            메뉴와 같은 명령(window.__hwpStudio.commands.execute). 대화상자가 있으면 연다
  click:<CSS 선택자>               Studio 화면의 요소를 누름(대화상자 단추·라디오 등, 예: click:.dialog-btn-primary)
  wait:<ms>                       기다림
  shot:<이름>                     화면이 멈춘 뒤 shots/NN-<이름>.png`;
const [OUT, DOC, ...STEPS] = process.argv.slice(2);
if (!OUT || !DOC) { console.error('사용법: drive.cjs <증거 폴더> <문서|new> <단계>...\n' + STEP_USAGE); process.exit(2); }
const KEYS = { Enter: 13, Backspace: 8, Tab: 9, Escape: 27, Delete: 46, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Home: 36, End: 35 };
const MODS = { Alt: 1, Control: 2, Meta: 4, Shift: 8 };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function shot(win, name) {
  // 화면이 두 번 연속 같아질 때까지 기다린 뒤 찍는다(글꼴·쪽 그리기가 늦게 끝나는 경우).
  let last = null;
  for (let i = 0; i < 20; i++) {
    await wait(i ? 400 : 600);
    const img = await win.webContents.capturePage();
    if (last && img.toBitmap().equals(last.toBitmap())) break;
    last = img;
  }
  fs.writeFileSync(path.join(OUT, 'shots', name + '.png'), (await win.webContents.capturePage()).toPNG());
}

ipcMain.handle('start-screen', () => false); // main.js 없이 띄우므로 시작 화면 요청에 여기서 답한다

app.whenReady().then(async () => {
  fs.mkdirSync(path.join(OUT, 'shots'), { recursive: true });
  const log = { doc: DOC, engine: ENGINE, steps: [], console: [], startedAt: new Date().toISOString() };
  const { server, origin } = await listen(staticDir, 47990);
  log.origin = origin;
  const win = checkWindow({ show: false, width: 1400, height: 1000, webPreferences: { preload: path.join(MAC, 'preload.cjs') } });
  win.webContents.on('will-prevent-unload', (e) => e.preventDefault()); // 시험 문서는 저장 확인 창 없이 닫는다
  win.webContents.on('console-message', (e) => { if (e.level === 'warning' || e.level === 'error') log.console.push(`${e.level}: ${e.message.slice(0, 300)}`); });
  let code = 0;
  try {
    await win.loadURL(`${origin}/index.html`);
    const open = DOC === 'new' ? 'await window.__hwpStudio.newDocument();'
      : `const b = Uint8Array.from(atob(${JSON.stringify(fs.readFileSync(DOC).toString('base64'))}), (x) => x.charCodeAt(0));
         await window.__hwpStudio.loadFile(b, ${JSON.stringify(path.basename(DOC))});`;
    await win.webContents.executeJavaScript(`(async () => { const w = (ms) => new Promise((r) => setTimeout(r, ms));
      for (let i = 0; i < 120 && !window.__hwpStudio; i++) await w(500);
      if (!window.__hwpStudio) throw new Error('Studio 준비 안 됨(60초)'); ${open} })()`);
    await wait(DOC === 'new' ? 1500 : 3000);
    // 앱 쪽 안내 대화상자(로컬 글꼴 감지 등)가 입력을 가로채지 않게 닫는다. 사용자가 닫기를 누르는 것과 같다.
    const studio = win.webContents.mainFrame.frames.find((f) => f.url.includes('/studio/'));
    log.closedDialogs = await studio.executeJavaScript(`[...document.querySelectorAll('.modal-overlay')].map((m) => {
      const t = m.querySelector('.dialog-title')?.textContent || ''; m.querySelector('.dialog-close')?.click(); return t; })`);
    await studio.executeJavaScript(`document.querySelector('textarea')?.focus(), true`);
    const dbg = win.webContents.debugger; dbg.attach('1.3');
    await shot(win, '00-open');
    for (const [i, step] of STEPS.entries()) {
      const kind = step.slice(0, step.indexOf(':')), value = step.slice(step.indexOf(':') + 1);
      if (kind === 'text') await dbg.sendCommand('Input.insertText', { text: value });
      else if (kind === 'ime') {
        const parts = value.split(',');
        for (const text of parts) await dbg.sendCommand('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
        await dbg.sendCommand('Input.insertText', { text: parts.at(-1) });
      } else if (kind === 'key') {
        const parts = value.split('+'), key = parts.pop();
        const base = { key, code: key.length === 1 ? 'Key' + key.toUpperCase() : key, windowsVirtualKeyCode: KEYS[key] ?? key.toUpperCase().charCodeAt(0), modifiers: parts.reduce((m, k) => m | MODS[k], 0) };
        await dbg.sendCommand('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base });
        await dbg.sendCommand('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
      } else if (kind === 'cmd') {
        const res = await win.webContents.executeJavaScript(`window.__hwpStudio.commands.execute(${JSON.stringify(value)}, undefined, { allowDialog: true })`);
        if (res && res.ok === false) {
          const why = res.error || res.reason;
          throw new Error('명령 실패: ' + value + (why ? ' (' + why + ')' : ''));
        }
      } else if (kind === 'click') {
        const found = await studio.executeJavaScript(`(() => { const e = document.querySelector(${JSON.stringify(value)}); e?.click(); return !!e; })()`);
        if (!found) throw new Error('누를 요소 없음: ' + value);
        await studio.executeJavaScript(`document.querySelector('textarea')?.focus(), true`);
      }
      else if (kind === 'wait') await wait(Number(value));
      else if (kind === 'shot') await shot(win, String(i + 1).padStart(2, '0') + '-' + value);
      else throw new Error('모르는 단계: ' + step + '\n' + STEP_USAGE);
      log.steps.push(step);
      await wait(150);
    }
    await wait(800);
    log.pageCount = await win.webContents.executeJavaScript('window.__hwpStudio.pageCount()');
    const b64 = await win.webContents.executeJavaScript(`(async () => { const b = await window.__hwpStudio.exportHwpx();
      let s = ''; for (const x of b) s += String.fromCharCode(x); return btoa(s); })()`);
    const hwpx = path.join(OUT, 'result.hwpx');
    fs.writeFileSync(hwpx, Buffer.from(b64, 'base64'));
    const sections = execFileSync('unzip', ['-Z1', hwpx]).toString().split('\n').filter((n) => /^Contents\/section\d+\.xml$/.test(n)).sort();
    const text = [];
    for (const n of sections) text.push(...await hwpxTexts(win.webContents, execFileSync('unzip', ['-p', hwpx, n], { maxBuffer: 1 << 28 }).toString()));
    fs.writeFileSync(path.join(OUT, 'result.txt'), text.join('\n'));
    await shot(win, '99-final');
  } catch (e) {
    log.error = String(e && e.stack || e); code = 1;
  } finally {
    log.finishedAt = new Date().toISOString();
    fs.writeFileSync(path.join(OUT, 'log.json'), JSON.stringify(log, null, 2));
    win.destroy(); server.close(); // 이 실행이 띄운 창과 서버만 닫는다
    console.log(JSON.stringify({ out: OUT, engine: ENGINE, pageCount: log.pageCount, error: log.error, consoleErrors: log.console.length }));
    app.exit(code);
  }
});
