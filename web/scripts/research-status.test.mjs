// 리뷰 4: 서버가 연결 실패로 보관 결과를 돌려주면(stale) 논문 가져오기·보강, 법안, R&D 화면이 경고하고 정상 응답에서는 지운다.
import test from 'node:test';
import assert from 'node:assert/strict';

class Node {
  constructor(tag) { Object.assign(this, {tag, children: [], attrs: {}, className: '', textContent: '', value: '', disabled: false, hidden: false}); }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = nodes; }
  setAttribute(name, value) { this.attrs[name] = value; }
  remove() {}
}
class Select extends Node {
  get options() { return this.children; }
  get value() { return this.children.find((o) => o.selected)?.value ?? ''; }
  set value(key) { for (const o of this.children) o.selected = o.value === key; }
}
const lists = {'project-list': new Node('div')};
globalThis.document = {createElement: (tag) => (tag === 'select' ? new Select(tag) : new Node(tag)), getElementById: (id) => lists[id]};
globalThis.Option = class { constructor(text, value, _d, selected) { Object.assign(this, {text, value, selected}); } };

const {renderView, useResearchDeps} = await import('../src/research.ts');
const settle = () => new Promise((resolve) => setImmediate(resolve));
const texts = (node) => [node.textContent, ...(node.children ?? []).flatMap(texts)];
const warnings = (node) => [...(node.className === 'warning' ? [node.textContent] : []), ...(node.children ?? []).flatMap(warnings)];
const find = (node, pred) => pred(node) ? node : (node.children ?? []).map((c) => find(c, pred)).find(Boolean);

function deps(answers) {
  const messages = [];
  useResearchDeps({
    json: async (url) => {
      const path = url.split('?')[0];
      const answer = answers[path];
      return typeof answer === 'function' ? answer() : answer;
    },
    run: (work) => async () => { await work(); },
    message: (text) => messages.push(text),
    openView: async () => {}, closeViews: async () => {},
  });
  return messages;
}

test('법안·R&D는 stale일 때만 경고하고 limited 경고와 함께 보일 수 있다', async () => {
  let stale = true;
  deps({
    '/api/bills/search': () => ({bills: [], total: 9, limited: true, stale}),
    '/api/rnd/search': () => ({projects: [], total: 0, stale}),
  });
  const pane = new Node('div');
  await renderView(pane, {kind: 'bills', q: '가상', age: '22', name: ''});
  assert.deepEqual(warnings(pane), ['열린국회정보에 연결하지 못해 이전에 저장한 결과를 표시합니다',
    '열린국회정보 인증키(DOCWORK_ASSEMBLY_KEY)가 없어 일부(샘플)만 표시합니다']);
  await renderView(pane, {kind: 'rnd', q: '가상', field: 'BI', year: '', name: ''});
  assert.deepEqual(warnings(pane), ['NTIS에 연결하지 못해 이전에 저장한 결과를 표시합니다']);
  stale = false;
  await renderView(pane, {kind: 'bills', q: '가상', age: '22', name: ''});
  assert.deepEqual(warnings(pane), ['열린국회정보 인증키(DOCWORK_ASSEMBLY_KEY)가 없어 일부(샘플)만 표시합니다']);
  await renderView(pane, {kind: 'rnd', q: '가상', field: 'BI', year: '', name: ''});
  assert.deepEqual(warnings(pane), []);
});

test('논문 가져오기·보강 결과 안내에 stale 여부가 붙고 다음 정상 응답에서 빠진다', async () => {
  let stale = true;
  const messages = deps({
    '/api/papers/projects/1': {project: {name: '가상', query: ''}, papers: [], counts: {}},
    '/api/papers/projects/1/import': () => ({found: 2, added: 1, duplicates: 1, stale}),
    '/api/papers/projects/1/enrich': () => ({with_doi: 2, matched: 1, updated: 1, stale}),
    '/api/papers/projects': [],
  });
  const pane = new Node('div');
  const act = async () => {
    await renderView(pane, {kind: 'papers', id: 1, name: '가상'});
    find(pane, (n) => n.tag === 'form').onsubmit({preventDefault() {}}); await settle();
    await find(pane, (n) => n.tag === 'button' && n.textContent === 'OpenAlex로 보강').onclick(); await settle();
  };
  await act();
  assert.deepEqual(messages.splice(0), ['검색 2건 · 추가 1건 · 중복 1건 · 일부는 연결 실패로 이전에 저장한 결과입니다',
    'DOI 2건 중 1건 보강 · 일부는 연결 실패로 이전에 저장한 결과입니다']);
  stale = false;
  await act();
  assert.deepEqual(messages, ['검색 2건 · 추가 1건 · 중복 1건', 'DOI 2건 중 1건 보강']);
  assert.ok(texts(pane).includes('검색식을 입력하고 가져오기를 누르세요'));
});
