// 실물 문서 왕복 점검(Electron, 실제 앱 페이지): 폴더의 HWP·HWPX를 고르게 골라 열고, 문서 끝에 글자를 친 뒤
// HWP·HWPX로 저장(내용 손실 보고 포함)하고 저장본을 다시 열어 쪽 수와 친 글자를 본다.
// 실행: npx electron scripts/samples-check.cjs <문서 폴더> [개수=40]
// 판정: 열기 실패는 따로 센다(암호·옛 형식 등). 열린 문서는 저장·다시 열기 오류나 친 글자 사라짐이 있으면 실패,
// 다시 연 쪽 수 차이·내용 손실 보고는 경고로 남긴다.
'use strict';
const { checkWindow } = require('./check-env.cjs')('apps/macos/static');
const { app } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { listen } = require('../server.js');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const [dir, count = '40'] = process.argv.slice(2).filter((a) => !a.startsWith('-') && !a.endsWith('.cjs') && a !== '.');
if (!dir) { console.error('사용법: npx electron scripts/samples-check.cjs <문서 폴더> [개수]'); process.exit(2); }
const all = fs.readdirSync(dir, { recursive: true }).map(String).filter((f) => /\.hwpx?$/i.test(f)).sort();
const step = Math.max(1, all.length / Number(count));
const picked = [...new Set(Array.from({ length: Math.min(Number(count), all.length) }, (_, i) => all[Math.floor(i * step)]))];
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'samples-check-'));
const hwpxText = (bytes) => {
  const f = path.join(tmp, 'x.hwpx'); fs.writeFileSync(f, bytes);
  try { return execFileSync('unzip', ['-p', f, 'Contents/section*.xml'], { maxBuffer: 1 << 28 }).toString(); } catch { return ''; }
};

