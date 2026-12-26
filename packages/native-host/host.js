// 호스트 페이지: rhwp Studio를 같은 origin의 iframe으로 띄우고 앱 메뉴·Finder 열기를 연결한다.
import { createStudio } from './sdk/index.js';

const host = window.hwpHost;

// Studio 열기(embed loadFile)·새 문서(embed newDocument)가 미저장 확인에서 취소되면 내는 오류 문구
// (rhwp-studio main.ts의 embed 처리기, 새 문서는 editor/patches/sdk/rhwp-docwork-sdk.patch).
const OPEN_CANCELLED = '문서 열기가 취소되었습니다.';
const NEW_CANCELLED = '문서 생성이 취소되었습니다.';
const isCancelled = (e) => [OPEN_CANCELLED, NEW_CANCELLED].includes(e && e.message);

const ready = createStudio('#studio', {
  // hostSave=confirm: 다운로드 저장(WebKit)은 호스트가 실제로 저장했다고 알릴 때(notifySaved)만 미저장 표시·복구본을
  // 정리한다(docwork rhwp-host-save-confirm-studio.patch). macOS는 앱이 고른 파일에 직접 쓰므로(setPicker) 쓰지 못했을 때만 해당한다.
  studioUrl: new URL('studio/?hostSave=confirm&keyboard=hancom', location.href).href,
  // CanvasKit은 앱에 넣은 글꼴로 직접 그려 Windows·macOS 화면 차이를 줄인다. 쓸 수 없는 문서는 Studio가 canvas2d로 바꾼다.
  renderer: 'canvaskit',
  chrome: { menu: true, toolbar: true, statusbar: true },
}).then(async (studio) => {
  // Studio는 엔진(WASM)을 받지 못해도 준비됐다고 답한다.
  if (!(await studio.getRendererDiagnostics()).initialized) throw new Error('편집기 엔진을 불러오지 못했습니다.');
  window.__hwpStudio = studio; // 실행 점검(main.js의 HWP_MAC_SMOKE)용
  followStudioTitle(studio.element.contentDocument);
  await supplyHancomFonts(studio.element.contentWindow).catch(showError);
  // 최근 문서: 파일 핸들 없이 열린 항목을 앱이 기억한 파일 위치로 다시 연다(docwork Studio 패치).
  if (typeof host.reopenRecent === 'function') {
    studio.element.contentWindow.rhwpStudio?.recent?.setReopener(async (name) => (await host.reopenRecent(name)) === true);
  }
  // Studio 메뉴의 '문서 닫기'도 앱 닫기와 같이 마무리한다(docwork rhwp-host-close-studio.patch).
  studio.element.contentWindow.rhwpStudio?.close?.setHandler(finishClose);
  // macOS: 열기·저장 위치는 앱의 대화상자로 고른다. 앱이 경로를 알아야 같은 이름의 다른 파일을 구별한다(docwork rhwp-host-file-save-studio.patch).
  if (typeof host.pickSaveFile === 'function') {
    const frame = studio.element.contentWindow;
    frame.rhwpStudio?.files?.setPicker({
      open: () => host.openDocument?.(),
      showSaveFilePicker: async ({ suggestedName }) => {
        const file = await host.pickSaveFile(suggestedName);
        if (!file) throw new frame.DOMException('저장을 취소했습니다.', 'AbortError'); // Studio가 자기 화면의 DOMException만 취소로 본다
        return fileHandle(file);
      },
    });
    setInterval(() => reportFile(studio), 1000);
  }
  // 문서를 화면에 끌어다 놓으면 연다(docwork rhwp-host-drop-open-studio.patch).
  studio.element.contentWindow.rhwpStudio?.files?.setDropHandler(openDropped);
  // iPad: 진단 실행을 Studio 도구 메뉴에 넣는다(docwork rhwp-host-diagnostics-studio.patch).
  if (typeof host.runDiagnostics === 'function') {
    studio.element.contentWindow.rhwpStudio?.tools?.setDiagnostics(() => host.runDiagnostics());
  }
  // macOS: 저장하지 않은 변경을 창 제목('— 편집됨')·닫기 단추 점으로 보인다(main.js setDocumentEdited).
  if (typeof host.setEdited === 'function') followEdited(studio);
  // macOS: 문서 없이 앱을 열면 설정에 따라 시작 화면을 먼저 보인다(main.js가 창마다 정한다).
  // 시작 화면 여부를 묻지 못해도 편집기 준비는 끝낸다(점검 실행처럼 메인 프로세스 처리기가 없을 때).
  if (typeof host.startScreen === 'function' && (await Promise.resolve(host.startScreen()).catch(() => false)) === true) showEmpty(!hasDialog());
  return studio;
});
// iPad: 엔진까지 준비된 뒤에 알린다. 그 전에 앱을 벗어나면 받던 파일이 끊기므로, 돌아왔을 때 화면을 다시 불러온다(AppDelegate.swift).
// 엔진을 받지 못했으면 iPad 앱이 알리고 다시 불러온다. 앱은 준비된 화면에만 문서를 넘기므로, 두면 그 뒤 연 문서가 말없이 열리지 않는다.
ready.then(() => host.studioReady?.(), (e) => {
  if (typeof host.studioFailed === 'function') {
    console.error(e);
    host.studioFailed(e);
  } else showError(e);
});

