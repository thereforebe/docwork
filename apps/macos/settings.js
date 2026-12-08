// 설정 창 화면(settings.html). 값은 settings-preload.cjs의 window.hwpSettings로 메인 프로세스에 묻고 바로 저장한다.
'use strict';
(async () => {
  const api = window.hwpSettings;
  const $ = (id) => document.getElementById(id);
  const docButtons = [$('editor-options'), $('diagnostics')];

  async function refresh() {
    const { settings, hasDocument } = await api.get();
    for (const radio of document.querySelectorAll('input[name=startup]')) radio.checked = radio.value === settings.startup;
    $('recent').value = String(settings.recentLimit);
    // 편집기 환경 설정·진단은 열린 문서 창의 편집기에서 실행한다. 문서 창이 없으면 누를 수 없다.
    for (const b of docButtons) b.disabled = !hasDocument;
    $('editor-note').textContent = hasDocument
      ? '편집에 관한 설정은 편집기의 환경 설정에 있습니다.'
      : '문서 창을 연 뒤 쓸 수 있습니다. 편집에 관한 설정은 편집기의 환경 설정에 있습니다.';
  }

  for (const radio of document.querySelectorAll('input[name=startup]')) {
    radio.addEventListener('change', () => api.set({ startup: radio.value }));
  }
  $('recent').addEventListener('change', () => api.set({ recentLimit: Number($('recent').value) }));
  $('clear-recent').addEventListener('click', () => api.clearRecent());
  $('editor-options').addEventListener('click', () => api.openEditorOptions());
  $('diagnostics').addEventListener('click', () => api.runDiagnostics());
  window.addEventListener('focus', () => refresh().catch(() => {}));
  await refresh();
})();
