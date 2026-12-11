// 오류 안내 패널 점검(Electron, 실제 앱 페이지): 리뷰 R08. 오류가 나면 패널이 화면 안에 보이고 읽을 수 있으며,
// 레이아웃(편집 영역 크기)·입력 포커스를 바꾸지 않고, 닫기 단추·시간 경과로 사라진 뒤에도 입력이 된다. iPad 폭(세로·가로)도 본다.
// 실행: npx electron scripts/error-panel-check.cjs   (hwp-mac 폴더에서)
'use strict';
require('./fresh-build.cjs')('apps/macos/static');
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { listen } = require('../server.js');
const { runCommandInWindow } = require('../host-save.js');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'error-panel-check-')));

app.whenReady().then(async () => {
  const { server, origin } = await listen(process.env.HWP_STATIC || path.join(__dirname, '..', 'static'), 47975);
  const win = new BrowserWindow({ show: false, useContentSize: true, width: 1280, height: 868,
    webPreferences: { preload: path.join(__dirname, '..', 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegrationInSubFrames: true } });
  win.webContents.on('will-prevent-unload', (e) => e.preventDefault());
  const host = (js) => win.webContents.executeJavaScript(js);
  const out = { sizes: [] };
  const measure = () => host(`(() => {
    const box = document.getElementById('error'), r = box.getBoundingClientRect(), cs = getComputedStyle(box);
    const lum = (c) => { const [R, G, B] = c.match(/\\d+/g).slice(0, 3).map((v) => { v = v / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * R + 0.7152 * G + 0.0722 * B; };
    const fg = lum(cs.color), bg = lum(cs.backgroundColor), contrast = (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(r.height / 2, 12));
    const studio = document.getElementById('studio').getBoundingClientRect();
    return { shown: cs.display !== 'none', top: r.top, bottom: r.bottom, left: r.left, right: r.right, vw: innerWidth, vh: innerHeight,
      inside: r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth,
      text: document.getElementById('error-text').textContent, title: document.getElementById('error-title').textContent, fontSize: parseFloat(cs.fontSize), contrast: Math.round(contrast * 10) / 10,
      onTop: !!hit && box.contains(hit), noHScroll: box.scrollWidth <= box.clientWidth + 1, studioHeight: studio.height, studioTop: studio.top };
  })()`);
  const studioText = () => host(`window.__hwpStudio.exportHwpx().then((b) => { let s = ''; for (const x of b) s += String.fromCharCode(x); return s.length; })`);
  try {
    await win.loadURL(`${origin}/index.html`);
    await host(`(async () => { for (let i = 0; i < 120 && !window.__hwpStudio; i++) await new Promise((r) => setTimeout(r, 500)); await window.__hwpStudio.newDocument(); })()`);
    await wait(1000);
    await host(`window.__hwpStudio.element.contentDocument.querySelector('textarea').focus(), true`);
    out.before = await host(`({ studio: document.getElementById('studio').getBoundingClientRect().height, errorShown: getComputedStyle(document.getElementById('error')).display !== 'none' })`);

    const sizes = [[1280, 868], [820, 1180], [1180, 820], [375, 667]];
    for (const [w, h] of sizes) {
      win.setContentSize(w, h);
      await wait(400);
      await runCommandInWindow(win, 'no:such-command'); // 알 수 없는 명령 → showError
      await wait(600);
      const m = await measure();
      out.sizes.push({ w, h, ...m });
    }
    out.layoutUnchanged = out.sizes.every((s) => Math.abs(s.studioHeight - s.vh) < 1 && s.studioTop === 0);

    // 닫기 단추로 닫은 뒤 입력 포커스와 편집이 정상
    await host(`document.getElementById('error-close').click()`);
    out.closedByButton = await host(`getComputedStyle(document.getElementById('error')).display === 'none'`);
    out.focusKept = await host(`window.__hwpStudio.element.contentDocument.activeElement.tagName === 'TEXTAREA'`);
    const before = await studioText();
    await host(`window.__hwpStudio.element.contentDocument.execCommand('insertText', false, '오류뒤입력'), true`);
    await wait(500);
    out.typedAfterClose = (await studioText()) !== before;

    // 두 번 연달아 나면 앞 타이머가 새 안내를 일찍 지우지 않고, 시간이 지나면 저절로 사라진다
    win.setContentSize(1280, 868);
    await runCommandInWindow(win, 'no:such-command');
    await wait(5000);
    await runCommandInWindow(win, 'no:another-command');
    await wait(5000); // 첫 안내 기준 10초: 첫 타이머(8초)였다면 이미 지워졌을 때
    out.secondStillShown = await host(`getComputedStyle(document.getElementById('error')).display !== 'none'`);
    await wait(4500);
    out.autoHidden = await host(`getComputedStyle(document.getElementById('error')).display === 'none'`);
    out.focusAfterAutoHide = await host(`window.__hwpStudio.element.contentDocument.activeElement.tagName === 'TEXTAREA'`);

    out.ok = out.sizes.every((s) => s.shown && s.inside && s.onTop && s.noHScroll && s.fontSize >= 13 && s.contrast >= 4.5 && s.title === '작업을 마치지 못했습니다' && s.text.length > 4)
      && out.layoutUnchanged && out.closedByButton && out.focusKept && out.typedAfterClose
      && out.secondStillShown && out.autoHidden && out.focusAfterAutoHide;
  } catch (e) { out.error = String(e && e.stack || e); }
  console.log(JSON.stringify(out));
  server.close();
  app.exit(out.ok ? 0 : 1);
});