// 앱이 경로를 아는 파일의 핸들. Studio는 브라우저 파일 핸들처럼 문서에 붙여 두고 '저장' 때 쓰며, 문서가 바뀌면 뗀다.
// 경로는 넘기지 않고 앱이 창마다 매긴 번호(id)만 쓴다.
const fileHandle = ({ id, name }) => ({
  kind: 'file',
  id,
  name,
  isSameEntry: async (other) => other.id === id,
  createWritable: async () => {
    let data;
    return {
      write: async (blob) => { data = blob; },
      close: async () => {
        if ((await host.saveFile?.(id, new Uint8Array(await data.arrayBuffer()))) !== true) throw new Error('파일에 저장하지 못했습니다.');
        setTimeout(() => ready.then((studio) => reportFile(studio)).catch((e) => console.error('저장한 파일을 알리지 못했습니다:', e))); // Studio가 이 핸들을 문서에 붙인 뒤. 바로 종료해도 새 파일을 기억한다
      },
    };
  },
});

// 지금 문서가 어느 파일인지 바뀔 때만 앱에 알린다. 앱은 이것으로 이미 열린 파일의 창을 찾고 다음 실행에 다시 열 문서를 정한다.
let reportedFile = null;
function reportFile(studio, force = false) {
  const id = studio.element.contentWindow.rhwpStudio?.files?.getHandle()?.id ?? null;
  if (id === reportedFile && !force) return;
  reportedFile = id;
  host.setFile?.(id);
}

// 문서·명령 작업은 Studio 준비 뒤 하나씩 차례로 실행한다(늦게 끝난 열기가 나중 작업과 섞이지 않게).
// 돌려주는 Promise는 작업이 실제로 끝나야 이행되고, 실패·취소면 거부된다(iPad 네이티브가 성공한 문서만 확정하는 데 씀).
let chain = Promise.resolve();
function run(task) {
  const result = chain.then(() => ready).then(task);
  chain = result.catch(() => {});
  result.catch((e) => { if (!isCancelled(e)) showError(e); });
  return result;
}

