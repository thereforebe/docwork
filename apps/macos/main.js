// 한글 문서 편집기 — Electron 메인 프로세스.
// 본 제품은 한컴의 HWP 문서 파일(.hwp) 공개 문서를 참고하여 개발하였습니다.
// 문서 엔진·편집 화면은 rhwp(MIT, https://github.com/edwardkim/rhwp)를 사용한다.
'use strict';
const { app, BrowserWindow, Menu, dialog, ipcMain, session, shell, systemPreferences } = require('electron');
const fs = require('node:fs/promises');
const fsSync = require('node:fs');
const path = require('node:path');
const { listen, isOriginUrl } = require('./server');
const { guardNavigation, reloadOnCrash } = require('./window-guard');
const { runCommandInWindow, attachDownloadSave, writeOpenedFile, exportPdf, saveErrorText, serializeByPath } = require('./host-save');
const { droppedDocument, saveOpenDocuments, loadOpenDocuments } = require('./open-state');
const { DOC_EXTENSIONS, DOC_EXT, readJson, writeJson, cleanSettings, cleanRecent, addRecent, fileIdFor, recentByName, windowForOpen } = require('./app-state');

// macOS 번들·실행 파일 이름(productName)은 영문 HwpEditor다. 한글이면 Electron이 시작 단계에서 SIGTRAP으로 죽는다.
// 화면 이름과 기존 사용자 데이터(자동 저장·설정) 폴더는 한글 이름을 그대로 쓴다.
const APP_NAME = '한글 문서 편집기';
app.setName(APP_NAME);
// 실행 점검(HWP_MAC_SMOKE)은 따로 쓴다: 사용 중인 앱의 단일 인스턴스 잠금·자동 저장과 섞이지 않게.
app.setPath('userData', path.join(app.getPath('appData'), process.env.HWP_MAC_SMOKE ? 'hwp-mac-smoke' : APP_NAME));

const STATIC_ROOT = path.join(__dirname, 'static');
const OPEN_STATE_FILE = path.join(app.getPath('userData'), 'open-documents.json');
const SETTINGS_FILE = path.join(app.getPath('userData'), 'settings.json');
const RECENT_FILE = path.join(app.getPath('userData'), 'recent-documents.json');
const settings = () => cleanSettings(readJson(SETTINGS_FILE));
const recentDocuments = () => cleanRecent(readJson(RECENT_FILE), settings().recentLimit);
// 글꼴(설치된 한컴 글꼴 사용)·클립보드·파일 열기/저장 대화상자에 필요한 권한만 허용한다.
const ALLOWED_PERMISSIONS = new Set(['local-fonts', 'clipboard-read', 'clipboard-sanitized-write', 'fileSystem']);

const WEB_PREFERENCES = {
  preload: path.join(__dirname, 'preload.cjs'),
  contextIsolation: true,
  sandbox: true,
  nodeIntegration: false,
  nodeIntegrationInSubFrames: true, // preload를 print.html iframe에도 실행(글꼴 주입). Node는 sandbox라 노출되지 않음
};

let origin = null;
const windows = new Set();
let settingsWindow = null;
let lastDocWindow = null; // 설정 창의 '편집기 환경 설정'·'진단'이 대상으로 삼는 마지막 문서 창
const pendingFiles = []; // 준비 전에 Finder에서 넘어온 파일

if (!app.requestSingleInstanceLock()) app.quit();

function isAppUrl(url) {
  return isOriginUrl(url, origin);
}