app.whenReady().then(async () => {
  const { server, origin } = await listen(path.join(__dirname, '..', 'static'), 47960);
  const win = checkWindow({ show: false, width: 1400, height: 1000,
    webPreferences: { preload: path.join(__dirname, '..', 'preload.cjs') } });
  win.webContents.on('will-prevent-unload', (e) => e.preventDefault());
  const dbg = win.webContents.debugger;
  dbg.attach('1.3');
  let consoleErrors = [];
  win.webContents.on('console-message', (e) => { if (e.level === 'error') consoleErrors.push(String(e.message).slice(0, 300)); });
  let fontFetches = 0;
  win.webContents.session.webRequest.onCompleted({ urls: ['*://*/hancom-fonts/*'] }, () => { fontFetches += 1; });
  const studioFrame = () => win.webContents.mainFrame.frames.find((f) => f.url.includes('/studio/'));
  // 실패한 문서가 WASM 인스턴스를 망가뜨려도 다음 문서는 새 페이지에서 본다.
  const boot = async () => {
    await win.loadURL(`${origin}/index.html`);
    await win.webContents.executeJavaScript(`(async () => { for (let i = 0; i < 120 && !window.__hwpStudio; i++) await new Promise((r) => setTimeout(r, 500)); })()`);
    // 이후 만들어지는 WASM 메모리(CanvasKit은 첫 문서 때 만든다)를 모아 크기를 잰다.
    await studioFrame().executeJavaScript(`(() => { const mems = window.__wasmMems = [];
      const keep = (r, imports) => { const inst = r.instance ?? r;
        for (const v of [...Object.values(inst.exports ?? {}), ...Object.values(imports ?? {}).flatMap((m) => Object.values(m ?? {}))])
          if (v instanceof WebAssembly.Memory && !mems.includes(v)) mems.push(v);
        return r; };
      for (const k of ['instantiate', 'instantiateStreaming']) { const f = WebAssembly[k].bind(WebAssembly);
        WebAssembly[k] = (src, imports) => f(src, imports).then((r) => keep(r, imports)); } })()`);
  };
  await boot();
  const js = (code, ms = 60000) => Promise.race([win.webContents.executeJavaScript(code),
    wait(ms).then(() => { throw new Error(`시간 초과 ${ms / 1000}초`); })]);
  const b64 = (bytes) => Buffer.from(bytes).toString('base64');
  // 이름에 'password-<숫자>'가 있는 표본은 사람이 하듯 문서 암호 대화상자에 그 암호를 넣는다(저장본을 다시 열 때도).
  let password = null;
  const open = async (bytes, name) => {
    const opening = js(`(async () => { const b = Uint8Array.from(atob(${JSON.stringify(b64(bytes))}), (x) => x.charCodeAt(0));
    const r = await window.__hwpStudio.loadFile(b, ${JSON.stringify(name)}, { skipUnsavedGuard: true }); return r?.pageCount ?? await window.__hwpStudio.pageCount(); })()`);
    let settled = false; opening.finally(() => { settled = true; }).catch(() => {});
    for (let i = 0; password && !settled && i < 60; i++) {
      await wait(500);
      const typed = await studioFrame().executeJavaScript(`(() => { const i = [...document.querySelectorAll('input[type=password]')].filter((e) => e.offsetParent).pop();
        if (!i) return false; i.value = ${JSON.stringify(password)}; i.dispatchEvent(new Event('input', { bubbles: true }));
        [...document.querySelectorAll('button')].filter((b) => b.textContent.trim() === '확인').pop()?.click(); return true; })()`).catch(() => false);
      if (typed) break;
    }
    return opening;
  };
  const save = async (format) => {
    const r = await js(`(async () => { const r = await window.__hwpStudio.exportWithReport('${format}').catch((e) => { throw new Error(String(e?.stack ?? e).slice(0, 600)); }); let s = '';
      for (let i = 0; i < r.bytes.length; i += 32768) s += String.fromCharCode(...r.bytes.subarray(i, i + 32768));
      return { b: btoa(s), losses: r.contentLoss.losses.map((l) => l.kind ?? l.code ?? JSON.stringify(l)).slice(0, 5), count: r.contentLoss.count }; })()`, 120000);
    return { bytes: Buffer.from(r.b, 'base64'), losses: r.losses, lossCount: r.count };
  };
  const key = async (k, modifiers = 0) => {
    const base = { key: k, code: k, windowsVirtualKeyCode: { PageDown: 34, End: 35 }[k], modifiers };
    await dbg.sendCommand('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base });
    await dbg.sendCommand('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
  };
  const results = [];
  // 다시 띄우기마저 실패하면 남은 문서는 건너뛰고 지금까지의 결과를 요약한다.
  const reboot = async (r) => {
    try { await boot(); return true; } catch (e) { r.bootError = String(e.message || e).slice(0, 200); return false; }
  };
  for (const rel of picked) {
    const name = path.basename(rel), r = { name };
    password = /password-(\d+)/i.exec(name)?.[1] ?? null;
    results.push(r);
    consoleErrors = [];
    try { r.pages = await open(fs.readFileSync(path.join(dir, rel)), name); } catch (e) {
      r.openError = String(e.message || e).slice(0, 120); r.console = consoleErrors.slice(0, 5);
      if (await reboot(r)) continue; else break;
    }
    try {
      const studio = studioFrame();
      await studio.executeJavaScript(`document.querySelector('textarea').focus(), true`);
      await key('PageDown', 4); await wait(300); // ⌘PageDown: 문서 끝
      await dbg.sendCommand('Input.insertText', { text: 'Zq' }); await wait(800);
      r.pagesTyped = await js('window.__hwpStudio.pageCount()');
      for (const format of ['hwp', 'hwpx']) {
        const s = await save(format);
        if (s.lossCount) r[`${format}Loss`] = `${s.lossCount}:${s.losses.join(',')}`;
        r[`${format}Pages`] = await open(s.bytes, `back.${format}`);
        const again = await save('hwpx');
        r[`${format}Typed`] = hwpxText(again.bytes).includes('Zq');
        await open(fs.readFileSync(path.join(dir, rel)), name); // 다음 형식은 원본에서 다시
        await studio.executeJavaScript(`document.querySelector('textarea').focus(), true`);
        await key('PageDown', 4); await wait(300);
        await dbg.sendCommand('Input.insertText', { text: 'Zq' }); await wait(800);
      }
      r.ok = r.hwpTyped && r.hwpxTyped;
      // WASM 메모리(MB, 만든 순서): 문서를 거듭 열 때 새는지 본다.
      r.fontFetches = fontFetches; fontFetches = 0;
      r.wasmMB = await studio.executeJavaScript(`window.__wasmMems.map((m) => m.buffer.byteLength >>> 20).join('/')`);
    } catch (e) { r.error = String(e.message || e).slice(0, 600); r.ok = false; r.console = consoleErrors.slice(0, 5); if (!(await reboot(r))) break; }
  }
  const opened = results.filter((r) => !r.openError);
  const summary = {
    picked: picked.length, of: all.length, checked: results.length, bootFailed: results.find((r) => r.bootError)?.name ?? null, openFailed: results.length - opened.length,
    failed: opened.filter((r) => !r.ok).map((r) => r.name),
    pageDrift: opened.filter((r) => r.ok && (r.hwpPages !== r.pagesTyped || r.hwpxPages !== r.pagesTyped)).map((r) => `${r.name} ${r.pagesTyped}→${r.hwpPages}/${r.hwpxPages}`),
    contentLoss: opened.filter((r) => r.hwpLoss || r.hwpxLoss).map((r) => `${r.name} hwp ${r.hwpLoss ?? 0} hwpx ${r.hwpxLoss ?? 0}`),
  };
  console.log(JSON.stringify({ summary, results }, null, 1));
  fs.rmSync(tmp, { recursive: true, force: true });
  server.close();
  app.exit(summary.failed.length || summary.bootFailed ? 1 : 0);
});
