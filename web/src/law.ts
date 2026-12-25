// 법령 시행시점·위임관계 탐색: 왼쪽 법령 검색 목록과 법령 탭 본문을 그린다.
// 서버 응답은 모두 textContent로만 넣는다(법령 본문에 HTML이 섞여도 실행되지 않음).
import {lawWatchLine, shortTime} from './ui-helpers.mjs';

export type LawRef = {id: string; mst: string; name: string; effective: string; admrul?: boolean; base?: string};
type Version = LawRef & {kind: string; state: string; promulgated: string; change: string; ministry: string};
type Article = {label: string; title: string; heading: boolean; effective: string; note: string; text: string};
type Delegation = {kind: string; law: string; article: string; title: string; ref: string; line: string};
type CompareRow = {title: string; text: string; decree: {law: string; title: string; text: string}[]; rule: {law: string; title: string; text: string}[]};
type Deps = {
  json: (url: string, options?: RequestInit) => Promise<any>;
  run: (work: () => Promise<void>, label: string) => () => Promise<void>;
  message: (text: string, error?: boolean) => void;
  openLaw: (law: LawRef) => Promise<void>;
};

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = '') => {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
};
export const ymd = (value: string) => value.length === 8 ? `${value.slice(0, 4)}.${value.slice(4, 6)}.${value.slice(6)}` : value;
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const baseDate = () => ((document.getElementById('law-date') as HTMLInputElement).value || today()).replaceAll('-', '');

let deps: Deps;
let watchedIds = new Set<string>();
const post = (body: unknown): RequestInit => ({method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(body)});

export function setupLaw(options: Deps) {
  deps = options;
  const date = document.getElementById('law-date') as HTMLInputElement;
  date.value = today();
  document.getElementById('law-form')!.onsubmit = event => {
    event.preventDefault();
    void deps.run(() => searchLaw((document.getElementById('law-query') as HTMLInputElement).value), '법령 검색 중')();
  };
  date.onchange = () => {
    const query = (document.getElementById('law-query') as HTMLInputElement).value.trim();
    if (query) void deps.run(() => searchLaw(query), '법령 검색 중')();
  };
  document.getElementById('law-refresh')!.onclick = deps.run(async () => {
    const result = await deps.json('/api/law/watch/refresh', {method: 'POST'});
    await listWatchedLaws();
    deps.message(`관심 법령 ${result.checked}건 확인 · 새 판 ${result.changed}건${result.missing ? ` · 찾지 못함 ${result.missing}건` : ''}`
      + (result.failed ? ` · 연결 실패 ${result.failed}건(이전 상태 유지)` : ''), !!result.failed);
  }, '법령 개정 확인 중');
}

function watchButton(law: {id: string; name: string; kind?: string; ministry?: string}) {
  const button = el('button', watchedIds.has(law.id) ? '관심 등록됨' : '관심', 'law-watch-add');
  button.type = 'button';
  button.disabled = watchedIds.has(law.id);
  button.onclick = deps.run(async () => {
    await deps.json('/api/law/watch', post({id: law.id, name: law.name, kind: law.kind ?? '', ministry: law.ministry ?? ''}));
    button.textContent = '관심 등록됨'; button.disabled = true;
    await listWatchedLaws();
  }, '관심 등록 중');
  return button;
}

export async function listWatchedLaws() {
  const list = document.getElementById('law-watch')!;
  const laws = await deps.json('/api/law/watch');
  watchedIds = new Set(laws.map((law: {law_id: string}) => law.law_id));
  list.replaceChildren();
  if (!laws.length) list.append(el('p', '관심 법령이 없습니다. 검색 결과에서 \'관심\'을 누르면 새 판의 공포와 시행을 하루 한 번 확인합니다', 'hint'));
  for (const law of laws) {
    const row = el('div', '', 'bill-item' + (law.changed ? ' changed' : ''));
    row.append(el('strong', (law.changed ? '● ' : '') + law.name), el('small', lawWatchLine(law)));
    const actions = el('div', '', 'bill-actions');
    if (law.changed) {
      const open = el('button', '새 판 보기');
      open.type = 'button';
      open.onclick = deps.run(async () => {
        await deps.openLaw({id: law.law_id, mst: law.news.mst, effective: law.news.effective, name: law.name});
        await deps.json(`/api/law/watch/${law.law_id}/seen`, {method: 'POST'});
        await listWatchedLaws();
      }, '법령 여는 중');
      actions.append(open);
    }
    const remove = el('button', '삭제', 'remove');
    remove.type = 'button';
    remove.onclick = deps.run(async () => {
      await deps.json(`/api/law/watch/${law.law_id}`, {method: 'DELETE'});
      await listWatchedLaws();
    }, '삭제 중');
    actions.append(remove);
    row.append(actions);
    list.append(row);
  }
  // A dot on the 법령 menu while a watched law has an unseen new version (the daily check sets it).
  const changed = laws.some((law: {changed: number}) => law.changed);
  for (const button of [document.getElementById('mode-law'), document.querySelector('#home-modes [data-mode=law]')]) {
    button?.classList.toggle('has-news', changed);
    if (changed) button?.setAttribute('aria-description', '새 판이 나온 관심 법령이 있습니다');
    else button?.removeAttribute('aria-description');
  }
  const check = await deps.json('/api/law/watch/status');
  document.getElementById('law-checked')!.textContent = check.at
    ? `마지막 확인 ${shortTime(check.at * 1000)}(${check.trigger === 'auto' ? '자동' : '직접'})${check.failed ? ` · 연결 실패 ${check.failed}건` : ''}` : '';
}