// start: 문서 없이 앱을 열 때 만든 창. 설정이 '시작 화면 보이기'면 시작 화면을 먼저 보인다(host.js startScreen).
function createWindow(filePath, { start = false } = {}) {
  const win = new BrowserWindow({
    width: 1280,
    height: 900,
    title: '한글 문서 편집기',
    webPreferences: WEB_PREFERENCES,
  });
  win.__file = filePath; // 지금 문서의 파일. 여는 동안은 열 파일이고, 그 뒤에는 화면이 알려 준다(set-file)
  win.__files = new Map(); // 이 창이 쓸 수 있는 파일: 번호 → 경로(app-state.js fileIdFor)
  win.__mtimes = new Map(); // 경로 → 이 창이 마지막으로 읽거나 쓴 때의 수정 시각. 저장 전에 다른 곳의 변경을 알아챈다
  // 빈 창: 파일 없이 만든 창이고 제목이 처음 값(Studio가 미리 연 새 문서)에서 바뀐 적이 없다. 열기는 이 창을 다시 쓴다(openPath).
  win.__blank = !filePath;
  win.__firstTitle = null;
  win.__start = start && !filePath;
  win.__docName = null;
  win.__edited = false;
  windows.add(win);
  win.on('focus', () => { lastDocWindow = win; });
  win.on('closed', () => {
    windows.delete(win);
    if (lastDocWindow === win) lastDocWindow = null;
  });

  guardNavigation(win.webContents, { isAppUrl, openExternal: (url) => shell.openExternal(url) });
  reloadOnCrash(win, (reason) => dialog.showMessageBox(win, {
    type: 'warning',
    message: '편집 화면이 예기치 않게 종료되어 다시 불러왔습니다.',
    detail: `자동 저장 복구본이 있으면 '문서 복구' 창에서 복구하세요(마지막 자동 저장 뒤의 변경은 들어 있지 않습니다). `
      + `복구 창이 없으면 파일을 다시 여세요. (${reason})`,
  }));

  // Studio는 저장하지 않은 변경이 있으면 beforeunload로 닫기를 막는다. Electron은 묻지 않고 막기만 하므로 직접 묻는다.
  win.webContents.on('will-prevent-unload', (e) => {
    const choice = dialog.showMessageBoxSync(win, {
      type: 'warning',
      buttons: ['저장하지 않고 닫기', '취소'],
      defaultId: 1,
      cancelId: 1,
      message: '저장하지 않은 변경 사항이 있습니다.',
      detail: '닫으면 변경 사항이 사라집니다.',
    });
    if (choice === 0) e.preventDefault(); // preventDefault = beforeunload 무시하고 닫기
  });

  win.webContents.once('did-finish-load', () => {
    win.__loaded = true;
    if (filePath) openInWindow(win, filePath);
    // 화면을 다시 불러오면(새로 고침·reloadOnCrash) 문서가 파일에서 떨어진다(복구본은 파일이 아니다).
    win.webContents.on('did-finish-load', () => { win.__file = null; win.setRepresentedFilename(''); });
  });
  win.loadURL(`${origin}/index.html`);
  return win;
}

const mtime = (p) => fs.stat(p).then((s) => s.mtimeMs, () => null);

async function openInWindow(win, filePath) {
  try {
    win.__mtimes.set(filePath, await mtime(filePath)); // 읽기 전에 잰다: 읽는 사이 바뀐 것을 놓치지 않게
    const bytes = await fs.readFile(filePath);
    win.webContents.send('load-file', { name: path.basename(filePath), bytes, id: fileIdFor(win.__files, filePath) });
    win.__blank = false;
  } catch (e) {
    // 열지 못한 창은 빈 창으로 되돌린다: 남겨 두면 같은 파일을 다시 열 때 다시 읽지 않고 빈 창만 앞으로 가져온다.
    win.__file = null;
    win.__blank = true;
    dialog.showErrorBox('파일을 열 수 없습니다', `${filePath}\n${e.message}`);
  }
}

// 파일 하나에 경로 하나: 링크를 풀고 디스크에 적힌 이름으로 맞춘다. 한글 이름은 온 곳에 따라 자모가 풀려(NFD) 올 수 있다.
// 저장(writeOpenedFile)은 실제 경로에 쓰므로, 같은 파일을 다른 경로로 보면 두 창이 서로 덮어쓴다.
function realPath(filePath) {
  try { return fsSync.realpathSync.native(filePath); } catch { return filePath; }
}

function openPath(filePath) {
  if (!origin) {
    pendingFiles.push(filePath);
    return;
  }
  filePath = realPath(filePath);
  // 문서가 있는 창은 덮어쓰지 않도록 새 창에 연다. 앱을 켜면 생기는 빈 창만 다시 쓴다(빈 창이 남지 않게).
  // 빈 새 문서를 고친 채 남겨 두었으면 Studio가 열기 전에 저장 여부를 묻는다.
  const focused = BrowserWindow.getFocusedWindow();
  const { open, blank } = windowForOpen(filePath, [focused, ...windows].filter((w) => windows.has(w)));
  if (open) {
    open.focus();
    return;
  }
  if (!blank) {
    createWindow(filePath);
    return;
  }
  // 읽기가 비동기라 여기서 바로 표시한다: 여러 파일을 한꺼번에 열면 다음 파일이 같은 빈 창을 다시 써서 저장 대상이 엇갈린다.
  blank.__blank = false;
  blank.__file = filePath;
  openInWindow(blank, filePath);
  blank.focus();
}

