// 연구논문 선별표와 공공통계 근거표: 왼쪽 패널 목록과 탭 본문을 그린다. 외부 텍스트는 textContent로만 넣는다.

import {shortTime} from './ui-helpers.mjs';

export type ResearchView = {kind: 'papers'; id: number; name: string} | {kind: 'stats'; ids: number[]; name: string}
  | {kind: 'rnd'; q: string; field: string; year: string; name: string} | {kind: 'bills'; q: string; age: string; name: string}
  | {kind: 'budget'; year: string; office: string; q: string; name: string};
type Deps = {
  json: (url: string, options?: RequestInit) => Promise<any>;
  run: (work: () => Promise<void>, label: string) => () => Promise<void>;
  message: (text: string, error?: boolean) => void;
  openView: (view: ResearchView) => Promise<void>;
  closeViews: (match: (view: ResearchView) => boolean) => Promise<void>;
};
type Paper = Record<string, string> & {id: number};

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = '') => {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
};
const field = <T extends HTMLElement>(label: string, control: T) => {
  const wrap = el('label', label, 'field');
  wrap.append(control);
  return wrap;
};
const input = (value = '', placeholder = '', type = 'text') => {
  const node = el('input');
  node.type = type; node.value = value; node.placeholder = placeholder;
  return node;
};
const select = (options: [string, string][], value = '') => {
  const node = el('select');
  for (const [key, label] of options) node.append(new Option(label, key, false, key === value));
  return node;
};
const post = (body: unknown, method = 'POST'): RequestInit => ({method, headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
const DECISIONS: [string, string][] = [['include', '포함'], ['maybe', '보류'], ['exclude', '제외']];
const STAGES: [string, string][] = [['초록검토', '초록 검토'], ['원문검토', '원문 검토'], ['완료', '완료']];
const copyText = (text: string) => navigator.clipboard.writeText(text).then(() => deps.message('출처 문구를 복사했습니다'), () => deps.message('복사하지 못했습니다. 문구를 직접 선택해 복사하세요', true));
// 외부 연결 실패로 보관해 둔 응답을 다시 쓴 경우(서버 stale) 결과 안내 뒤에 붙인다.
const STALE_NOTE = ' · 일부는 연결 실패로 이전에 저장한 결과입니다';
const EXTRACT: [string, string][] = [['country', '국가'], ['population', '연구대상'], ['design', '설계'], ['outcome', '결과'], ['limitation', '한계']];

let deps: Deps;
const saves = new Set<Promise<void>>();
/** 논문 카드가 보낸 저장이 모두 끝날 때까지 기다린다. 로그아웃하거나 표를 다시 그리기 전에 부른다. */
export async function papersSaved() {while (saves.size) await Promise.all(saves);}
let kciEnabled = false;

/** 시험용: DOM 없이 카드만 그릴 때 의존성을 넣는다. */
export function useResearchDeps(options: Deps) {
  deps = options;
}

export function setupResearch(options: Deps) {
  window.addEventListener('beforeunload', event => {if (saves.size) {event.preventDefault(); event.returnValue = '';}});
  deps = options;
  const value = (id: string) => (document.getElementById(id) as HTMLInputElement | HTMLSelectElement).value.trim();
  (document.getElementById('budget-year') as HTMLInputElement).value = String(new Date().getFullYear());
  document.getElementById('rnd-form')!.onsubmit = event => {
    event.preventDefault();
    const view = {kind: 'rnd' as const, q: value('rnd-query'), field: value('rnd-field'), year: value('rnd-year'), name: `R&D · ${value('rnd-query')}`};
    void deps.run(() => deps.openView(view), '과제 검색 중')();
  };
  document.getElementById('bill-form')!.onsubmit = event => {
    event.preventDefault();
    const view = {kind: 'bills' as const, q: value('bill-query'), age: value('bill-age'), name: `의안 · ${value('bill-query')}`};
    void deps.run(() => deps.openView(view), '의안 검색 중')();
  };
  document.getElementById('bill-refresh')!.onclick = deps.run(async () => {
    const result = await deps.json('/api/bills/watch/refresh', {method: 'POST'});
    await listWatched();
    deps.message(`관심 의안 ${result.checked}건 확인 · 상태 변경 ${result.changed}건${result.failed ? ` · 연결 실패 ${result.failed}건(이전 상태 유지)` : ''}`, !!result.failed);
  }, '의안 상태 확인 중');
  document.getElementById('budget-form')!.onsubmit = event => {
    event.preventDefault();
    const view = {kind: 'budget' as const, year: value('budget-year'), office: value('budget-office'), q: value('budget-query'),
      name: `예산 · ${value('budget-year')} ${value('budget-office')}${value('budget-query') ? ' · ' + value('budget-query') : ''}`};
    void deps.run(() => deps.openView(view), '예산 조회 중')();
  };
  document.getElementById('project-form')!.onsubmit = event => {
    event.preventDefault();
    const name = (document.getElementById('project-name') as HTMLInputElement);
    void deps.run(async () => {
      const project = await deps.json('/api/papers/projects', post({name: name.value}));
      name.value = '';
      await listProjects();
      await deps.openView({kind: 'papers', id: project.id, name: project.name});
    }, '프로젝트 만드는 중')();
  };
  document.getElementById('stat-form')!.onsubmit = event => {
    event.preventDefault();
    const form = event.target as HTMLFormElement;
    const data: Record<string, string> = {};
    new FormData(form).forEach((value, key) => {data[key] = String(value);});
    void deps.run(async () => {
      await deps.json('/api/stats/tables', post({...data, periods: Number(data.periods)}));
      form.reset();
      await listTables();
      deps.message('통계표 등록 완료');
    }, '통계표 등록 중')();
  };
  document.getElementById('stat-evidence')!.onclick = deps.run(async () => {
    const checked = Array.from(document.querySelectorAll<HTMLInputElement>('#stat-list input:checked'));
    if (!checked.length) throw new Error('근거표에 넣을 통계표를 고르세요');
    const ids = checked.map(box => Number(box.value));
    await deps.openView({kind: 'stats', ids, name: `근거표 · ${checked.map(box => box.dataset.name).join(', ')}`.slice(0, 60)});
  }, '근거표 만드는 중');
}

export async function initResearch(session: {kci: boolean; stats: boolean}) {
  kciEnabled = session.kci;
  await listWatched();
  await listProjects();
  if (session.stats) await listTables();
}

async function listProjects() {
  const list = document.getElementById('project-list')!;
  list.replaceChildren();
  for (const project of await deps.json('/api/papers/projects')) {
    const button = el('button', '', 'result');
    button.append(el('strong', project.name), el('small', `${project.total}건 · 포함 ${project.included ?? 0}건`));
    button.onclick = deps.run(() => deps.openView({kind: 'papers', id: project.id, name: project.name}), '선별표 여는 중');
    const remove = el('button', '삭제', 'remove');
    remove.type = 'button';
    remove.setAttribute('aria-label', `${project.name} 삭제`);
    remove.onclick = deps.run(async () => {
      if (!confirm(`'${project.name}' 프로젝트와 논문 ${project.total}건의 판정·추출 기록을 삭제할까요? 되돌릴 수 없습니다.`)) return;
      await deps.json(`/api/papers/projects/${project.id}`, {method: 'DELETE'});
      await deps.closeViews(view => view.kind === 'papers' && view.id === project.id);
      await listProjects();
      deps.message(`'${project.name}' 프로젝트를 삭제했습니다`);
    }, '삭제 중');
    const row = el('div', '', 'list-row');
    row.append(button, remove);
    list.append(row);
  }
}

async function listTables() {
  const list = document.getElementById('stat-list')!;
  list.replaceChildren();
  for (const table of await deps.json('/api/stats/tables')) {
    const box = el('input');
    box.type = 'checkbox'; box.value = String(table.id); box.dataset.name = table.name;
    const row = el('label', '', 'stat-item');
    row.append(box, el('span', table.name), el('small', `${table.org_name || table.org_id} · ${table.tbl_id}${table.obj !== 'ALL' || table.itm !== 'ALL' ? ` · 분류 ${table.obj} · 항목 ${table.itm}` : ''} · 최근 ${table.periods}개 ${({Y: '년', H: '반기', Q: '분기', M: '월'} as Record<string, string>)[table.prd_se]}`));
    const remove = el('button', '삭제', 'remove');
    remove.type = 'button';
    remove.setAttribute('aria-label', `${table.name} 삭제`);
    remove.onclick = deps.run(async () => {
      if (!confirm(`'${table.name}' 통계표 등록을 삭제할까요?`)) return;
      await deps.json(`/api/stats/tables/${table.id}`, {method: 'DELETE'});
      await deps.closeViews(view => view.kind === 'stats' && view.ids.includes(table.id));
      await listTables();
      deps.message(`'${table.name}' 통계표 등록을 삭제했습니다`);
    }, '삭제 중');
    const wrap = el('div', '', 'list-row');
    wrap.append(row, remove);
    list.append(wrap);
  }
}

export async function renderView(pane: HTMLElement, view: ResearchView) {
  if (view.kind === 'rnd') return renderRnd(pane, view);
  if (view.kind === 'bills') return renderBills(pane, view);
  if (view.kind === 'budget') return renderBudget(pane, view);
  if (view.kind === 'papers') await renderPapers(pane, view.id);
  else await renderStats(pane, view.ids);
}

async function renderPapers(pane: HTMLElement, id: number, filters = {decision: '*', stage: ''}) {
  await papersSaved();  // 저장 중인 값을 옛 값으로 다시 그리지 않게 한다
  const query = new URLSearchParams();
  if (filters.decision !== '*') query.set('decision', filters.decision);
  if (filters.stage) query.set('stage', filters.stage);
  const data = await deps.json(`/api/papers/projects/${id}?${query}`);
  const view = el('article', '', 'research-view');
  const head = el('div', '', 'research-head');
  head.append(el('h2', data.project.name));
  const source = select([['pubmed', 'PubMed'], ...(kciEnabled ? [['kci', 'KCI'] as [string, string]] : [])]);
  const kciField = select([['title', '제목'], ['keyword', '키워드'], ['abstract', '초록']]);
  const search = input(data.project.query, 'PubMed: ("physician-scientist" OR MD-PhD) AND training');
  const limit = input('100', '', 'number');
  limit.min = '1'; limit.max = '200';
  const fieldWrap = field('KCI 검색 필드', kciField);
  fieldWrap.hidden = true;
  source.onchange = () => {fieldWrap.hidden = source.value !== 'kci'; limit.max = source.value === 'kci' ? '100' : '200';};
  const form = el('form', '', 'import-form');
  const submit = el('button', '가져오기');
  form.append(field('출처', source), fieldWrap, field('검색식', search), field('건수', limit), submit);
  form.onsubmit = event => {
    event.preventDefault();
    void deps.run(async () => {
      const result = await deps.json(`/api/papers/projects/${id}/import`, post({source: source.value, query: search.value, field: kciField.value, max: Number(limit.value)}));
      await renderPapers(pane, id, filters);
      await listProjects();
      deps.message(`검색 ${result.found}건 · 추가 ${result.added}건 · 중복 ${result.duplicates}건${result.stale ? STALE_NOTE : ''}`, !!result.stale);
    }, '논문 가져오는 중')();
  };
  const counts = data.counts as Record<string, number>;
  let total = Object.values(counts).reduce((a, b) => a + b, 0);
  const decision = select([['*', ''], ['', ''], ...DECISIONS], filters.decision);
  const labels: Record<string, string> = {'*': '전체', '': '미판정', ...Object.fromEntries(DECISIONS)};
  const label = () => {for (const option of Array.from(decision.options)) option.text = `${labels[option.value]} ${option.value === '*' ? total : counts[option.value] ?? 0}`;};
  label();
  const recount = (from: string, to: string) => {
    counts[from] = (counts[from] ?? 1) - 1;
    if (to === '__deleted') total -= 1; else counts[to] = (counts[to] ?? 0) + 1;
    label();
  };
  const stage = select([['', '모든 단계'], ...STAGES], filters.stage);
  const rerender = deps.run(() => renderPapers(pane, id, {decision: decision.value, stage: stage.value}), '거르는 중');
  decision.onchange = rerender; stage.onchange = rerender;
  const exportLink = el('a', 'CSV 내려받기', 'button-link');
  exportLink.href = `/api/papers/projects/${id}/export.csv`;
  const bar = el('div', '', 'filter-bar');
  const enrich = el('button', 'OpenAlex로 보강');
  enrich.type = 'button';
  enrich.title = 'DOI가 있는 논문의 피인용 수·오픈액세스·저자 국가를 채웁니다(국가 칸은 비어 있을 때만)';
  enrich.onclick = deps.run(async () => {
    const result = await deps.json(`/api/papers/projects/${id}/enrich`, {method: 'POST'});
    await renderPapers(pane, id, filters);
    deps.message(`DOI ${result.with_doi}건 중 ${result.matched}건 보강${result.stale ? STALE_NOTE : ''}`, !!result.stale);
  }, 'OpenAlex 보강 중');
  bar.append(field('판정', decision), field('단계', stage), enrich, exportLink);
  head.append(form, bar);
  const list = el('div', '', 'paper-list');
  if (!data.papers.length) list.append(el('p', total ? '조건에 맞는 논문이 없습니다' : '검색식을 입력하고 가져오기를 누르세요', 'empty'));
  for (const paper of data.papers as Paper[]) list.append(paperCard(paper, recount));
  view.append(head, list);
  pane.replaceChildren(view);
}

export function paperCard(paper: Paper, recount: (from: string, to: string) => void) {
  const card = el('section', '', `paper decision-${paper.decision || 'none'}`);
  const title = link(paper.title, paper.url); title.className = 'paper-title';
  const meta = [paper.authors, paper.journal, paper.year, paper.source, paper.doi && `DOI ${paper.doi}`,
    paper.cited_by != null && paper.cited_by !== '' ? `피인용 ${paper.cited_by}` : '', paper.open_access,
    paper.author_countries && `저자국가 ${paper.author_countries}`].filter(Boolean).join(' · ');
  card.append(title, el('small', meta, 'paper-meta'));
  // 화면에는 서버가 저장을 확인한 값만 남기고, 실패하면 입력을 마지막 확정값으로 되돌린다. 저장은 차례로 보내 응답이 뒤바뀌지
  // 않게 한다. 그동안 편집을 잠그지 않는다: 잠그면 Tab으로 옮긴 칸에 친 글과 칸을 고친 뒤 바로 누른 단추를 잃는다.
  const buttons: HTMLButtonElement[] = [];
  const boxes: [string, HTMLInputElement][] = [];
  const show = (sent: Record<string, string>) => {
    card.className = `paper decision-${paper.decision || 'none'}`;
    for (const button of buttons) button.setAttribute('aria-pressed', String(button.value === paper.decision));
    if (stage.value === sent.stage) stage.value = STAGES.some(([key]) => key === paper.stage) ? paper.stage : STAGES[0][0];
    // 보낸 뒤 더 고친 칸은 그대로 둔다. 그 값은 다음 저장이 보낸다.
    for (const [key, box] of [['reason', reason] as [string, HTMLInputElement], ...boxes]) if (box.value === sent[key]) box.value = paper[key] ?? '';
  };
  let saving: Promise<void> = Promise.resolve();
  const save = (changes: Record<string, string>) => {
    const turn = saving = saving.then(async () => {
      const before = paper.decision;
      try {
        Object.assign(paper, await deps.json(`/api/papers/${paper.id}`, post(changes, 'PATCH')));
        if (before !== paper.decision) recount(before, paper.decision);
      } catch (error) {
        deps.message(error instanceof Error ? error.message : String(error), true);
      } finally {
        show(changes);
        saves.delete(turn);
      }
    });
    saves.add(turn);
  };
  const decisions = el('div', '', 'decisions');
  for (const [key, label] of DECISIONS) {
    const button = el('button', label);
    button.type = 'button'; button.value = key; button.setAttribute('aria-pressed', String(key === paper.decision));
    button.onclick = () => save({decision: paper.decision === key ? '' : key});
    buttons.push(button);
    decisions.append(button);
  }
  const stage = select(STAGES, paper.stage);
  stage.onchange = () => save({stage: stage.value});
  decisions.append(stage);
  const reason = input(paper.reason, '판정 사유');
  reason.onchange = () => save({reason: reason.value});
  decisions.append(reason);
  const extract = el('div', '', 'extract');
  for (const [key, label] of EXTRACT) {
    const box = input(paper[key], label);
    box.onchange = () => save({[key]: box.value});
    boxes.push([key, box]);
    extract.append(field(label, box));
  }
  const remove = el('button', '목록에서 삭제', 'remove');
  remove.type = 'button';
  remove.onclick = deps.run(async () => {
    if (!confirm('이 논문과 판정·추출 기록을 선별표에서 삭제할까요? 다시 가져오면 새로 들어갑니다.')) return;
    await saving;
    await deps.json(`/api/papers/${paper.id}`, {method: 'DELETE'});
    recount(paper.decision, '__deleted');
    card.remove();
    deps.message('논문을 선별표에서 삭제했습니다');
  }, '삭제 중');
  decisions.append(remove);
  card.append(decisions, extract);
  if (paper.abstract) {
    const details = el('details');
    details.append(el('summary', '초록'), el('p', paper.abstract, 'abstract'));
    card.append(details);
  }
  return card;
}

async function renderStats(pane: HTMLElement, ids: number[]) {
  const data = await deps.json(`/api/stats/evidence?ids=${ids.join(',')}`);
  const view = el('article', '', 'research-view');
  const head = el('div', '', 'research-head');
  head.append(el('h2', '근거표'));
  const sources = el('div', '', 'sources');
  for (const line of data.sources) sources.append(el('p', line));
  const copy = el('button', '출처 문구 복사');
  copy.onclick = () => void copyText(data.sources.join('\n'));
  const checks = el('ul', '', 'checks');
  for (const check of data.checks) checks.append(el('li', check));
  const periods = [...new Set((data.rows as Record<string, string>[]).map(row => row.period))].sort().reverse();
  const period = select([['', '모든 시점'], ...periods.map(p => [p, p] as [string, string])]);
  const item = input('', '분류·항목 거르기');
  const exportLink = el('a', 'CSV 내려받기', 'button-link');
  exportLink.href = `/api/stats/evidence.csv?ids=${ids.join(',')}`;
  const bar = el('div', '', 'filter-bar');
  bar.append(field('시점', period), field('거르기', item), exportLink);
  head.append(el('h3', '비교 전 확인'), checks, el('h3', '출처'), sources, copy, bar);
  const table = el('table', '', 'evidence');
  const draw = () => {
    table.replaceChildren();
    const header = el('tr');
    for (const name of ['통계표', '분류', '항목', '단위', '시점', '값', '최종수정']) header.append(el('th', name));
    table.append(header);
    const needle = item.value.trim();
    for (const row of data.rows as Record<string, string>[]) {
      if ((period.value && row.period !== period.value) || (needle && !`${row.classification} ${row.item}`.includes(needle))) continue;
      const tr = el('tr');
      for (const key of ['table', 'classification', 'item', 'unit', 'period', 'value', 'updated']) tr.append(el('td', row[key], key === 'value' ? 'number' : ''));
      table.append(tr);
    }
  };
  period.onchange = draw; item.oninput = draw;
  draw();
  view.append(head, table);
  pane.replaceChildren(view);
}

const link = (text: string, href: string) => {
  const node = el('a', text);
  if (/^https?:\/\//.test(href)) {node.href = href; node.target = '_blank'; node.rel = 'noopener noreferrer';}
  return node;
};
const won = (value: unknown) => Number(value || 0).toLocaleString('ko-KR');
const query = (params: Record<string, string>) => new URLSearchParams(params).toString();

async function renderRnd(pane: HTMLElement, view: Extract<ResearchView, {kind: 'rnd'}>) {
  const params = query({q: view.q, field: view.field, year: view.year});
  const data = await deps.json(`/api/rnd/search?${params}`);
  const page = el('article', '', 'research-view');
  const head = el('div', '', 'research-head');
  const exportLink = el('a', 'CSV 내려받기', 'button-link');
  exportLink.href = `/api/rnd/search.csv?${params}`;
  head.append(el('h2', `국가R&D 과제 · ${view.q}`), el('p', `전체 ${data.total}건 중 ${data.projects.length}건 표시${view.year ? ` · ${view.year}년` : ''}`), exportLink);
  if (data.stale) head.append(el('p', 'NTIS에 연결하지 못해 이전에 저장한 결과를 표시합니다', 'warning'));
  const list = el('div', '', 'paper-list');
  for (const project of data.projects as Record<string, string>[]) {
    const card = el('section', '', 'paper');
    card.append(el('strong', project.title, 'paper-title'), el('small', [project.year, project.ministry, project.agency, project.manager && `책임자 ${project.manager}`,
      project.funds && `정부출연금 ${won(project.funds)}원`, project.period, project.budget_project, project.number && `과제번호 ${project.number}`]
      .filter(Boolean).join(' · '), 'paper-meta'));
    if (project.summary) card.append(el('p', project.summary, 'abstract'));
    list.append(card);
  }
  if (!data.projects.length) list.append(el('p', '검색 결과가 없습니다', 'empty'));
  page.append(head, list);
  pane.replaceChildren(page);
}

async function listWatched() {
  const list = document.getElementById('bill-watch')!;
  list.replaceChildren();
  const bills = await deps.json('/api/bills/watch');
  if (!bills.length) list.append(el('p', '관심 의안이 없습니다. 검색 결과에서 \'관심\'을 누르세요', 'hint'));
  for (const bill of bills) {
    const row = el('div', '', 'bill-item' + (bill.changed ? ' changed' : ''));
    const title = link((bill.changed ? '● ' : '') + bill.name, bill.link);
    row.append(title, el('small', [bill.status, bill.status_dt, bill.committee, `제안 ${bill.propose_dt}`].filter(Boolean).join(' · ')));
    const actions = el('div', '', 'bill-actions');
    if (bill.changed) {
      const seen = el('button', '확인함');
      seen.type = 'button';
      seen.onclick = deps.run(async () => {await deps.json(`/api/bills/watch/${encodeURIComponent(bill.bill_id)}/seen`, {method: 'POST'}); await listWatched();}, '처리 중');
      actions.append(seen);
    }
    const remove = el('button', '삭제', 'remove');
    remove.type = 'button';
    remove.onclick = deps.run(async () => {
      await deps.json(`/api/bills/watch/${encodeURIComponent(bill.bill_id)}`, {method: 'DELETE'});
      await listWatched();
    }, '삭제 중');
    actions.append(remove);
    row.append(actions);
    list.append(row);
  }
  // A dot on the 의안 menu while a watched bill has an unseen change (the daily check sets it).
  const changed = bills.some((bill: {changed: number}) => bill.changed);
  for (const button of [document.getElementById('mode-bills'), document.querySelector('#home-modes [data-mode=bills]')]) {
    button?.classList.toggle('has-news', changed);
    if (changed) button?.setAttribute('aria-description', '상태가 바뀐 관심 의안이 있습니다');
    else button?.removeAttribute('aria-description');
  }
  const check = await deps.json('/api/bills/watch/status');
  document.getElementById('bill-checked')!.textContent = check.at
    ? `마지막 확인 ${shortTime(check.at * 1000)}(${check.trigger === 'auto' ? '자동' : '직접'})${check.failed ? ` · 연결 실패 ${check.failed}건` : ''}` : '';
}

async function renderBills(pane: HTMLElement, view: Extract<ResearchView, {kind: 'bills'}>) {
  const data = await deps.json(`/api/bills/search?${query({q: view.q, age: view.age})}`);
  const page = el('article', '', 'research-view');
  const head = el('div', '', 'research-head');
  head.append(el('h2', `국회의원 발의법률안 · ${view.q} (제${view.age}대)`), el('p', `전체 ${data.total}건 중 ${data.bills.length}건 표시`));
  if (data.stale) head.append(el('p', '열린국회정보에 연결하지 못해 이전에 저장한 결과를 표시합니다', 'warning'));
  if (data.limited) head.append(el('p', '열린국회정보 인증키(DOCWORK_ASSEMBLY_KEY)가 없어 일부(샘플)만 표시합니다', 'warning'));
  const list = el('div', '', 'paper-list');
  for (const bill of data.bills as (Record<string, string> & {watched: boolean})[]) {
    const card = el('section', '', 'paper');
    card.append(link(bill.name, bill.link), el('small', [`의안번호 ${bill.bill_no}`, bill.proposer, `제안 ${bill.propose_dt}`, bill.committee,
      bill.status, bill.status_dt].filter(Boolean).join(' · '), 'paper-meta'));
    const watch = el('button', bill.watched ? '관심 등록됨' : '관심');
    watch.type = 'button';
    watch.disabled = bill.watched;
    watch.onclick = deps.run(async () => {
      await deps.json('/api/bills/watch', post(bill));
      watch.textContent = '관심 등록됨'; watch.disabled = true;
      await listWatched();
    }, '관심 등록 중');
    card.append(watch);
    list.append(card);
  }
  if (!data.bills.length) list.append(el('p', '검색 결과가 없습니다', 'empty'));
  page.append(head, list);
  pane.replaceChildren(page);
}

async function renderBudget(pane: HTMLElement, view: Extract<ResearchView, {kind: 'budget'}>) {
  const params = query({year: view.year, office: view.office, q: view.q});
  const data = await deps.json(`/api/budget?${params}`);
  const page = el('article', '', 'research-view');
  const head = el('div', '', 'research-head');
  head.append(el('h2', `세출 예산 · ${view.year}년 ${view.office}${view.q ? ` · ${view.q}` : ''}`),
    el('p', `세부사업 ${data.rows.length}건 · 단위 ${data.unit}`),
    el('p', `총지출 기준: 정부안 ${won(data.spend_proposed)} · 확정 ${won(data.spend_final)}`, 'total-main'),
    el('p', `총계(내부거래·기금 여유자금 자산취득 포함): 정부안 ${won(data.sum_proposed)} · 확정 ${won(data.sum_final)}`),
    el('p', '총지출은 회계·기금 간 내부거래와 국민연금기금 등의 채권·주식 매입·예치를 뺀 금액입니다. 보고서에는 기준을 함께 적으세요.', 'hint'));
  if (data.stale) head.append(el('p', '열린재정에 연결하지 못해 이전에 저장한 결과를 표시합니다', 'warning'));
  if (data.limited) head.append(el('p', `열린재정 인증키(DOCWORK_FISCAL_KEY)가 없어 전체 ${data.available}건 중 ${data.total}건(샘플)만 조회했습니다`, 'warning'));
  const source = el('p', data.source);
  const copy = el('button', '출처 문구 복사');
  copy.type = 'button';
  copy.onclick = () => void copyText(data.source);
  const exportLink = el('a', 'CSV 내려받기', 'button-link');
  exportLink.href = `/api/budget.csv?${params}`;
  const bar = el('div', '', 'filter-bar');
  bar.append(copy, exportLink);
  const sources = el('div', '', 'sources');
  sources.append(source);
  head.append(sources, bar);
  const table = el('table', '', 'evidence');
  const header = el('tr');
  for (const name of ['분야', '부문', '프로그램', '단위사업', '세부사업', '회계', '구분', '정부안', '확정']) header.append(el('th', name));
  table.append(header);
  for (const row of data.rows as Record<string, string>[]) {
    const tr = el('tr');
    for (const key of ['field', 'sector', 'program', 'unit', 'project', 'account']) tr.append(el('td', row[key]));
    if (row.basis !== '총지출') tr.className = 'excluded';
    tr.append(el('td', row.basis), el('td', won(row.proposed), 'number'), el('td', won(row.final), 'number'));
    table.append(tr);
  }
  page.append(head, table);
  pane.replaceChildren(page);
}