async function searchLaw(query: string) {
  (document.getElementById('law-query') as HTMLInputElement).value = query;
  deps.message('법령 검색 중…');
  const admrul = (document.getElementById('law-kind') as HTMLSelectElement).value === 'admrul';
  const data = await deps.json(`/api/law/${admrul ? 'admrul/' : ''}search?q=${encodeURIComponent(query.trim())}`);
  const list = document.getElementById('law-results')!;
  list.replaceChildren();
  const base = baseDate();
  // One law keeps its ID across renames (e.g. spacing changes), so versions are grouped by ID.
  const groups = new Map<string, Version[]>();
  const cut = data.total > data.laws.length;
  for (const law of data.laws as Version[]) groups.set(law.id, [...groups.get(law.id) ?? [], law]);
  const rank = (kind: string) => ({'법률': 0, '대통령령': 1}[kind] ?? 2);
  const sorted = [...groups.values()].map(versions => versions.sort((a, b) => b.effective.localeCompare(a.effective)))
    .sort((a, b) => rank(a[0].kind) - rank(b[0].kind) || a[0].name.localeCompare(b[0].name));
  for (const versions of sorted) {
    // The version in force on the base date is the latest one whose effective date has arrived. With rows left out it may
    // not be in the list, and the mark would go to another version.
    const applies = cut ? undefined : versions.find(v => v.effective <= base);
    const latest = versions[0];
    const group = el('section', '', 'law-group');
    group.append(el('strong', latest.name), el('small', [latest.kind, latest.ministry].filter(Boolean).join(' · ')));
    if (!admrul) group.append(watchButton(latest));
    for (const version of versions) {
      const button = el('button', '', 'law-version' + (version === applies ? ' applies' : ''));
      button.append(el('span', version.state, `state state-${version.state}`), el('span', `시행 ${ymd(version.effective)}`),
        el('small', `공포 ${ymd(version.promulgated)} ${version.change}`));
      if (version.name !== latest.name) button.append(el('small', `당시 명칭: ${version.name}`));
      if (version === applies) button.append(el('em', '기준일 적용'));
      button.onclick = deps.run(() => deps.openLaw({...version, admrul}), '법령 여는 중');
      group.append(button);
    }
    list.append(group);
  }
  deps.message(`${groups.size}개 법령 · ${data.laws.length}개 판${cut ? ` · 전체 ${data.total}개 가운데 일부라 '기준일 적용'을 표시하지 않음. 법령 이름을 더 적어 찾으세요` : ''}${data.stale ? ' · 연결 실패로 저장된 결과 표시' : ''}`, cut || !!data.stale);
}