// 열기는 앱 메뉴든 Studio 화면의 단추든 macOS 열기 대화상자를 쓴다: 앱이 파일 경로를 알아야 '저장'이 그 파일에 쓰고, 다음 실행에 다시 열 수 있다.
function openWithDialog() {
  pickAndOpen().catch((e) => dialog.showErrorBox('파일을 열 수 없습니다', e.message));
}
async function pickAndOpen() {
  const parent = BrowserWindow.getFocusedWindow();
  const options = {
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'HWP·HWPX·HML 문서', extensions: DOC_EXTENSIONS }],
  };
  const { canceled, filePaths } = windows.has(parent)
    ? await dialog.showOpenDialog(parent, options)
    : await dialog.showOpenDialog(options);
  if (!canceled) for (const filePath of filePaths) openPath(filePath);
}

// macOS '앱 종료 시 윈도우 닫기'가 꺼져 있으면(NSQuitAlwaysKeepsWindows) 종료 때 열려 있던 문서를 다시 연다.
function restoresWindows() {
  return process.platform === 'darwin' && !process.env.HWP_MAC_SMOKE
    && systemPreferences.getUserDefault('NSQuitAlwaysKeepsWindows', 'boolean') === true;
}

// 메뉴 명령을 앱 호스트 페이지에서 실행한다. Studio 준비 전이면 준비될 때까지 다시 시도하고, 메뉴 클릭의 사용자 활성화를 화면에 이어 준다(host-save.js).
const runMenuCommand = (win, id) => runCommandInWindow(win, id, { isAppUrl }).catch((e) => console.error('명령 실행 실패:', id, e));
function sendCommand(id) {
  if (id === 'file:open') {
    openWithDialog();
    return;
  }
  const win = BrowserWindow.getFocusedWindow();
  if (win) runMenuCommand(win, id);
  else if (id === 'file:new-doc') {
    const created = createWindow();
    created.webContents.once('did-finish-load', () => runMenuCommand(created, id));
  }
}

function showAbout() {
  dialog.showMessageBox({
    type: 'info',
    title: '한글 문서 편집기 정보',
    message: `한글 문서 편집기 ${app.getVersion()}`,
    detail:
      '본 제품은 한컴의 HWP 문서 파일(.hwp) 공개 문서를 참고하여 개발하였습니다.\n\n' +
      '문서 엔진·편집 화면: rhwp 0.9.3 (MIT License, Copyright (c) 2025-2026 Edward Kim)\n' +
      '"한글", "한컴오피스"는 한글과컴퓨터의 상표이며 이 앱은 한글과컴퓨터와 관계없습니다.',
  });
}

