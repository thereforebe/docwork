// 문서 작성 시험의 내용과 입력 단계. Mac 앱(compose-check.cjs)과 NAS 웹앱(nas-compose-check.cjs)이 같이 쓴다.
// 내용은 iPad 작성 시험(checks/ipad-ui/EditorUITests.swift composeChapters)과 같다.
// 입력은 CDP로 보낸다: 한글은 음절마다 조합(imeSetComposition) 뒤 확정(insertText), 서식·쪽 나누기·각주·표는 한/글 단축키,
// 각주 닫기·표 격자는 마우스로 누른다. 쪽 수는 Studio 상태 표시줄로 읽는다.
'use strict';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const NOTE = '이 문서는 조판 시험을 위해 만든 가상의 계획이며 실제 기관·법령의 해석과 관계없음.';
const TABLES = [
  [['구분', '2023년', '2024년', '2025년', '2026년'], ['파일 자료', '221', '248', '281', '316'], ['오픈 API', '47', '61', '78', '96'], ['합계', '268', '309', '359', '412']],
  [['과제', '2027년', '2028년', '2029년', '담당'], ['자료 개방 확대', '480종', '540종', '600종', '정보통신'], ['품질 점검', '분기 1회', '분기 1회', '상시', '정보통신'], ['활용 교육', '4회', '4회', '6회', '일자리']],
  [['구분', '2027년', '2028년', '2029년', '계'], ['개방 시스템 고도화', '180', '150', '120', '450'], ['품질 관리', '90', '100', '110', '300'], ['활용 지원', '130', '180', '200', '510']],
];
// 'h:' 굵은 제목, 'p:' 문단, 'n:' 앞 문단 끝의 각주, 't:<번호>' 표, '|' 쪽 나누기
const CHAPTERS = [
  ['p:2027년 가람시 생활밀착형 공공데이터 개방 기본계획', 'p:2027. 1.', 'p:가람시 정보통신담당관', '|'],
  ['h:Ⅰ. 계획 개요', 'p:1. 수립 배경',
    'p:□ 시민 생활과 밀접한 행정정보를 누구나 쉽게 찾아 쓸 수 있도록 개방 범위를 넓히고 품질을 높일 필요가 있음',
    'p:○ 그동안 개방한 자료는 건수 위주로 늘어났으나 갱신 주기가 길고 형식이 제각각이어서 실제 활용으로 이어지지 못한 사례가 많았음',
    'p:○ 민간 서비스 개발자와 연구자는 실시간에 가까운 자료와 표준화된 형식을 요구하고 있음', 'p:2. 법적 근거',
    'p:□ 공공데이터의 제공 및 이용 활성화에 관한 법률 제7조 및 같은 법 시행령에 따른 기본계획의 지역 시행계획', 'n:' + NOTE,
    'p:□ 가람시 공공데이터 관리 조례 제5조(시행계획의 수립)', 'p:3. 계획 범위', 'p:○ 기간: 2027년 1월부터 2029년 12월까지(3개년)',
    'p:○ 대상: 본청, 직속기관, 사업소 및 출자·출연기관이 보유한 정형·비정형 자료', 'p:○ 내용: 개방 확대, 품질 관리, 활용 지원, 추진 체계 정비', '|'],
  ['h:Ⅱ. 현황 및 여건 분석', 'p:1. 개방 현황', 'p:□ 2026년 말 기준 개방 자료는 412종이며 이 가운데 오픈 API로 제공하는 자료는 96종임', 't:0',
    'p:2. 문제점', 'p:○ 갱신 주기가 1년 이상인 자료가 전체의 38%에 이르러 최신성이 떨어짐',
    'p:○ 같은 주제의 자료가 부서마다 다른 항목명과 단위를 써서 묶어 쓰기 어려움', 'p:○ 이용자 문의에 답하는 창구가 부서별로 흩어져 처리 기간이 평균 9일 걸림',
    'p:3. 여건 변화', 'p:○ 생성형 인공지능 확산으로 기계가 읽을 수 있는 고품질 자료의 수요가 빠르게 늘고 있음',
    'p:○ 인접 시군과 광역 단위의 공동 활용 요구가 커져 표준 항목 정비가 시급함', '|'],
  ['h:Ⅲ. 비전 및 추진 목표', 'p:□ 비전: 시민이 함께 만들고 함께 쓰는 열린 데이터 도시 가람', 'p:□ 목표',
    'p:○ 개방 자료 600종 달성(2029년), 오픈 API 비율 35% 이상', 'p:○ 갱신 주기 6개월 이내 자료 비율 80% 이상', 'p:○ 이용자 문의 처리 기간 3일 이내로 단축',
    'p:□ 추진 전략', 'p:가. 수요 중심 개방: 시민 제안과 이용 통계를 바탕으로 개방 우선순위를 정함',
    'p:나. 품질 우선 관리: 표준 항목과 갱신 일정을 정하고 분기마다 점검함', 'p:다. 활용 생태계 조성: 교육, 경진대회, 창업 지원을 하나로 묶어 운영함',
    'p:라. 협업 체계 강화: 부서 담당자와 민간 전문가가 함께하는 협의체를 둠', '|'],
  ['h:Ⅳ. 세부 추진과제', 'p:1. 생활밀착형 자료 개방 확대', 'p:가. 교통·안전 분야',
    'p:1) 시내버스 도착 정보와 공영주차장 주차 가능 대수를 1분 단위로 제공함', 'p:2) 어린이 보호구역, 보안등, 무인 단속 장비 위치를 지도 형식으로 묶어 개방함',
    'p:나. 복지·생활 분야', 'p:1) 경로당, 무더위 쉼터, 공공 와이파이 위치와 운영 시간을 통합 제공함',
    'p:2) 생활폐기물 배출 요일과 대형폐기물 수거 신청 현황을 동 단위로 개방함', 'p:2. 자료 품질 관리 강화', 'p:가. 표준 항목 적용',
    'p:1) 주소, 좌표, 날짜, 금액 항목은 공통 표준 형식으로 통일함', 'p:2) 항목 설명서와 변경 이력을 자료와 함께 내려받을 수 있게 함', 'p:나. 정기 점검',
    'p:1) 분기마다 누락, 중복, 형식 오류를 자동 검사하고 결과를 공개함', 'p:2) 점검 결과가 낮은 자료는 담당 부서와 개선 계획을 세워 다음 분기에 다시 확인함',
    'p:3. 활용 지원', 'p:가. 데이터 활용 교육을 연 4회 열고 초급과 실무 과정을 나누어 운영함', 'p:나. 공공데이터 활용 경진대회를 열어 우수 서비스의 사업화를 지원함',
    'p:다. 이용자 문의를 한 곳에서 접수하고 처리 상황을 누리집에 공개함', '|'],
  ['h:Ⅴ. 추진 일정', 'p:□ 연차별 추진 일정은 다음과 같음', 't:1', 'p:○ 과제별 세부 일정은 매년 1월 시행계획에서 확정함',
    'p:○ 일정이 늦어지는 과제는 반기 점검 회의에서 조정함', '|'],
  ['h:Ⅵ. 소요 예산', 'p:□ 총 사업비: 1,260백만 원(3개년, 시비)', 't:2', 'p:○ 단위: 백만 원, 연도별 예산은 재정 여건에 따라 조정될 수 있음',
    'p:○ 국비 공모 사업에 선정되면 시비 부담분을 줄이고 사업 범위를 넓힘', '|'],
  ['h:Ⅶ. 기대 효과 및 향후 계획', 'p:1. 기대 효과', 'p:○ 시민은 생활 정보를 한 곳에서 빠르게 확인하고 민간 서비스로도 쉽게 이용함',
    'p:○ 기업과 연구자는 표준화된 최신 자료로 서비스 개발 기간과 비용을 줄임', 'p:○ 행정은 자료 품질 점검 과정에서 업무 개선 과제를 찾아 정책 결정에 활용함',
    'p:2. 향후 계획', 'p:○ 2027년 2월: 부서별 개방 대상 자료 조사 및 우선순위 확정', 'p:○ 2027년 3월: 공공데이터 협의체 구성 및 첫 회의 개최',
    'p:○ 2027년 6월: 상반기 추진 실적 점검 및 하반기 계획 보완', '|'],
  ['h:붙임 1. 개방 대상 자료 목록(예시)', 'p:1) 시내버스 노선별 정류장 및 도착 정보', 'p:2) 공영주차장 위치 및 주차 가능 대수', 'p:3) 경로당 및 무더위 쉼터 운영 현황',
    'p:4) 생활폐기물 배출 일정 및 수거 구역', 'p:5) 공공 와이파이 설치 위치', 'p:6) 어린이 보호구역 및 보안등 위치', 'p:붙임 2. 공공데이터 협의체 운영 방안',
    'p:○ 구성: 위원장 1명을 포함한 15명 이내(공무원 5명, 민간 전문가 10명)', 'p:○ 기능: 개방 우선순위 심의, 품질 점검 결과 검토, 활용 지원 사업 자문',
    'p:○ 운영: 반기 1회 정기 회의, 필요하면 임시 회의를 엶', 'p:끝.'],
];
const KEYS = { Enter: 13, Tab: 9, ArrowUp: 38, ArrowDown: 40, End: 35 };
const MODIFIERS = { Alt: 1, Control: 2, Meta: 4, Shift: 8 };