// 오류 안내(index.html #error): 화면 위에 고정되고 8초 뒤나 닫기 단추로 사라진다. 새 오류는 앞 오류의 타이머를 이어받지 않는다.
let errorTimer = 0;
function hideError() {
  clearTimeout(errorTimer);
  document.getElementById('error').style.display = 'none';
}
document.getElementById('error-close').addEventListener('click', hideError);
document.getElementById('error-ok')?.addEventListener('click', hideError);
document.getElementById('error-copy')?.addEventListener('click', () => {
  navigator.clipboard?.writeText(document.getElementById('error-text').textContent).catch(() => {});
});
function showError(e) {
  console.error(e);
  document.getElementById('error-text').textContent = String(e && e.message ? e.message : e);
  document.getElementById('error').style.display = 'block';
  clearTimeout(errorTimer);
  errorTimer = setTimeout(hideError, 8000);
}

// 호스트가 저장을 확인한 뒤 알린다(macOS 다운로드 저장, iPad 저장 창). 알린 파일 바이트(크기·SHA-256)가 Studio가 만든 저장 바이트와
// 같고 그 뒤 문서가 바뀌지 않았을 때만 Studio가 미저장 표시·복구본을 지운다. 돌려주는 값: { matched, clean, reason }.
// id: 앱이 저장한 파일에 다시 쓸 수 있으면 그 번호(iPad 내보내기 선택기). 맞을 때 그 파일이 문서에 붙어 다음 ⌘S가 saveFile로 온다.
window.__hwpNotifySaved = async (name, size, sha256, id = null) => {
  const studio = await ready;
  const api = studio.element.contentWindow.rhwpStudio;
  if (!api || typeof api.notifySaved !== 'function') return { matched: false, clean: false, reason: 'no-studio' };
  const r = await api.notifySaved(name, { size, sha256 }, id == null ? null : fileHandle({ id, name }));
  return { matched: r.matched === true, clean: r.clean === true, reason: r.reason ?? null };
};

// id: 앱이 그 파일에 매긴 번호. iPad는 제자리로 연 파일과, 선택기로 저장한 뒤 다시 연 파일(복구)에 준다(샘플·사본은 저장 위치를 네이티브가 물음).
host.onLoadFile((name, bytes, id) =>
  run(async (s) => {
    if (id !== undefined) s.element.contentWindow.rhwpStudio?.files?.setNextHandle(fileHandle({ id, name }));
    try {
      await openHere(s, bytes, name);
    } finally {
      if (id !== undefined) reportFile(s, true); // 열기를 취소했거나 실패했으면 이 창은 그 파일의 창이 아니다
    }
    window.__hwpLoaded = name;
  }),
);

// 시작 화면에서 연 문서가 열리지 않으면 빈 새 문서가 아니라 시작 화면으로 돌아간다. 시간 초과(sdk/transport.js)면 늦게 열릴 수 있어 덮지 않는다.
async function openHere(s, bytes, name) {
  const wasEmpty = document.getElementById('empty')?.style.display === 'flex';
  try {
    await s.loadFile(bytes, name);
  } catch (e) {
    if (wasEmpty && !/^Request timeout: /.test(e?.message)) showEmpty(true);
    throw e;
  }
  showEmpty(false);
}

// 끌어다 놓은 문서: macOS는 그 파일 경로로 Finder 열기처럼 새 창에 연다. 경로가 없거나 iPad면 이 화면에 연다.
// 이 화면에 연 문서는 앱이 연 파일이 아니므로 웹 화면 재시작 복구 기준에서 뺀다.
function openDropped(file) {
  if (typeof host.openDroppedFile === 'function' && host.openDroppedFile(file) === true) return;
  return run(async (s) => {
    await openHere(s, new Uint8Array(await file.arrayBuffer()), file.name);
    host.documentClosed?.();
  });
}

