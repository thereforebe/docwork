// 호스트 페이지(index.html)에만 문서 시작 시 주입한다.
// macOS 앱의 Electron preload와 같은 window.hwpHost를 만들어 static/host.js를 고치지 않고 쓴다.
// 네이티브 → 웹은 callAsyncJavaScript로 __deliver/__command/__notifySaved를 부르고, 웹 → 네이티브는 messageHandlers.hwp로 보낸다.
(() => {
  if (window.top !== window || window.hwpHost) return;
  const post = (msg) => window.webkit.messageHandlers.hwp.postMessage(msg);
  let loadFile = null;
  let command = null;
  const queued = [];
  let recentNames = new Set(); // 네이티브가 파일 위치(북마크)를 기억한 최근 문서 이름
  let recentItems = []; // 시작 화면 최근 문서 목록: { id, name, where }

  // WKScriptMessage는 바이너리를 못 담으므로 문서 바이트는 base64로 주고받는다.
  const fromBase64 = (b64) => {
    if (Uint8Array.fromBase64) return Uint8Array.fromBase64(b64);
    const s = atob(b64);
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  };
  const toBase64 = (bytes) => {
    if (bytes.toBase64) return bytes.toBase64();
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  };

  // 공유 host.js의 열기 콜백은 실제 열기가 끝나면 이행, 실패·미저장 확인 취소면 거부되는 Promise를 돌려준다.
  const OPEN_CANCELLED = '문서 열기가 취소되었습니다.'; // rhwp-studio embed loadFile의 취소 문구(host.js와 같음)
  // id: 제자리로 연 파일의 번호, 또는 선택기로 저장한 뒤 다시 연 파일(복구)의 -저장 순번. 있으면 host.js가 Studio 문서에 그 파일을 붙여 ⌘S가 saveFile로 온다.
  const settle = (name, bytes, id) => Promise.resolve().then(() => loadFile(name, bytes, id ?? undefined));

  window.hwpHost = {
    onLoadFile(fn) {
      loadFile = fn;
      queued.splice(0).forEach(([name, bytes, id, done]) => done(settle(name, bytes, id)));
    },
    // 편집기가 엔진까지 준비됐다(host.js). 네이티브는 이 뒤에 문서를 넘기고, 이 전에 앱을 벗어났으면 화면을 다시 불러온다.
    studioReady() {
      post({ type: 'ready' });
    },
    studioFailed(e) {
      post({ type: 'failed', message: String((e && e.message) || e) });
    },
    onCommand(fn) {
      command = fn;
    },
    documentClosed() {
      post({ type: 'document-closed' });
    },
    // Studio 도구 메뉴의 '진단 실행'(위쪽 막대를 숨겨 메뉴로 옮김).
    runDiagnostics() {
      post({ type: 'run-diagnostics' });
    },
    // name: Studio가 띄운 문서의 파일 이름. 네이티브는 이것을 내보내기 이름으로 쓴다.
    setTitle(title, name) {
      post({ type: 'title', title: String(title), ...(name == null ? {} : { name: String(name) }) });
    },

    // 원래 파일에 저장(⌘S). 네이티브가 실제로 썼을 때만 true. false면 Studio가 다운로드 저장(내보내기 창)으로 넘어간다.
    async saveFile(id, bytes) {
      try {
        return (await window.webkit.messageHandlers.hwpSave.postMessage({ id, b64: toBase64(bytes) })) === true;
      } catch {
        return false;
      }
    },

    // ── 네이티브 전용 ──
    // 문서 열기가 실제로 끝난 뒤 결과를 돌려준다. 네이티브는 ok일 때만 현재 문서 이름·재열기 원본으로 확정한다.
    async __deliver(name, b64, id) {
      const bytes = fromBase64(b64);
      try {
        await (loadFile ? settle(name, bytes, id) : new Promise((done) => queued.push([name, bytes, id, done])));
        return { ok: true };
      } catch (e) {
        const message = String((e && e.message) || e);
        return { ok: false, cancelled: message === OPEN_CANCELLED, message };
      }
    },
    // 웹 화면 재시작 뒤 복구 판단용: since(ms) 이후 저장된 Studio 자동 저장 복구본의 개수·마지막 저장 시각.
    // 저장소는 rhwp-studio recovery/autosave-store.ts의 IndexedDB 'rhwpStudioAutosave'·'drafts'다. DB가 없으면 만들지 않는다
    // (버전 없이 열어 새로 만들면 Studio가 자기 저장소를 만들지 못한다).
    __draftsSince(since) {
      const none = { count: 0, latest: 0 };
      return new Promise((resolve) => {
        let req;
        try { req = indexedDB.open('rhwpStudioAutosave'); } catch { return resolve(none); }
        req.onupgradeneeded = () => req.transaction.abort();
        req.onerror = () => resolve(none);
        req.onsuccess = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('drafts')) { db.close(); return resolve(none); }
          const all = db.transaction('drafts', 'readonly').objectStore('drafts').getAll();
          all.onerror = () => { db.close(); resolve(none); };
          all.onsuccess = () => {
            db.close();
            const hits = all.result.filter((d) => d.byteLength > 0 && d.savedAt >= since);
            resolve({ count: hits.length, latest: Math.max(0, ...hits.map((d) => d.savedAt)) });
          };
        };
      });
    },
    // 앱을 벗어날 때: 예약된 Studio 자동 저장을 기다리지 않고 지금 끝낸다.
    async __flushDraft() {
      await window.__hwpStudio?.element.contentWindow.rhwpStudio.recovery.flush();
    },
    // 최근 문서: Studio가 핸들 없는 항목을 열 때 부른다. 네이티브가 그 이름의 파일 위치를 기억하면 맡기고 true.
    reopenRecent(name) {
      if (!recentNames.has(String(name))) return false;
      post({ type: 'reopen-recent', name: String(name) });
      return true;
    },
    // 시작 화면(host.js renderRecent): 최근 문서 목록과 열기. 여는 것은 네이티브가 기억한 이름만.
    getRecentDocuments() {
      return Promise.resolve(recentItems);
    },
    openRecentDocument(id) {
      if (recentNames.has(String(id))) post({ type: 'reopen-recent', name: String(id) });
    },
    // 시작 화면의 열기: 파일 앱 선택기(네이티브 openDocument).
    openDocument() {
      post({ type: 'request-open' });
    },
    __setRecentNames(names, items) {
      recentNames = new Set((names || []).map(String));
      recentItems = (items || []).filter((i) => i && recentNames.has(String(i.name)))
        .map((i) => ({ id: String(i.name), name: String(i.name), where: String(i.where || '') }));
    },
    __command(id) {
      if (command) command(id);
      return Boolean(command);
    },
    // 진단·점검 전용: 암호·손실 확인 없이 현재 문서의 원시 바이트를 낸다. 네이티브 저장·내보내기는 이것을 쓰지 않고 Studio의
    // 저장 명령(__command)을 거친다(암호 문서 보호 해제 확인, 손실 안내, 저장 세대 확인이 거기 있음).
    async __exportRaw(format) {
      const s = window.__hwpStudio;
      if (!s) throw new Error('Studio 준비 안 됨');
      const bytes = format === 'hwp' ? await s.exportHwp() : await s.exportHwpx();
      if (!bytes || bytes.length === 0) throw new Error('내보내기 결과가 비어 있음');
      return toBase64(bytes);
    },
    // 사용자가 저장 창에서 실제로 저장한 파일 바이트(크기·SHA-256)를 Studio에 알린다. Studio는 그 바이트를 만든 순간의 문서·수정 세대와
    // 맞을 때만 미저장 표시·복구본을 지운다. 돌려주는 값: { matched, clean, reason }. 알 수 없는 저장이거나 다른 문서면 matched=false.
    // id: 저장한 파일의 원본 번호(다음 ⌘S가 그 파일에 쓴다). 없으면 null.
    __notifySaved(name, size, sha256, id) {
      return window.__hwpNotifySaved(name, size, sha256, id); // 공유 host.js가 정의한다
    },
  };

  window.addEventListener('error', (e) => post({ type: 'log', level: 'error', message: String(e.message) }));
  let violations = 0; // CSP 위반(studio-hooks.js와 같게, 20건까지)
  window.addEventListener('securitypolicyviolation', (e) => {
    if (violations++ < 20) post({ type: 'log', level: 'error', message: `CSP(host) ${e.effectiveDirective} ${e.blockedURI}` });
  });
  window.addEventListener('unhandledrejection', (e) => post({ type: 'log', level: 'error', message: String(e.reason) }));
})();
