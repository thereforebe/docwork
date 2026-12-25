// 앱 창과 그 자식 창의 새 창·탐색 정책. main.js와 scripts/window-check.cjs가 같이 쓴다.
'use strict';
const { BrowserWindow } = require('electron');

// Studio가 새 창을 여는 경로는 둘뿐이다(rhwp-studio command/print-surface.ts, engine/input-handler-hyperlink.ts):
// 인쇄 미리보기(print.html, 같은 origin이라 Studio가 내용을 직접 씀)와 문서 하이퍼링크(about:blank를 연 뒤 외부 주소로 이동).
// 앱 밖 주소로의 탐색은 막고 http(s)는 기본 브라우저로 넘긴다. 링크용 빈 창은 외부 주소를 넘긴 뒤 닫는다.
function guardNavigation(contents, { isAppUrl, openExternal, closeOnExternal }) {
  const isPrintUrl = (url) => isAppUrl(url) && new URL(url).pathname === '/studio/print.html';
  contents.setWindowOpenHandler(({ url }) => {
    if (isPrintUrl(url) || url === 'about:blank') return { action: 'allow' };
    if (/^https?:/i.test(url) && !isAppUrl(url)) openExternal(url);
    return { action: 'deny' };
  });
  contents.on('will-frame-navigate', (e) => {
    if (isAppUrl(e.url) || (!e.isMainFrame && /^(about|blob):/i.test(e.url))) return;
    e.preventDefault();
    if (e.isMainFrame && /^https?:/i.test(e.url)) {
      openExternal(e.url);
      if (closeOnExternal) BrowserWindow.fromWebContents(contents)?.close();
    }
  });
  contents.on('did-create-window', (child) =>
    guardNavigation(child.webContents, { isAppUrl, openExternal, closeOnExternal: true }));
}

// 편집 화면(렌더러)이 죽으면 빈 창으로 두지 않고 다시 불러온다. 원본 파일은 다시 넘기지 않는다: Studio가 빈 화면에서
// 시작하며 기존 자동 저장 복구 창(입력을 10초 멈추거나 10분이 지날 때 저장)을 띄운다. 복구본이 없으면 사용자가 파일을 다시 연다.
function reloadOnCrash(win, notify) {
  win.webContents.on('render-process-gone', (_e, details) => {
    if (details.reason === 'clean-exit' || win.isDestroyed()) return;
    win.webContents.reload();
    notify(details.reason);
  });
}

module.exports = { guardNavigation, reloadOnCrash };
