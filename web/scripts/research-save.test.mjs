// 리뷰 2: 논문 카드의 판정·단계·사유·추출 입력은 서버가 저장을 확인한 값만 화면에 남는다.
import test from 'node:test';
import assert from 'node:assert/strict';

class Node {
  constructor(tag) { Object.assign(this, {tag, children: [], attrs: {}, className: '', textContent: '', value: '', disabled: false}); }
  append(...nodes) { this.children.push(...nodes); }
  setAttribute(name, value) { this.attrs[name] = value; }
  remove() {}
}
class Select extends Node {
  get value() { return this.children.find((o) => o.selected)?.key ?? ''; }
  set value(key) { for (const o of this.children) o.selected = o.key === key; }
}
globalThis.document = {createElement: (tag) => (tag === 'select' ? new Select(tag) : new Node(tag))};
globalThis.Option = class { constructor(label, key, _d, selected) { Object.assign(this, {label, key, selected}); } };

const {paperCard, papersSaved, useResearchDeps} = await import('../src/research.ts');
const settle = () => new Promise((resolve) => setImmediate(resolve));

function card(respond) {
  const calls = {requests: [], recount: [], errors: 0};
  useResearchDeps({
    json: async (url, options) => { calls.requests.push(JSON.parse(options.body)); return respond(JSON.parse(options.body)); },
    run: (work) => async () => { try { await work(); } catch { calls.errors++; } },
    message: (_text, error) => { if (error) calls.errors++; }, openView: async () => {}, closeViews: async () => {},
  });
  const paper = {id: 7, title: 't', url: '', decision: '', stage: '원문검토', reason: '처음', country: 'KR'};
  const node = paperCard(paper, (from, to) => calls.recount.push([from, to]));
  const all = [];
  const walk = (n) => { all.push(n); for (const c of n.children ?? []) walk(c); };
  walk(node);
  const by = (pred) => all.filter(pred);
  return {paper, node, calls, buttons: by((n) => n.tag === 'button' && n.value),
    stage: by((n) => n.tag === 'select')[0], inputs: by((n) => n.tag === 'input')};
}

test('저장이 실패하면 단계·사유·추출 입력과 판정이 마지막 확정값으로 돌아간다', async () => {
  const c = card(() => { throw new Error('저장 실패'); });
  const [reason, country] = c.inputs;
  c.stage.value = '완료'; c.stage.onchange(); await settle();
  reason.value = '바뀐 사유'; reason.onchange(); await settle();
  country.value = 'US'; country.onchange(); await settle();
  c.buttons[0].onclick(); await settle();
  assert.equal(c.calls.errors, 4, '오류는 저장마다 한 번');
  assert.equal(c.stage.value, '원문검토');
  assert.equal(reason.value, '처음');
  assert.equal(country.value, 'KR');
  assert.deepEqual(c.calls.recount, []);
  assert.equal(c.node.className, 'paper decision-none');
  assert.ok(c.buttons.every((b) => b.attrs['aria-pressed'] === 'false'));
});

test('저장 중에도 다음 칸과 단추를 쓸 수 있고, 저장은 차례로 가며 성공하면 응답 값만 확정한다', async () => {
  const finish = [];
  const c = card((body) => new Promise((resolve, reject) => finish.push((ok = true) => ok ? resolve({...body, ...(body.reason ? {reason: '서버 정규화'} : {})}) : reject(new Error('저장 실패')))));
  const [reason, country] = c.inputs;
  reason.value = '보낸 사유';
  reason.onchange(); await settle();
  assert.ok([c.stage, ...c.inputs, ...c.buttons].every((n) => !n.disabled), '잠그면 Tab으로 옮긴 칸의 글을 잃는다');
  country.value = 'US'; country.onchange();
  c.buttons[0].onclick(); await settle();
  assert.equal(c.calls.requests.length, 1, '앞 저장이 끝나기 전에는 보내지 않는다');
  country.value = 'US·';  // 보낸 뒤 이어 치는 중
  finish[0](); await settle();
  assert.equal(c.paper.reason, '서버 정규화');
  assert.equal(reason.value, '서버 정규화');
  assert.deepEqual(c.calls.requests[1], {country: 'US'});
  finish[1](false); await settle();
  assert.equal(country.value, 'US·', '더 고친 칸은 되돌리지 않는다');
  assert.equal(c.paper.country, 'KR');
  let done = false; const waiting = papersSaved().then(() => { done = true; });
  await settle(); assert.equal(done, false, '로그아웃과 다시 그리기는 남은 저장을 기다린다');
  finish[2](); await waiting; assert.equal(done, true);
  assert.deepEqual(c.calls.requests[2], {decision: 'include'});
  assert.deepEqual(c.calls.recount, [['', 'include']]);
  assert.equal(c.node.className, 'paper decision-include');
  assert.equal(c.calls.errors, 1);
});
