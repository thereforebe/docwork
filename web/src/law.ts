// 법령 시행시점·위임관계 탐색: 왼쪽 법령 검색 목록과 법령 탭 본문을 그린다.
// 서버 응답은 모두 textContent로만 넣는다(법령 본문에 HTML이 섞여도 실행되지 않음).

export type LawRef = {id: string; mst: string; name: string; effective: string; admrul?: boolean};
type Version = LawRef & {kind: string; state: string; promulgated: string; change: string; ministry: string};
type Article = {label: string; title: string; heading: boolean; effective: string; note: string; text: string};
type Delegation = {kind: string; law: string; article: string; title: string; ref: string; line: string};
type CompareRow = {title: string; text: string; decree: {law: string; title: string; text: string}[]; rule: {law: string; title: string; text: string}[]};
type Deps = {
  json: (url: string) => Promise<any>;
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
  for (const law of data.laws as Version[]) groups.set(law.id, [...groups.get(law.id) ?? [], law]);
  const rank = (kind: string) => ({'법률': 0, '대통령령': 1}[kind] ?? 2);
  const sorted = [...groups.values()].map(versions => versions.sort((a, b) => b.effective.localeCompare(a.effective)))
    .sort((a, b) => rank(a[0].kind) - rank(b[0].kind) || a[0].name.localeCompare(b[0].name));
  for (const versions of sorted) {
    // The version in force on the base date is the latest one whose effective date has arrived.
    const applies = versions.find(v => v.effective <= base);
    const latest = versions[0];
    const group = el('section', '', 'law-group');
    group.append(el('strong', latest.name), el('small', [latest.kind, latest.ministry].filter(Boolean).join(' · ')));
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
  deps.message(`${groups.size}개 법령 · ${data.laws.length}개 판${data.stale ? ' · 연결 실패로 저장된 결과 표시' : ''}`, !!data.stale);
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
        document.getElementById('mode-law')!.click();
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