// 문서 닫기 마무리: 빈 문서로 바뀐 뒤(미저장 확인 통과) 빈 새 문서를 보여 주지 않는다(2026-11-04 사용자 결정).
// macOS는 문서마다 창이 따로라 그 창을 닫고, 창이 하나인 iPad는 '열린 문서 없음' 화면(index.html #empty)을 띄운다.
function finishClose() {
  host.documentClosed?.();
  if (typeof host.closeWindow === 'function') host.closeWindow();
  else showEmpty(true);
}
// 시작 화면은 Studio 위를 덮으므로, Studio가 대화상자(암호 입력·문서 복구 등)를 띄우면 비켜난다.
// shortcut: Studio 대화상자의 공통 class(modal-overlay)에 기댄다, Studio가 대화상자 열림 이벤트를 주면 그것으로 바꾼다.
let dialogWatch = null;
const hasDialog = () => Boolean(window.__hwpStudio?.element.contentDocument?.querySelector('.modal-overlay'));
function showEmpty(on) {
  const empty = document.getElementById('empty');
  if (!empty) return;
  dialogWatch?.disconnect();
  empty.style.display = on ? 'flex' : 'none';
  if (!on) return;
  dialogWatch = new MutationObserver(() => { if (hasDialog()) showEmpty(false); });
  const body = window.__hwpStudio?.element.contentDocument?.body;
  if (body) dialogWatch.observe(body, { childList: true });
  document.getElementById('empty-new').focus(); // 숨은 빈 문서에 글자가 들어가지 않게 포커스를 옮긴다
  renderRecent().catch(showError);
}
document.getElementById('empty-new')?.addEventListener('click', () => run(async (s) => { await s.newDocument(); showEmpty(false); }));
// 열기: 앱이 파일 위치를 알도록 앱의 열기 창을 쓴다(macOS 열기 대화상자, iPad 파일 앱). 없으면 Studio 열기.
// 앱의 열기는 결과를 이 화면에 보내지 않을 수 있으므로(macOS는 빈 창을 다시 쓰거나 새 창) 시작 화면은 문서가 실제로 열릴 때 닫힌다(onLoadFile).
document.getElementById('empty-open')?.addEventListener('click', () => {
  if (typeof host.openDocument === 'function') return host.openDocument();
  run(async (s) => {
    const result = await s.commands.execute('file:open', undefined, { allowDialog: true });
    if (!result.ok && result.reason !== 'cancelled') showError(result.message || result.reason);
    else if (result.ok) showEmpty(false);
  });
});
// 시작 화면에 문서를 끌어다 놓아도 연다(Studio 화면에 놓은 것과 같다).
const emptyBox = document.getElementById('empty');
emptyBox?.addEventListener('dragover', (e) => { e.preventDefault(); emptyBox.classList.add('drop-target'); });
emptyBox?.addEventListener('dragleave', () => emptyBox.classList.remove('drop-target'));
emptyBox?.addEventListener('drop', (e) => {
  e.preventDefault();
  emptyBox.classList.remove('drop-target');
  const file = [...(e.dataTransfer?.files || [])].find((f) => /\.(hwp|hwpx|hml)$/i.test(f.name));
  if (file) openDropped(file)?.catch(() => {});
});

// 최근 문서(앱이 파일 위치를 기억한 것): 이름·위치·시각. 누르면 앱이 그 파일을 연다.
async function renderRecent() {
  const section = document.getElementById('empty-recent-section');
  const list = document.getElementById('empty-recent');
  const canList = typeof host.getRecentDocuments === 'function';
  if (!section || !list || !canList) return;
  const items = (await host.getRecentDocuments()) || [];
  section.hidden = items.length === 0;
  list.replaceChildren(...items.map((item) => {
    const li = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'recent-row';
    const kind = /\.hwp$/i.test(item.name) ? 'HWP' : 'HWPX';
    button.innerHTML = '<span class="badge"></span><span class="text"><span class="name"></span><span class="where"></span></span><span class="when"></span>';
    button.querySelector('.badge').textContent = kind;
    button.querySelector('.badge').classList.toggle('hwp', kind === 'HWP');
    button.querySelector('.name').textContent = item.name;
    button.querySelector('.where').textContent = item.where || '';
    button.querySelector('.when').textContent = item.when || '';
    button.addEventListener('click', () => host.openRecentDocument?.(item.id));
    li.append(button);
    return li;
  }));
}