function buildMenu() {
  const cmd = (label, id, accelerator) => ({ label, accelerator, click: () => sendCommand(id) });
  const isMac = process.platform === 'darwin';
  const template = [
    ...(isMac
      ? [{
          label: app.name,
          submenu: [
            { label: '한글 문서 편집기 정보', click: showAbout },
            { type: 'separator' },
            { label: '설정…', accelerator: 'CmdOrCtrl+,', click: openSettings },
            { type: 'separator' },
            { role: 'services', label: '서비스' },
            { type: 'separator' },
            { role: 'hide', label: '가리기', accelerator: '' },
            { role: 'hideOthers', label: '기타 가리기' },
            { role: 'unhide', label: '모두 보기' },
            { type: 'separator' },
            { role: 'quit', label: '종료', accelerator: 'Alt+X' },
          ],
        }]
      : []),
    {
      label: '파일',
      submenu: [
        cmd('새 문서', 'file:new-doc', 'Alt+N'),
        cmd('열기…', 'file:open', 'Alt+O'),
        { role: 'recentDocuments', label: '최근 문서', submenu: [{ role: 'clearRecentDocuments', label: '목록 지우기' }] },
        { type: 'separator' },
        cmd('저장', 'file:save', 'CmdOrCtrl+S'),
        cmd('다른 이름으로 저장…', 'file:save-as', 'Alt+V'),
        cmd('HWP로 저장…', 'file:save-as-hwp'),
        cmd('HWPX로 저장…', 'file:save-as-hwpx'),
        { type: 'separator' },
        cmd('PDF로 내보내기…', 'file:print-to-pdf'),
        cmd('쪽 설정…', 'file:page-setup'),
        cmd('인쇄…', 'file:print', 'CmdOrCtrl+P'),
        { type: 'separator' },
        // 문서마다 창이 따로라 문서 닫기 = 창 닫기다. Studio가 미저장 확인 뒤 빈 문서로 바꾸고 창을 닫는다(close-window).
        cmd('문서 닫기', 'file:close', 'CmdOrCtrl+W'),
      ],
    },
    // 실행 취소는 문서 편집 기록을 쓰도록 Studio 명령으로 보낸다(기본 역할은 입력란 기록만 되돌림).
    // 클립보드는 기본 역할을 둔다: 포커스된 요소에 copy/paste 이벤트가 가고 Studio가 그 이벤트를 처리한다.
    {
      label: '편집',
      submenu: [
        cmd('실행 취소', 'edit:undo', 'CmdOrCtrl+Z'),
        cmd('다시 실행', 'edit:redo', 'CmdOrCtrl+Shift+Z'),
        { type: 'separator' },
        { role: 'cut', label: '오려 두기' },
        { role: 'copy', label: '복사하기' },
        { role: 'paste', label: '붙이기' },
        { role: 'selectAll', label: '모두 선택' },
      ],
    },
    {
      label: '보기',
      submenu: [
        { role: 'togglefullscreen', label: '전체 화면' },
        { type: 'separator' },
        { role: 'reload', label: '새로 고침' },
        { role: 'toggleDevTools', label: '개발자 도구' },
      ],
    },
    { label: '창', submenu: [{ role: 'minimize', label: '최소화', accelerator: '' }, { role: 'zoom', label: '확대/축소' }, { role: 'front', label: '모두 앞으로' }] },
    { role: 'help', label: '도움말', submenu: [...(isMac ? [] : [{ label: '정보', click: showAbout }])] },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// macOS: Finder에서 문서를 열거나 Dock 아이콘에 끌어다 놓을 때
app.on('open-file', (e, filePath) => {
  e.preventDefault();
  openPath(filePath);
});
// Windows·Linux: 두 번째 실행의 인자로 넘어온 파일
app.on('second-instance', (_e, argv) => {
  const file = argv.find((a) => DOC_EXT.test(a));
  if (file) openPath(file);
  else {
    const win = [...windows][0];
    if (win) win.focus();
  }
});

// IPC는 앱 창의 최상위 호스트 페이지가 보낸 것만 받는다(Studio iframe·자식 창·다른 origin 제외). 받을 창, 아니면 null.
function appWindowOf(e) {
  const frame = e.senderFrame;
  if (!frame || frame !== e.sender.mainFrame || !isAppUrl(frame.url) || new URL(frame.url).pathname !== '/index.html') return null;
  const win = BrowserWindow.fromWebContents(e.sender);
  return windows.has(win) ? win : null;
}

// 저장하지 못한 까닭을 알린다. 문서는 저장하지 않은 채 남고, 확인하면 Studio가 저장할 위치를 다시 묻는다(다운로드 저장).
const showSaveFailed = (win, name, reason) => dialog.showMessageBox(win, {
  type: 'warning', message: `${name}을(를) 저장하지 못했습니다.`, detail: `${reason}\n변경한 내용은 이 창에 그대로 있습니다. 다른 위치에 저장하세요.`,
});

// Studio의 '저장'(rhwp-host-file-save-studio.patch). 보낸 창에서 열었거나 저장 대화상자로 고른 파일에만 쓴다.
ipcMain.handle('save-file', async (e, id, bytes) => {
  const win = appWindowOf(e);
  const target = win?.__files.get(id);
  const run = async () => {
    // 연 뒤 다른 앱·기기에서 고친 파일이면 묻는다. 다른 곳에 저장하면 false를 돌려 Studio가 저장 위치를 묻게 한다(다운로드 저장).
    const seen = win?.__mtimes.get(target), now = target && await mtime(target);
    if (seen && now && seen !== now) {
      const { response } = await dialog.showMessageBox(win, {
        type: 'warning',
        buttons: ['덮어쓰기', '다른 곳에 저장…'],
        defaultId: 1,
        cancelId: 1,
        message: '다른 곳에서 바뀐 파일입니다.',
        detail: `${path.basename(target)}을(를) 연 뒤 다른 앱이나 기기에서 고쳤습니다. 덮어쓰면 그 변경이 사라집니다. 다른 곳에 저장하면 둘 다 남습니다.`,
      });
      if (response !== 0) { win.__newFile = null; return false; }
    }
    const saved = await writeOpenedFile(target, bytes).catch(async (err) => {
      console.error('저장 실패:', err);
      await showSaveFailed(win, path.basename(target), saveErrorText(err));
      return false;
    });
    if (saved) win.__mtimes.set(target, await mtime(target));
    if (!saved && target && target === win.__newFile) await fs.rm(target, { force: true }); // 저장 대화상자가 만든 빈 파일
    if (win) win.__newFile = null;
    return saved;
  };
  return target ? serializeByPath(`save:${path.resolve(target)}`, run) : run();
});

// 저장할 파일 고르기(Studio의 다른 이름으로 저장·새 문서 저장). 경로는 이 대화상자만 정하고 화면에는 번호와 이름만 준다.
ipcMain.handle('pick-save-file', async (e, suggestedName) => {
  const win = appWindowOf(e);
  const ext = typeof suggestedName === 'string' && path.extname(suggestedName).toLowerCase();
  if (!win || !DOC_EXT.test(ext)) return null;
  const name = path.basename(suggestedName);
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    defaultPath: win.__file ? path.join(path.dirname(win.__file), name) : name,
    filters: [{ name: `${ext.slice(1).toUpperCase()} 문서`, extensions: [ext.slice(1)] }],
  });
  if (canceled || !filePath) return null;
  if (path.extname(filePath).toLowerCase() !== ext) {
    dialog.showErrorBox(`${ext} 문서로만 저장할 수 있습니다`, `이름 끝을 ${ext}로 두고 다시 저장하세요.`);
    return null;
  }
  const isNew = !fsSync.existsSync(filePath);
  try {
    await (await fs.open(filePath, 'a')).close(); // 브라우저 선택기처럼 새 파일을 먼저 만든다: 쓰기(writeOpenedFile)는 있는 파일을 바꿔 넣는다
  } catch (err) {
    await showSaveFailed(win, path.basename(filePath), saveErrorText(err));
    throw err;
  }
  const target = realPath(filePath);
  if ([...windows].some((w) => w !== win && w.__file === target)) {
    dialog.showErrorBox('다른 창에서 열려 있는 문서입니다', `${path.basename(target)} 창을 닫거나 다른 이름으로 저장하세요.`);
    return null;
  }
  win.__newFile = isNew ? target : null;
  return { id: fileIdFor(win.__files, target), name: path.basename(target) };
});

