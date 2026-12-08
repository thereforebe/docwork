// Studio iframe(/studio/)과 인쇄 화면(/studio/print.html)에 문서 시작 시 주입한다.
// WebKit에서 Studio의 열기·저장·인쇄는 파일 선택·다운로드·window.print로 동작해 앱의 문서 관리를 우회하므로 네이티브로 돌린다.
(() => {
  if (!location.pathname.startsWith('/studio/')) return;
  const post = (msg) => window.webkit.messageHandlers.hwp.postMessage(msg);

  // CSP 위반은 네이티브 진단 오류(webErrors)로 남긴다(문서마다 20건까지).
  let violations = 0;
  window.addEventListener('securitypolicyviolation', (e) => {
    if (violations++ < 20) post({ type: 'log', level: 'error', message: `CSP ${e.effectiveDirective} ${e.blockedURI}` });
  });

  // 인쇄·PDF: 인쇄 화면(print.html)은 쪽 SVG가 든 문서 HTML을 넘기고 네이티브가 쪽마다 PDF로 만든다(PrintPDF.swift).
  // Studio 화면의 window.print는 네이티브가 PDF로 저장 명령을 다시 부른다.
  if (location.pathname.endsWith('/print.html')) {
    window.print = () => post({ type: 'request-print', html: document.documentElement.outerHTML, title: document.title });
    return;
  }
  window.print = () => post({ type: 'request-print' });

  // 열기: Studio의 문서 열기 입력(#file-input)만 네이티브 문서 선택기로 돌린다. 다른 파일 입력(상용구 가져오기 등)은
  // WKWebView 기본 파일 선택기를 쓴다.
  const isDocumentInput = (input) => input.type === 'file' && input.id === 'file-input';
  const click = HTMLInputElement.prototype.click;
  HTMLInputElement.prototype.click = function () {
    if (isDocumentInput(this)) return post({ type: 'request-open' });
    return click.call(this);
  };
  if (HTMLInputElement.prototype.showPicker) {
    const showPicker = HTMLInputElement.prototype.showPicker;
    HTMLInputElement.prototype.showPicker = function () {
      if (isDocumentInput(this)) return post({ type: 'request-open' });
      return showPicker.call(this);
    };
  }

  // 단축키: Studio보다 먼저(캡처 단계) 받아 네이티브로 보낸다. 실행 취소 등 편집 키는 Studio에 맡긴다.
  // 네이티브 UIKeyCommand도 같은 키를 받을 수 있어 네이티브에서 중복을 거른다(시제품에서 어느 쪽이 받는지 기록).
  // e.key는 한글 자판에서 'ㅐ' 등으로 바뀌므로 물리 키(e.code)로 판별한다.
  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey) return;
    let action;
    if (e.altKey && !e.metaKey && !e.shiftKey) action = { KeyO: 'open', KeyS: 'save', KeyV: 'save-as', KeyP: 'print' }[e.code];
    if (e.metaKey && !e.altKey && !e.shiftKey) action = { KeyS: 'save', KeyP: 'print' }[e.code];
    if (!action) return;
    e.preventDefault(); e.stopImmediatePropagation();
    post({ type: 'shortcut', action });
  }, true);

  // 입력 모양 기록(최근 60건): [종류, 키 이름 또는 inputType, data 글자 수, 입력 요소 글자 수(채움 제외), 시각 ms].
  // 글자 내용은 남기지 않으므로 기본 진단에도 넣는다(iPadOS 27.2 실기기 ⌘Z 뒤 자판이 글자를 다시 보내는지 확인, 2026-10-25).
  const shape = (window.__hwpInputShape = []);
  // 하드웨어 키보드 한글은 조합 이벤트를 쓸 수 있어 composition*과 keydown의 229(조합 중)도 남긴다.
  for (const type of ['keydown', 'beforeinput', 'input', 'compositionstart', 'compositionend']) {
    window.addEventListener(type, (e) => {
      const name = type === 'keydown'
        ? (e.key.length > 1 || e.metaKey ? (e.metaKey ? '⌘' : '') + e.key : 'char') + (e.isComposing || e.keyCode === 229 ? ':229' : '')
        : e.inputType ?? '';
      shape.push([type, name, (e.data ?? '').length, (e.target?.textContent ?? '').replace(/[\u2002\n]/g, '').length,
        Math.round(performance.now())]);
      if (shape.length > 60) shape.splice(0, shape.length - 60);
    }, true);
  }

  // 입력 이벤트 기록(최근 120건): [종류, key, inputType, data, 입력 요소 글자]. 입력 원문이 담기므로 진단 시험
  // (-HWPDiagText)에서만 켠다. 네이티브가 그 실행에서만 window.__hwpDiagText를 이 스크립트보다 먼저 주입한다.
  if (window.__hwpDiagText === true) {
    const events = (window.__hwpInputEvents = []);
    const record = (entry) => {
      events.push(entry);
      if (events.length > 120) events.splice(0, events.length - 120);
    };
    for (const type of ['keydown', 'keyup', 'beforeinput', 'input', 'compositionstart', 'compositionend']) {
      window.addEventListener(type, (e) => record([type, e.key ?? '', e.inputType ?? '', e.data ?? '', e.target?.textContent ?? '']), true);
      // 버블 단계: Studio가 기본 동작을 막았는지
      window.addEventListener(type, (e) => { if (e.defaultPrevented) record([type + ':prevented', e.key ?? '', e.inputType ?? '']); });
    }
  }

  // 입력 지연 계측(진단용, 최근 200건): 대기 = 이벤트 생성→처리 시작, 처리 = Studio input 처리기,
  // 화면 = 이벤트 생성→두 프레임 뒤(그린 결과가 화면에 나간 뒤).
  const latency = (window.__hwpInputLatency = { wait: [], handler: [], paint: [] });
  let start = 0, begin = 0;
  window.addEventListener('input', (e) => { start = e.timeStamp; begin = performance.now(); }, true);
  window.addEventListener('input', () => {
    const s = start, wait = begin - s, handler = performance.now() - begin;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      for (const [k, v] of [['wait', wait], ['handler', handler], ['paint', performance.now() - s]]) {
        latency[k].push(Math.round(v));
        if (latency[k].length > 200) latency[k].shift();
      }
    }));
  });
})();