// 저장하지 않은 변경 여부를 1초마다 확인해 바뀔 때만 앱에 알린다. Studio 명령 문맥(isDirty)은 문서를 다시 읽지 않아 가볍다
// (getDocumentState는 매번 문서 해시를 계산하므로 쓰지 않는다).
function followEdited(studio) {
  let last = null;
  let busy = false;
  setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      const edited = (await studio.commands.context()).isDirty === true;
      if (edited !== last) {
        last = edited;
        host.setEdited(edited);
      }
    } catch {
      // 문서를 바꾸는 중에는 문맥을 못 읽을 수 있다. 다음 확인에서 다시 본다.
    } finally {
      busy = false;
    }
  }, 1000);
}

host.onCommand((id) =>
  run(async (s) => {
    // 닫기는 명령이 바로 돌려주는 ok가 아니라 새 문서로 실제로 바뀐 뒤에만 끝난 것이다(미저장 확인 대기·취소·실패는 아님).
    // 그때만 호스트가 웹 화면 재시작 복구 기준을 지운다. 취소는 조용히, 실패는 오류로 알린다(run).
    if (id === 'file:close') {
      await s.newDocument();
      finishClose();
      return;
    }
    // 메뉴 명령(환경 설정 등)은 편집 화면에서 실행한다. 시작 화면이 대화상자를 가리지 않게 먼저 닫는다.
    // 열기는 문서가 실제로 열릴 때 닫히므로(onLoadFile) 취소하면 시작 화면이 남는다.
    if (id !== 'file:open') showEmpty(false);
    const result = await s.commands.execute(id, undefined, { allowDialog: true });
    if (!result.ok && result.reason !== 'cancelled') showError(result.message || result.reason);
  }),
);

// 창 제목·iPad의 현재 문서 이름은 Studio가 실제로 띄운 문서의 제목을 따른다(rhwp-studio ui/document-title.ts:
// '<파일 이름> - rhwp-studio', 문서가 없으면 'rhwp-studio'). Studio 안에서 연 문서·복구본·다른 이름 저장, 열기 요청이
// 시간 초과된 뒤 늦게 열린 문서도 맞게 반영된다.
function followStudioTitle(doc) {
  let last = null;
  const update = () => {
    const name = doc.title.replace(/ - rhwp-studio$/, '');
    if (!name || name === 'rhwp-studio' || name === last) return;
    last = name;
    host.setTitle(`${name} — 한글 문서 편집기`, name);
  };
  new MutationObserver(update).observe(doc.head, { childList: true, subtree: true, characterData: true });
  update();
}

// 앱에 넣은 한컴 글꼴을 Studio의 호스트 글꼴 공급자로 넘긴다(화면 표시용).
// 공급자는 Studio와 같은 realm에서 등록해야 하고 bytes는 그 realm의 ArrayBuffer여야 하므로 iframe의 fetch로 읽는다.
async function supplyHancomFonts(frame) {
  const res = await fetch('hancom-fonts/manifest.json');
  if (!res.ok) return; // 글꼴을 넣지 않은 빌드
  const { revision, faces } = await res.json();
  const byId = new Map(faces.map((f) => [f.id, f]));
  const base = new URL('hancom-fonts/', location.href);
  await frame.rhwpStudio.fonts.setProvider({
    async getSnapshot() {
      return { revision, faces: faces.map(({ file, faceIndex, ...face }) => face) };
    },
    async readFace(id, rev, signal) {
      const f = byId.get(id);
      if (!f || rev !== revision) throw new Error(`알 수 없는 글꼴: ${id}`);
      const r = await frame.fetch(new URL(encodeURIComponent(f.file), base), { signal });
      if (!r.ok) throw new Error(`글꼴 읽기 실패: ${f.file} (${r.status})`);
      return { bytes: await r.arrayBuffer(), faceIndex: f.faceIndex };
    },
    subscribe() {
      return () => {};
    },
  });
}