/** dbg: 창의 webContents.debugger(붙인 것), studio: Studio 프레임(WebFrameMain)을 돌려주는 함수,
 *  inTable: 캐럿이 표 안인지 돌려주는 함수(호스트가 Studio 명령 문맥을 읽을 수 있을 때만, 없으면 표 점검은 결과 문서로만 본다). */
function composer(dbg, studio, inTable = null) {
  const inStudio = (js) => studio().executeJavaScript(js);
  const key = async (combo) => {
    const parts = combo.split('+'), k = parts.pop();
    const base = { key: k, code: k.length === 1 ? 'Key' + k.toUpperCase() : k, windowsVirtualKeyCode: KEYS[k] ?? k.toUpperCase().charCodeAt(0),
      modifiers: parts.reduce((m, p) => m | MODIFIERS[p], 0) };
    await dbg.sendCommand('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base });
    if (k.length === 1 && !base.modifiers) await dbg.sendCommand('Input.dispatchKeyEvent', { type: 'char', ...base, text: k });
    await dbg.sendCommand('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
    await wait(60);
  };
  const type = async (text) => {
    for (const run of text.match(/[가-힣]|[^가-힣]+/g) ?? []) {
      if (/[가-힣]/.test(run)) await dbg.sendCommand('Input.imeSetComposition', { text: run, selectionStart: 1, selectionEnd: 1 });
      await dbg.sendCommand('Input.insertText', { text: run });
    }
    await wait(30);
  };
  // Studio 프레임 안 요소의 가운데를 창 좌표로 바꿔 누른다(프레임이 겹쳐 있으면 바깥 프레임 위치를 더한다).
  const click = async (selector) => {
    const at = await inStudio(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(selector)})].find((x) => x.getClientRects().length);
      if (!e) return null; const r = e.getBoundingClientRect(); let x = r.x + r.width / 2, y = r.y + r.height / 2;
      for (let w = window; w.frameElement; w = w.parent) { const f = w.frameElement.getBoundingClientRect(); x += f.x; y += f.y; }
      return { x, y }; })()`);
    if (!at) return false;
    await dbg.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', ...at }); // 표 격자는 마우스가 올라간 칸을 고른다
    await dbg.sendCommand('Input.dispatchMouseEvent', { type: 'mousePressed', ...at, button: 'left', clickCount: 1 });
    await dbg.sendCommand('Input.dispatchMouseEvent', { type: 'mouseReleased', ...at, button: 'left', clickCount: 1 });
    await wait(300);
    return true;
  };
  const pages = () => inStudio(`Number(document.getElementById('sb-page').textContent.match(/\\/\\s*(\\d+)/)[1])`);
  // 편집기가 다른 페이지 안의 프레임이면(NAS 웹앱) 바깥 프레임에도 초점을 줘야 키가 편집기로 간다.
  const focus = () => inStudio(`(() => { for (let w = window; w.frameElement; w = w.parent) w.frameElement.focus();
    document.querySelector('textarea, [contenteditable="true"]').focus(); return true; })()`);

  /** 내용 전체를 쓴다. 실패한 단계 설명을 돌려준다(없으면 빈 배열). */
  async function compose() {
    const failed = [];
    await focus();
    for (const [number, chapter] of CHAPTERS.entries()) {
      process.stderr.write(`작성: 장 ${number + 1}/${CHAPTERS.length}, ${await pages()}쪽\n`);
      for (const [index, block] of chapter.entries()) {
        const [kind, text] = block === '|' ? ['|', ''] : [block.slice(0, block.indexOf(':')), block.slice(block.indexOf(':') + 1)];
        if (kind === 'h') {
          await key('Meta+b'); await type(text); await key('Enter'); await key('Meta+b');
        } else if (kind === 'p') {
          await type(text);
          if (!(chapter[index + 1] ?? '').startsWith('n:')) await key('Enter');
        } else if (kind === 'n') {
          await key('Meta+n'); await key('n'); await wait(500);
          await type(text);
          if (!await click('button[data-cmd="insert:note-close"]')) failed.push('각주 닫기 단추 없음');
          await wait(500);
          await key('Control+End'); await key('Enter');
        } else if (kind === 't') {
          const rows = TABLES[Number(text)];
          await key('Enter'); await key('ArrowUp');
          await key('Meta+n'); await key('t'); await wait(500);
          if (!await click(`[data-row="${rows.length - 1}"][data-col="${rows[0].length - 1}"]`)) { failed.push(`표 ${text}: 격자 칸 없음`); continue; }
          await wait(800);
          if (inTable && !await inTable()) failed.push(`표 ${text}: 만든 뒤 캐럿이 표 밖`);
          const cells = rows.flat();
          for (const [i, value] of cells.entries()) { await type(value); if (i < cells.length - 1) await key('Tab'); }
          // 표 아래에는 처음에 넣은 빈 문단이 있다. 문서 끝(Ctrl+End)으로 그 문단에 간다.
          await key('Control+End');
          if (inTable && await inTable()) failed.push(`표 ${text}: Ctrl+End 뒤에도 표 안`);
        } else {
          const before = await pages();
          await key('Meta+j'); await wait(300);
          if (await pages() <= before) failed.push(`쪽 나누기 ⌘J가 듣지 않음(${before}쪽)`);
        }
      }
    }
    await wait(1000);
    return failed;
  }
  return { compose, key, type, focus, pages };
}

/** 다시 연 문서의 HWPX section XML과 문단마다의 글(hwpxTexts 기본값: 안에 든 각주·표 칸 문단 글은 따로)로 작성 결과를 본다. */
function verify(xml, paras) {
  const expected = CHAPTERS.flat().filter((b) => /^[hp]:/.test(b)).map((b) => b.slice(2));
  const out = {};
  // 빠진 문단은 앞 여덟 글자가 같은 문단(있으면)과 함께 남긴다.
  out.missing = expected.filter((t) => !paras.some((p) => p.includes(t)))
    .map((t) => ({ want: t.slice(0, 30), got: paras.find((p) => p.includes(t.slice(0, 8)))?.slice(0, 40) ?? null }));
  const at = (t) => paras.findIndex((p) => p.includes(t));
  out.order = at('2027년 가람시') >= 0 && at('2027년 가람시') < at('끝.');
  out.tables = (xml.match(/<hp:tbl\b/g) ?? []).length;
  // 같은 값이 두 칸에 있으면 문단도 둘이어야 한다. shortcut: 칸 위치는 보지 않음, 칸이 바뀌는 결함이 나오면 행·열로 맞춘다.
  const count = (list, t) => list.filter((x) => x === t).length;
  const cells = TABLES.flat(2);
  out.tableCells = [...new Set(cells)].filter((t) => count(paras, t) < count(cells, t)).slice(0, 5);
  out.footnote = /<hp:footNote\b/.test(xml) && paras.some((p) => p.includes(NOTE.slice(0, 20)));
  out.ok = out.missing.length === 0 && out.order && out.tables === 3 && out.tableCells.length === 0 && out.footnote;
  return out;
}

module.exports = { composer, verify, NOTE };
