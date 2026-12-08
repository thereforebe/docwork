// 설정 창(settings.html)에만 필요한 IPC를 노출한다. 메인 프로세스도 보낸 쪽이 설정 창인지 다시 확인한다.
'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('hwpSettings', {
  get: () => ipcRenderer.invoke('settings:get'),
  set: (partial) => ipcRenderer.invoke('settings:set', partial),
  clearRecent: () => ipcRenderer.invoke('settings:clear-recent'),
  openEditorOptions: () => ipcRenderer.send('settings:editor-options'),
  runDiagnostics: () => ipcRenderer.send('settings:diagnostics'),
});