// 화면의 지금 문서가 어느 파일인지(host.js reportFile). 새 문서·복구본처럼 파일이 아니면 null이다.
ipcMain.on('set-file', (e, id) => {
  const win = appWindowOf(e);
  if (!win) return;
  win.__file = win.__files.get(id) ?? null;
  win.setRepresentedFilename(win.__file ?? ''); // 제목 막대의 파일 아이콘(누르면 폴더 경로)
  if (!win.__file) return;
  win.__blank = false;
  app.addRecentDocument(win.__file);
  writeJson(RECENT_FILE, addRecent(recentDocuments(), win.__file, Date.now(), settings().recentLimit));
});

ipcMain.on('close-window', (e) => appWindowOf(e)?.close());

// 화면에 끌어다 놓은 문서는 Finder 열기와 같이 새 창에 연다(Studio rhwp-host-drop-open-studio.patch).
ipcMain.on('open-dropped-file', (e, filePath) => {
  if (appWindowOf(e) && droppedDocument(filePath)) openPath(filePath);
});

// 창 제목은 macOS 문서 앱처럼 파일 이름만 두고, 저장하지 않은 변경이 있으면 '— 편집됨'을 붙인다(닫기 단추 점은 setDocumentEdited).
function updateTitle(win) {
  const name = win.__docName || '한글 문서 편집기';
  win.setTitle(win.__edited ? `${name} — 편집됨` : name);
}

ipcMain.on('set-title', (e, title, name) => {
  const win = appWindowOf(e);
  if (!win || typeof title !== 'string') return;
  win.__docName = (typeof name === 'string' && name ? name : title).slice(0, 200);
  updateTitle(win);
  if (win.__firstTitle === null) win.__firstTitle = title;
  else if (title !== win.__firstTitle) win.__blank = false;
});

