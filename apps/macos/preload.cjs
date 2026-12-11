// 호스트 페이지(static/index.html)에만 필요한 최소 IPC를 노출한다. Studio iframe·인쇄 창·링크 창에는 노출하지 않는다.
// 메인 프로세스도 IPC를 받을 때 보낸 프레임이 앱 origin의 최상위 프레임인지 다시 확인한다.
'use strict';
const { contextBridge, ipcRenderer, webUtils, webFrame } = require('electron');

if (window.top === window && location.protocol === 'http:' && location.hostname === '127.0.0.1' && location.pathname === '/index.html') {
  let command = null;
  contextBridge.exposeInMainWorld('hwpHost', {
    onLoadFile: (fn) => ipcRenderer.on('load-file', (_e, file) => fn(file.name, file.bytes, file.id)),
    onCommand: (fn) => { command = fn; },
    // 메인 프로세스가 메뉴 명령을 사용자 활성화와 함께 실행하는 입구(host-save.js runCommandInWindow). iPad 어댑터의 __command와 같다.
    __command: (id) => {
      if (command) command(String(id));
      return Boolean(command);
    },
    setTitle: (title, name) => ipcRenderer.send('set-title', title, name),
    // 저장하지 않은 변경 여부(창 제목 '— 편집됨'·닫기 단추 점).
    setEdited: (edited) => ipcRenderer.send('set-edited', Boolean(edited)),
    // 시작 화면: 문서 없이 앱을 연 창이고 설정이 '시작 화면 보이기'면 true.
    startScreen: () => ipcRenderer.invoke('start-screen'),
    // 최근 문서(앱이 연 파일 경로): [{ id, name, where, when }]. 여는 것은 목록에 있는 경로만.
    getRecentDocuments: () => ipcRenderer.invoke('recent:list'),
    openRecentDocument: (id) => ipcRenderer.send('recent:open', String(id)),
    // macOS 열기 대화상자(앱이 경로를 알아야 저장·다시 열기가 된다).
    openDocument: () => ipcRenderer.send('open-dialog'),
    // 진단 실행(Studio 도구 메뉴·설정 창).
    runDiagnostics: () => ipcRenderer.send('run-diagnostics'),
    // 문서 닫기(⌘W·Studio 메뉴)가 빈 문서로 바꾼 뒤 그 창을 닫는다(packages/native-host/host.js finishClose).
    closeWindow: () => ipcRenderer.send('close-window'),
    // 저장할 파일을 macOS 저장 대화상자로 고른다: { id, name }, 취소면 null. id는 앱이 창마다 파일에 매긴 번호다(경로는 넘기지 않음).
    pickSaveFile: (suggestedName) => ipcRenderer.invoke('pick-save-file', suggestedName),
    // 그 창에서 열었거나 저장 대화상자로 고른 파일에 쓴다. 성공하면 true.
    saveFile: (id, bytes) => ipcRenderer.invoke('save-file', id, bytes),
    // 이 창의 지금 문서가 어느 파일인지(파일이 아니면 null).
    setFile: (id) => ipcRenderer.send('set-file', id),
    // Studio 최근 문서: 앱이 기억한 파일 가운데 그 이름이 하나뿐이면 열고 true. 아니면 Studio가 열기 대화상자를 부른다.
    reopenRecent: (name) => ipcRenderer.invoke('recent:reopen', name),
    // 화면에 끌어다 놓은 문서를 Finder 열기처럼 새 창에 연다. 파일 경로를 모르면 false(호스트가 이 화면에 연다).
    openDroppedFile: (file) => {
      const filePath = webUtils.getPathForFile(file);
      if (!filePath) return false;
      ipcRenderer.send('open-dropped-file', filePath);
      return true;
    },
  });
}

// 인쇄·PDF 화면(print.html)은 SVG 글자를 CSS 글꼴 이름으로 그린다. 앱에 넣은 한컴 글꼴을 @font-face로 붙인다.
// Studio는 인쇄 직전에 document.fonts.ready를 기다리므로 글꼴이 다 읽힌 뒤 인쇄된다.
if (location.pathname.endsWith('/studio/print.html')) {
  window.addEventListener('DOMContentLoaded', () => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = new URL('../hancom-fonts/fonts.css', location.href).href;
    document.head.appendChild(link);
  });

  // PDF로 내보내기: Studio는 이 iframe에서 window.print()를 부른다. macOS 인쇄 창은 기본 용지(A4 세로)에 가로 쪽을 돌려 찍으므로
  // 인쇄 미리보기 창(rhwp-print-preview)이 아니면 화면 HTML을 메인 프로세스로 넘겨 쪽마다 @page 크기대로 PDF를 만든다(main.js print-pdf).
  // Studio는 print()가 돌아오자마자 iframe을 지우므로 HTML은 동기 이벤트 안에서 읽는다.
  window.addEventListener('docwork-print-pdf', () =>
    ipcRenderer.send('print-pdf', document.documentElement.innerHTML, document.title));
  webFrame.executeJavaScript(`{
    const print = window.print;
    window.print = () => document.body.classList.contains('rhwp-print-preview')
      ? print.call(window) : window.dispatchEvent(new Event('docwork-print-pdf'));
  }`);
}