export async function renderLaw(pane: HTMLElement, law: LawRef) {
  if (law.admrul) return renderAdmrul(pane, law);
  const [text, delegated] = await Promise.all([
    deps.json(`/api/law/text?mst=${law.mst}&efYd=${law.effective}`),
    deps.json(`/api/law/delegated?id=${law.id}`).catch(() => null),
  ]);
  const base = baseDate();
  const view = el('article', '', 'law-view');
  const header = el('div', '', 'law-head');
  header.append(el('h2', text.name), el('p', [text.kind, `시행 ${ymd(text.effective)}`, `공포 ${ymd(text.promulgated)}`].filter(Boolean).join(' · ')));
  if (text.effective > base) header.append(el('p', `기준일(${ymd(base)}) 이후 시행되는 판입니다`, 'warning'));
  header.append(watchButton({id: law.id, name: text.name, kind: text.kind}));
  if (!delegated) header.append(el('p', '위임법령 정보를 불러오지 못했습니다', 'warning'));
  const compare = el('button', '위임조문 3단 비교');
  const compareBox = el('section', '', 'law-compare');
  compareBox.hidden = true;
  compare.onclick = deps.run(async () => {
    if (!compareBox.childElementCount) renderCompare(compareBox, (await deps.json(`/api/law/compare?mst=${law.mst}`)).rows);
    compareBox.hidden = !compareBox.hidden;
    compare.textContent = compareBox.hidden ? '위임조문 3단 비교' : '조문 보기';
    articles.hidden = !compareBox.hidden;
  }, '3단 비교 불러오는 중');
  header.append(compare);
  const articles = el('div', '', 'law-articles');
  for (const article of text.articles as Article[]) {
    if (article.heading) {articles.append(el('h3', article.text)); continue;}
    const block = el('section', '', 'law-article');
    const lines = el('p', article.text, 'law-text');
    block.append(lines);
    const meta = el('div', '', 'law-meta');
    // Only articles with their own effective date are marked; a whole later version is flagged once in the header.
    if (article.effective && article.effective !== text.effective)
      meta.append(article.effective > base ? el('span', `미시행 · ${ymd(article.effective)} 시행`, 'badge pending')
        : el('span', `${ymd(article.effective)} 시행`, 'badge'));
    if (article.note) meta.append(el('span', article.note, 'badge note'));
    for (const item of (delegated?.articles?.[article.label] ?? []) as Delegation[]) {
      const chip = el('button', `${item.kind} · ${item.law}${item.article ? ' ' + item.article : ''}${item.title ? `(${item.title})` : ''}`, 'chip');
      chip.title = `${item.ref}: ${item.line}`;
      // Cited-law groups name several laws, so only single-law chips search directly.
      chip.disabled = item.law.includes(' · ');
      chip.onclick = deps.run(async () => {
        document.querySelector<HTMLElement>('#home-modes [data-mode=law]')!.click();  // phones also move to the list
        await searchLaw(item.law);
      }, '법령 검색 중');
      meta.append(chip);
      // Touch screens cannot show the title tooltip.
      if (matchMedia('(hover:none)').matches) meta.append(el('small', `${item.ref}: ${item.line}`, 'chip-ref'));
    }
    if (meta.childElementCount) block.append(meta);
    articles.append(block);
  }
  view.append(header, compareBox, articles);
  pane.replaceChildren(view);
}

function renderCompare(box: HTMLElement, rows: CompareRow[]) {
  if (!rows.length) {box.append(el('p', '위임조문 3단 비교 자료가 없습니다')); return;}
  const table = el('table');
  const head = el('tr');
  for (const name of ['법률', '시행령', '시행규칙']) head.append(el('th', name));
  table.append(head);
  for (const row of rows) {
    const tr = el('tr');
    const cell = (items: {title: string; text: string}[]) => {
      const td = el('td');
      for (const item of items) td.append(el('strong', item.title), el('p', item.text, 'law-text'));
      return td;
    };
    tr.append(cell([row]), cell(row.decree), cell(row.rule));
    table.append(tr);
  }
  box.append(table);
}

async function renderAdmrul(pane: HTMLElement, rule: LawRef) {
  const text = await deps.json(`/api/law/admrul/text?id=${rule.mst}`);
  const base = baseDate();
  const view = el('article', '', 'law-view');
  const header = el('div', '', 'law-head');
  header.append(el('h2', text.name), el('p', [text.kind, text.number, `시행 ${ymd(text.effective)}`, `발령 ${ymd(text.promulgated)}`,
    text.department || text.ministry].filter(Boolean).join(' · ')));
  if (!text.current) header.append(el('p', '현행이 아닌 판입니다', 'warning'));
  if (text.stale) header.append(el('p', '연결 실패로 저장된 내용입니다. 지금도 현행인지는 확인하지 못했습니다', 'warning'));
  if (text.effective > base) header.append(el('p', `기준일(${ymd(base)}) 이후 시행되는 판입니다`, 'warning'));
  const body = el('div', '', 'law-articles');
  for (const line of text.articles as string[]) {
    const block = el('section', '', 'law-article');
    block.append(el('p', line, 'law-text'));
    body.append(block);
  }
  if (!text.articles.length) body.append(el('p', '조문 형식이 아닌 행정규칙입니다. 첨부파일을 확인하세요', 'warning'));
  for (const appendix of text.appendix as string[]) body.append(el('h3', '부칙'), el('p', appendix, 'law-text'));
  if (text.attachments.length) {
    body.append(el('h3', '첨부파일'));
    const list = el('ul');
    for (const file of text.attachments as {name: string; url: string}[]) {
      const item = el('li');
      const link = el('a', file.name);
      link.href = file.url; link.target = '_blank'; link.rel = 'noopener noreferrer';
      item.append(link);
      list.append(item);
    }
    body.append(list);
  }
  view.append(header, body);
  pane.replaceChildren(view);
}