ipcMain.on('set-edited', (e, edited) => {
  const win = appWindowOf(e);
  if (!win || typeof edited !== 'boolean') return;
  win.__edited = edited;
  if (edited) win.__blank = false; // 고친 새 문서 창은 열기에 다시 쓰지 않는다
  win.setDocumentEdited(edited);
  updateTitle(win);
});

// 시작 화면: 이 창이 문서 없이 앱을 열 때 만든 창이고 설정이 '시작 화면 보이기'면 한 번만 true.
ipcMain.handle('start-screen', (e) => {
  const win = appWindowOf(e);
  if (!win || !win.__start) return false;
  win.__start = false;
  return settings().startup === 'start' && !win.__file;
});

ipcMain.handle('recent:list', (e) => {
  if (!appWindowOf(e)) return [];
  const home = app.getPath('home');
  return recentDocuments().filter((r) => fsSync.existsSync(r.path)).map((r) => ({
    id: r.path,
    name: path.basename(r.path),
    where: path.dirname(r.path).replace(home, '~'),
    when: r.at ? new Date(r.at).toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric' }) : '',
  }));
});

// 최근 문서 열기: 목록에 있는 경로만 연다(웹이 임의 경로를 열게 하지 않는다).
ipcMain.on('recent:open', (e, filePath) => {
  if (appWindowOf(e) && recentDocuments().some((r) => r.path === filePath)) openPath(filePath);
});

ipcMain.handle('recent:reopen', (e, name) => {
  const filePath = appWindowOf(e) && recentByName(recentDocuments().filter((r) => fsSync.existsSync(r.path)), name);
  if (filePath) openPath(filePath);
  return Boolean(filePath);
});

ipcMain.on('open-dialog', (e) => {
  if (appWindowOf(e)) openWithDialog();
});

ipcMain.on('run-diagnostics', (e) => {
  const win = appWindowOf(e);
  if (win) runDiagnostics(win);
});

// 진단: 앱·편집기·글꼴 상태를 JSON으로 남기고 Finder에 보인다. 문서 내용·파일 이름·경로는 넣지 않는다.
async function runDiagnostics(win) {
  try {
    const web = await win.webContents.executeJavaScript(`(async () => {
      const s = window.__hwpStudio;
      if (!s) return { ready: false };
      const context = await s.commands.context().catch((e) => ({ error: String(e) }));
      const fonts = await Promise.resolve(s.element.contentWindow.rhwpStudio?.fonts?.getState?.()).catch((e) => ({ error: String(e) })) ?? null;
      return { ready: true, pages: await s.pageCount().catch(() => null), context, fonts };
    })()`);
    const report = {
      at: new Date().toISOString(),
      app: app.getVersion(), electron: process.versions.electron, chrome: process.versions.chrome,
      os: process.getSystemVersion(), arch: process.arch, locale: app.getLocale(),
      windows: windows.size, fileKnown: Boolean(win.__file), settings: settings(), web,
    };
    const dir = path.join(app.getPath('userData'), 'diagnostics');
    await fs.mkdir(dir, { recursive: true });
    const file = path.join(dir, `diag-${report.at.replace(/[:.]/g, '')}.json`);
    await fs.writeFile(file, JSON.stringify(report, null, 2));
    shell.showItemInFolder(file);
    dialog.showMessageBox(win, {
      type: 'info',
      message: '진단을 마쳤습니다',
      detail: `편집기 준비: ${web.ready ? '예' : '아니요'}, ${web.pages ?? '?'}쪽\n결과 파일: ${path.basename(file)}(Finder에 표시함)`,
    });
  } catch (err) {
    dialog.showErrorBox('진단을 마치지 못했습니다', err.message);
  }
}

