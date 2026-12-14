// 새 창·탐색·브리지 경계 점검(Electron, 실제 앱 페이지·main.js와 같은 창 정책). 실행: npx electron scripts/window-check.cjs
// 단, 숨겨 띄우는 점검 창은 타이머를 늦추지 않는다(check-env.cjs checkWindow). main.js 창은 기본값이라
// 최소화하거나 가려진 창에서 자동 저장이 도는지는 이 점검이 보지 않는다.
// 외부 주소는 실제 브라우저로 열지 않고 기록만 한다. CSP 위반 콘솔 메시지도 모은다.
'use strict';
const { checkWindow, staticDir } = require('./check-env.cjs')('apps/macos/static');
const { app, BrowserWindow } = require('electron');
const path = require('node:path');
const { listen } = require('../server.js');
const { guardNavigation, reloadOnCrash } = require('../window-guard.js');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  const { server, origin } = await listen(staticDir, 47960);
  const isAppUrl = (url) => url === origin || url.startsWith(origin + '/');
  const external = [];
  const win = checkWindow({ show: false, width: 1200, height: 900,
    webPreferences: { preload: path.join(__dirname, '..', 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, nodeIntegrationInSubFrames: true } });
  guardNavigation(win.webContents, { isAppUrl, openExternal: (url) => external.push(url) });
  const crashes = [];
  reloadOnCrash(win, (reason) => crashes.push(reason));
  const consoleErrors = [];
  const watch = (wc) => wc.on('console-message', (e) => { if (/Content Security Policy|Refused to/i.test(e.message)) consoleErrors.push(e.message.slice(0, 200)); });
  watch(win.webContents);
  app.on('browser-window-created', (_e, w) => watch(w.webContents));
  try {
    await win.loadURL(`${origin}/index.html`);
    const ready = await win.webContents.executeJavaScript(`(async () => { const w = (ms) => new Promise((r) => setTimeout(r, ms));
      for (let i = 0; i < 120 && !window.__hwpStudio; i++) await w(500);
      if (window.__hwpStudio) await window.__hwpStudio.newDocument(); // Studio가 스스로 여는 빈 문서는 준비 신호보다 늦게 편집 가능해진다
      return !!window.__hwpStudio && typeof window.hwpHost === 'object'; })()`);
    if (!ready) throw new Error('Studio 준비 안 됨');
    const studio = win.webContents.mainFrame.frames.find((f) => f.url.includes('/studio/'));
    const r = await studio.executeJavaScript(`(async () => {
      const w = (ms) => new Promise((r) => setTimeout(r, ms));
      const out = { studioBridge: typeof window.hwpHost };
      // 인쇄 미리보기: 같은 origin 창이 열리고 Studio가 내용을 쓸 수 있다. 브리지는 노출되지 않는다.
      const p = window.open('print.html', '_blank');
      for (let i = 0; i < 40 && !(p && p.document.readyState === 'complete' && p.location.pathname.endsWith('print.html')); i++) await w(100);
      out.print = { opened: !!p, writable: !!(p && p.document.body), bridge: p ? typeof p.hwpHost : null };
      if (p) p.close();
      // 하이퍼링크: 빈 창을 연 뒤 외부 주소로 이동하면 기본 브라우저로 넘기고 빈 창은 닫힌다.
      const link = window.open('about:blank', '_blank');
      out.linkOpened = !!link;
      if (link) { link.opener = null; link.location.replace('https://example.invalid/link'); }
      await w(1000);
      out.linkClosed = !link || link.closed;
      out.directExternal = window.open('https://example.invalid/direct', '_blank') === null;
      out.fileDenied = window.open('file:///etc/hosts', '_blank') === null;
      out.otherAppPath = window.open('/index.html', '_blank') === null;
      return out;
    })()`);
    // opener를 끊은 WindowProxy의 closed 값은 실제 BrowserWindow 수명과 다를 수 있다.
    // 브라우저 프로세스에서 자식 창이 닫혔는지를 확인한다.
    r.rendererLinkClosed = r.linkClosed;
    for (let i = 0; i < 50 && BrowserWindow.getAllWindows().length !== 1; i++) await wait(100);
    r.linkClosed = BrowserWindow.getAllWindows().length === 1;
    await wait(500);
    // Studio 프레임이 최상위를 외부 주소로 보내려 해도 앱 창은 그대로다.
    await studio.executeJavaScript(`try { top.location.href = 'https://example.invalid/top'; } catch (e) {}`);
    await wait(1000);
    r.topStayed = isAppUrl(win.webContents.getURL());
    // 렌더러가 죽으면 다시 불러오고, 편집 뒤 자동 저장본이 있으면 Studio 복구 창이 뜬다.
    const dbg = win.webContents.debugger;
    dbg.attach('1.3');
    let saved = false;
    win.webContents.on('console-message', (e) => { if (e.message.includes('[autosave] draft saved')) saved = true; });
    await studio.executeJavaScript(`document.querySelector('textarea').focus()`);
    await dbg.sendCommand('Input.insertText', { text: 'R04mac' });
    dbg.detach();
    for (let i = 0; i < 600 && !saved; i++) await wait(100); // Studio 자동 저장은 마지막 변경 10초 뒤에 시작한다
    r.autosaved = saved;
    win.webContents.forcefullyCrashRenderer();
    await wait(1000);
    r.recovery = await win.webContents.executeJavaScript(`(async () => { const w = (ms) => new Promise((r) => setTimeout(r, ms));
      for (let i = 0; i < 120 && !window.__hwpStudio; i++) await w(500);
      const doc = window.__hwpStudio && window.__hwpStudio.element.contentDocument;
      for (let i = 0; i < 40 && !(doc && doc.body.innerText.includes('문서 복구')); i++) await w(250);
      return { dialog: !!doc && doc.body.innerText.includes('문서 복구') };
    })()`);
    r.crashes = crashes;
    r.external = external;
    r.windows = BrowserWindow.getAllWindows().length;
    r.consoleErrors = consoleErrors;
    const pass = r.studioBridge === 'undefined' && r.print.opened && r.print.writable && r.print.bridge === 'undefined'
      && r.linkOpened && r.linkClosed && r.directExternal && r.fileDenied && r.otherAppPath && r.topStayed && r.windows === 1
      && JSON.stringify(external) === JSON.stringify(['https://example.invalid/link', 'https://example.invalid/direct', 'https://example.invalid/top'])
      && r.crashes.length === 1 && r.recovery.dialog
      && consoleErrors.length === 0;
    console.log(JSON.stringify({ ok: pass, ...r }));
    server.close();
    app.exit(pass ? 0 : 1);
  } catch (e) {
    console.log(JSON.stringify({ error: String(e && e.stack || e), external, consoleErrors }));
    app.exit(1);
  }
});