// 설정 창(⌘,): 하나만 연다. 크기 조절·최소화·확대는 끈다(HIG: 설정 창의 최소화·확대 단추는 흐리게).
function openSettings() {
  if (settingsWindow) return settingsWindow.focus();
  settingsWindow = new BrowserWindow({
    width: 640, height: 430, resizable: false, minimizable: false, maximizable: false, fullscreenable: false,
    title: '한글 문서 편집기 설정', show: false,
    webPreferences: { preload: path.join(__dirname, 'settings-preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  settingsWindow.webContents.on('will-navigate', (e) => e.preventDefault());
  settingsWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  settingsWindow.once('ready-to-show', () => settingsWindow.show());
  settingsWindow.on('closed', () => { settingsWindow = null; });
  settingsWindow.loadFile(path.join(__dirname, 'settings.html'));
}

const fromSettings = (e) => settingsWindow && e.sender === settingsWindow.webContents;
const docTarget = () => (lastDocWindow && windows.has(lastDocWindow) ? lastDocWindow : [...windows][0]) || null;

ipcMain.handle('settings:get', (e) => (fromSettings(e) ? { settings: settings(), hasDocument: Boolean(docTarget()) } : null));
ipcMain.handle('settings:set', (e, partial) => {
  if (!fromSettings(e) || !partial || typeof partial !== 'object') return null;
  const next = cleanSettings({ ...settings(), ...partial });
  writeJson(SETTINGS_FILE, next);
  writeJson(RECENT_FILE, cleanRecent(readJson(RECENT_FILE), next.recentLimit));
  return next;
});
ipcMain.handle('settings:clear-recent', (e) => {
  if (!fromSettings(e)) return false;
  writeJson(RECENT_FILE, []);
  app.clearRecentDocuments();
  return true;
});
ipcMain.on('settings:editor-options', (e) => {
  const win = fromSettings(e) && docTarget();
  if (!win) return;
  win.focus();
  runMenuCommand(win, 'tool:options');
});
ipcMain.on('settings:diagnostics', (e) => {
  const win = fromSettings(e) && docTarget();
  if (win) runDiagnostics(win);
});

// PDF로 내보내기(preload.cjs → host-save.js exportPdf). 앱 창의 인쇄 화면 iframe이 보낸 것만 받는다.
ipcMain.on('print-pdf', (e, html, title) => {
  const frame = e.senderFrame;
  const win = BrowserWindow.fromWebContents(e.sender);
  if (!frame || !isAppUrl(frame.url) || new URL(frame.url).pathname !== '/studio/print.html' || !windows.has(win)
    || typeof html !== 'string') return;
  exportPdf({ origin, html, title, parent: win })
    .catch((err) => dialog.showErrorBox('PDF를 만들 수 없습니다', err.message));
});

app.whenReady().then(async () => {
  session.defaultSession.setPermissionRequestHandler((wc, permission, callback, details) => {
    callback(ALLOWED_PERMISSIONS.has(permission) && isAppUrl(details.requestingUrl || wc.getURL()));
  });
  // requestingOrigin은 'http://127.0.0.1:47823/'처럼 끝에 '/'가 붙는다. 정확히 같은지 비교하면 항상 거부돼 파일 시스템 API의
  // 읽기(getFile)·쓰기(createWritable)가 NotAllowedError로 실패했다(열기 실패, 다른 이름 저장이 0바이트 파일만 남김).
  session.defaultSession.setPermissionCheckHandler((wc, permission, requestingOrigin) => {
    return ALLOWED_PERMISSIONS.has(permission) && isAppUrl(requestingOrigin);
  });

  ({ origin } = await listen(STATIC_ROOT));
  attachDownloadSave(session.defaultSession, {
    isAppContents: (wc) => isAppUrl(wc.getURL()),
    onFailed: (wc, name) => showSaveFailed(BrowserWindow.fromWebContents(wc), name, '파일을 끝까지 쓰지 못했습니다. 빈 공간과 쓰기 권한을 확인하세요.'),
  });
  // 남은 서비스 워커·캐시가 있으면 앱을 갱신해도 옛 Studio 코드를 계속 쓴다. 로컬 서버라 캐시가 필요 없으므로
  // 매번 지운다(자동 저장 IndexedDB·설정은 그대로). 새 등록은 sync-studio가, 새 저장은 server.js의 no-store가 막는다.
  await session.defaultSession.clearStorageData({ storages: ['serviceworkers', 'cachestorage'] });
  await session.defaultSession.clearCache();
  buildMenu();

  const argFile = process.argv.slice(1).find((a) => DOC_EXT.test(a));
  if (argFile) pendingFiles.push(argFile);
  const restored = restoresWindows() ? loadOpenDocuments(OPEN_STATE_FILE) : [];
  const files = [...new Set([...restored, ...pendingFiles.splice(0)].map(realPath))];
  const first = files.length ? files.map((f) => createWindow(f))[0] : createWindow(undefined, { start: true });
  if (process.env.HWP_MAC_SMOKE) smoke(first, process.env.HWP_MAC_SMOKE);

  app.on('activate', () => {
    if (windows.size === 0) createWindow(undefined, { start: true });
  });
});

// 실행 점검: HWP_MAC_SMOKE=<출력 폴더> electron . <문서>
// 문서를 열고 쪽 수·HWPX/HWP 저장·저장본 재열기를 확인한 뒤 화면을 PNG로 남기고 종료한다.
function smoke(win, outDir) {
  const log = [];
  win.webContents.on('console-message', (e) => log.push(`[${e.level}] ${e.message}`));
  win.webContents.once('did-finish-load', async () => {
    const result = await win.webContents.executeJavaScript(`(async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      for (let i = 0; i < 120 && !window.__hwpStudio; i++) await wait(500);
      const s = window.__hwpStudio;
      if (!s) return { error: 'Studio 준비 안 됨' };
      for (let i = 0; i < 120 && ${JSON.stringify(Boolean(win.__file))} && !window.__hwpLoaded; i++) await wait(500);
      const pages = await s.pageCount();
      const context = await s.commands.context().catch((e) => ({ error: String(e) }));
      const hwpx = await s.exportHwpx();
      const hwp = await s.exportHwp();
      const svg = await s.getPageSvg(0);
      await wait(Number(${JSON.stringify(process.env.HWP_MAC_SMOKE_WAIT_MS || '1500')}));
      const fontTrace = await s.getFontDecisionTrace(0).catch((e) => ({ error: String(e) }));
      // 인쇄 화면: Studio처럼 Studio 문서 안에 print.html iframe을 만들고 한컴 글꼴이 붙는지 본다.
      let printFonts;
      try {
      const sdoc = s.element.contentDocument;
      const pf = sdoc.createElement('iframe');
      pf.src = 'print.html';
      sdoc.body.appendChild(pf);
      await new Promise((r) => pf.addEventListener('load', r, { once: true }));
      await wait(500);
      const pdoc = pf.contentDocument;
      printFonts = { sheets: [...pdoc.styleSheets].map((x) => x.href).filter(Boolean) };
      const fams = await fetch('hancom-fonts/manifest.json').then((r) => r.ok ? r.json() : { faces: [] })
        .then((m) => [...new Set(m.faces.filter((x) => x.faceIndex === 0).map((x) => x.aliases[x.aliases.length > 1 ? 1 : 0]))]);
      for (const f of fams) {
        try {
          const loaded = await Promise.race([pdoc.fonts.load('16px "' + f + '"', '가'), wait(20000).then(() => 'timeout')]);
          printFonts[f] = loaded === 'timeout' ? 'timeout' : loaded.length > 0;
        } catch (e) { printFonts[f] = String(e); }
      }
      pf.remove();
      } catch (e) { printFonts = { error: String(e && e.stack || e) }; }
      return { pages, context, hwpxBytes: hwpx.length, hwpBytes: hwp.length, svgChars: svg.length, fontTrace, printFonts,
               hwpx: Array.from(hwpx), fonts: [...new Set((svg.match(/font-family="[^"]+"/g) || []))].slice(0, 15) };
    })()`);
    await fs.mkdir(outDir, { recursive: true });
    if (result.hwpx) {
      await fs.writeFile(path.join(outDir, 'roundtrip.hwpx'), Buffer.from(result.hwpx));
      delete result.hwpx;
    }
    await fs.writeFile(path.join(outDir, 'screen.png'), (await win.webContents.capturePage()).toPNG());
    await fs.writeFile(path.join(outDir, 'smoke.json'), JSON.stringify({ ...result, log }, null, 2));
    app.exit(result.error ? 1 : 0);
  });
}

// 종료 직전에 열려 있는 문서 창의 경로를 남긴다(복원은 restoresWindows가 켜져 있을 때만).
// 창을 모두 닫은 뒤 종료하면 빈 목록이 남아 다음 실행은 빈 창으로 시작한다(macOS 앱과 같은 동작).
app.on('before-quit', () => {
  if (!process.env.HWP_MAC_SMOKE) saveOpenDocuments(OPEN_STATE_FILE, [...windows].map((w) => w.__file).filter(Boolean));
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
