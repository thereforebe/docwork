#!/usr/bin/env node
// 웹 화면의 임시저장을 모든 순서로 돌려 본다. 사용법과 결과 읽는 법은 같은 폴더의 SKILL.md.
//   node check.mjs [--steps N] [--inside N] [--web <web 폴더>]   모든 순서 돌리기
//   node check.mjs --break                                      일부러 깬 코드를 잡는지 보기
import {once} from 'node:events';
import {readFileSync} from 'node:fs';
import {availableParallelism} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {Worker, isMainThread, parentPort, workerData} from 'node:worker_threads';
import {parseArgs} from 'node:util';
import {makeEvent, readPage} from '../../../web/scripts/page/page.mjs';
import {DOC, LOCK, SECRET, World, decode, hashOf, sleep} from '../../../web/scripts/page/world.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const MAX_WORDS = 3, MAX_TABS = 2;

// ---- 할 수 있는 일. 지금 화면에서 실제로 누를 수 있는 것만 돌려준다.
function moves(world) {
  const {page: {element, document, window, app}, phone} = world, list = [], active = app.active;
  const add = (name, go, inside = true) => list.push({name, go, inside});
  const button = (id, name) => {if (!element(id).disabled) add(name, () => element(id).click());};
  const rows = (box, name) => document.querySelectorAll(box).slice(0, 2).forEach((row, index) => add(`${name}${index ? ' 둘째' : ''}`, () => row.click()));
  const screen = element('app').dataset.screen;
  if (element('login').hidden) {
    if (!phone || screen !== 'doc') {
      if (!app.busy) {
        rows('#results .doc-row', '목록에서 열기');
        if (!document.querySelector('.draft-sec').hidden) {
          const listed = [...world.drafts.values()].sort((a, b) => b.savedAt - a.savedAt);
          document.querySelectorAll('.m-home .draft-list .doc-row').slice(0, 2).forEach((row, index) => add(`'복구할 임시저장'에서 열기${index ? ' 둘째' : ''}`, () => {
            world.chosen = decode(listed[index]?.bytes ?? new TextEncoder().encode('[]')); row.click();
          }));
        }
        if (!document.querySelector('.deleted-sec').hidden) rows('.m-home .deleted-list .doc-row', '삭제한 문서 되살리기');
        if (app.tabs.length < MAX_TABS) button('new', '새 문서');
      }
      // 로그아웃은 이 기기의 임시저장본을 모두 지우기로 한 동작이다. 대신 하나도 남지 않는지를 본다.
      if (!element('logout').disabled) add('로그아웃', () => {world.leaving = true; element('logout').click();});
    }
    if (active && (!phone || screen === 'doc')) {
      const {editor, pane, button: head} = active;
      if (editor && !editor.dead && !editor.replacing && active.loaded && !pane.inert && !element('panes').inert && world.words.size < MAX_WORDS) {
        add('글 입력', () => world.type('글'));
        add('Enter 편집', () => world.type('Enter'));
      }
      if (element('save-dialog').open) {
        for (const name of ['보고서', '새 이름']) if (!app.busy) add(`저장 창에서 '${name}'(으)로 저장`, () => {
          element('save-folder').value = '.'; element('save-name').value = name; element('save-format').value = 'hwpx';
          element('save-form').dispatchEvent(makeEvent('submit'));
        });
        add('저장 창 취소', () => element('save-cancel').click());
      } else {
        button('save', '저장'); button('save-as', '다른 이름으로 저장'); button('reopen', '다시 열기'); button('delete', '삭제');
        if (!element('draft-bar').hidden && !app.busy) {add("'복구' 누름", () => {world.answered = world.clock; element('draft-restore').click();});
          add("'버리기' 누름", () => {world.answered = world.clock; world.agree(decode(active.offered.bytes)); element('draft-drop').click();});}
        if (!app.busy) {
          if (!phone) add('탭 닫기', () => {world.asking = active; head.querySelector('.close').click();});
          const other = app.tabs.find(tab => tab !== active);
          if (other) add('다른 탭으로', () => other.button.querySelector('.name').click());
        }
      }
    }
    if (phone && screen === 'doc') {
      if (!element('close-sheet').hidden) {
        const choice = name => element('close-sheet').querySelector(`[data-close=${name}]`);
        add('저장하고 닫기', () => choice('save').click());
        // 저장 중에는 닫지 않고 탭이 남으므로(main.ts close-sheet) 그 뒤 친 글은 버리기에 든 것이 아니다.
        add('변경 버리고 닫기', () => {world.agree(active?.editor?.words ?? []); world.dropped = app.busy ? null : active; choice('discard').click();});
        add('계속 편집', () => choice('cancel').click());
      } else {
        add('뒤로 단추', () => document.querySelector('.document').querySelector('[data-back]').click());
        add('밀어서 뒤로', () => window.userBack());
      }
    }
    add('앱 전환(화면 숨김)', () => {
      document.visibilityState = 'hidden'; document.dispatchEvent(makeEvent('visibilitychange')); document.visibilityState = 'visible';
    });
  } else add('로그인', () => element('login-form').dispatchEvent(makeEvent('submit')));
  if (world.loggedIn) add('서버에서 로그인 만료', () => {world.loggedIn = false;});
  add('새로고침', () => {window.dispatchEvent(makeEvent('pagehide')); world.kill(true);});
  add('강제 종료 뒤 다시 열기', () => world.kill(false));
  if (world.files.has(DOC)) add('밖에서 원본 이름 바꿈', () => {world.moved.set(DOC, world.files.get(DOC)); world.files.delete(DOC);});
  if (world.moved.has(DOC) && !world.files.has(DOC)) add('밖에서 원본 이름 되돌림', () => {world.files.set(DOC, world.moved.get(DOC)); world.moved.delete(DOC);});
  if (world.files.get(DOC)?.join() === '원본') {
    add('밖에서 원본 고침', () => {world.files.set(DOC, ['원본', '밖에서 고침']);});
    add('밖에서 원본에 암호 걺', () => {world.files.set(DOC, [LOCK, SECRET]);});
  }
  add('3초 기다림', () => world.pass(3000), false);
  add('33초 기다림', () => world.pass(33000), false);
  return list;
}
/** 조작이 아니어도 도중에 끼어드는 일: 시계와 끊기는 연결. */
function accidents(world) {
  const list = [], timer = world.nextTimer();
  if (timer) list.push({name: timer.delay === 800 ? '0.8초 확인이 울림' : '30초 자동 저장이 울림', go: () => world.ring(timer)});
  list.push({name: '2초 확인이 울림', go: () => void world.tick()});
  const server = world.heads().find(item => item.channel === 'server');
  if (server) {
    const drop = done => () => {
      world.waiting.splice(world.waiting.indexOf(server), 1);
      if (done) server.effect();
      server.reject(new TypeError('Failed to fetch'));
    };
    list.push({name: '연결 끊김(서버에 닿기 전)', go: drop(false)}, {name: '연결 끊김(서버가 처리한 뒤)', go: drop(true)});
  }
  return list;
}

// ---- 한 이야기를 처음부터 다시 돌린다. 화면은 복사할 수 없으므로 같은 선택을 되풀이해 같은 자리에 이른다.
class Run {
  constructor(boot, source, options) {this.world = new World(boot, source, options); this.world.start();}
  /** 조작 하나와 그것이 부른 일을 끝까지. picks는 그 안의 선택(물음의 답, 끼어드는 일, 끝나는 차례). */
  async step(name, picks, budget) {
    const {world} = this, made = world.made = [];
    world.left = null;
    world.choose = count => {
      const pick = picks[made.length] ?? 0;
      made.push({pick, count}); return pick;
    };
    const move = moves(world).find(move => move.name === name);
    if (!move) return null;
    world.story.push(name); world.look();
    const page = world.page;
    let left = budget;
    const drain = async () => {
      for (;;) {
        await world.rest();
        const heads = world.heads();
        if (!heads.length) return;
        if (left) {
          const inside = [...accidents(world), ...moves(world).filter(move => move.inside && !(world.page.app.busy && move.name === name))];
          const pick = world.choose(inside.length + 1);
          if (pick) {
            left--; world.story.push(`  (도중에) ${inside[pick - 1].name}`);
            await inside[pick - 1].go(); await sleep(); world.inspect(inside[pick - 1].name); continue;
          }
        }
        const head = heads.length > 1 && left < budget ? heads[world.choose(heads.length)] : heads[0];
        if (budget) world.story.push(`    · ${head.label}`);
        world.finish(head);
      }
    };
    world.drain = drain;
    world.page.element('message').textContent = '';
    await move.go(); await drain();
    world.asking = null; world.inspect(name); world.endStep();
    // 성질 5: 목록에서 고른 임시저장본은 화면에 열리거나 막대에서 묻는다. 도중에 다른 일이 끼면 보지 않는다.
    if (world.chosen && left === budget && world.loggedIn) {
      const tab = world.page.app.active, there = [...tab?.editor?.words ?? [], ...tab?.offered ? decode(tab.offered.bytes) : []];
      for (const word of world.chosen) if (!there.includes(word) && world.words.has(word)) world.fail('목록의 임시저장본이 열리지 않음', '목록에서 고른 글이 화면에도 막대에도 없음', word);
    }
    world.chosen = null;
    const shown = world.page.element('message'); if (shown.classList.contains('error') && shown.textContent) world.story.push(`    화면: ${shown.textContent}`);
    if (name === '33초 기다림' && world.loggedIn) world.inspectAutosave();
    if (world.leaving) {
      world.leaving = false;
      if (!world.page.element('login').hidden && world.drafts.size) world.fail('로그아웃 뒤에도 임시저장본이 기기에 남음', world.page !== page ? '지우기 전에 화면이 꺼짐' : shown.classList.contains('error') && shown.textContent ? '오류로 멈춤' : '끝까지 갔는데 남음');
    }
    return {made, left};
  }
}

/** 멈춘 화면의 상태를 글로. 다음에 할 일을 바꾸는 값은 모두 넣는다(시각은 순서만, 쓰이지 않는 알림 글은 뺀다). */
function fingerprint(world, budget) {
  const {page: {app, element, document}} = world;
  // 더 따라가지 않는 글(저장됨·버리기로 함)은 서로 같다고 본다. 남은 글은 친 차례와 친 방법만 다르다.
  const names = new Map([...world.words].filter(([, one]) => !one.saved && !one.agreed && !one.killed).map(([word, one], index) => [word, `${index}${one.how}${one.kept ? '*' : ''}`]));
  const words = list => list.map(word => names.get(word) ?? (world.words.has(word) ? '-' : word));
  const kept = [...world.files, ...world.moved].map(([, list]) => list).concat(...world.backups.values()).map(list => `"${hashOf(list)}"`);
  const version = etag => kept.map(one => one === etag);  // 원본의 어느 판을 연 것인가
  const keys = new Map(), key = text => text.startsWith('new:') ? keys.get(text) ?? (keys.set(text, `new${keys.size}`), keys.get(text)) : text;
  const draft = record => record && [key(record.key), record.docId, record.name, version(record.etag), words(decode(record.bytes))];
  const rows = selector => document.querySelectorAll(selector).map(row => row.dataset.id ?? row.textContent.replace(/\d+:\d+/, ''));
  const state = {phone: world.phone,
    tabs: app.tabs.map(tab => [tab === app.active, tab.doc?.id, version(tab.etag), tab.dirty, tab.creating, tab.loaded, tab.restored, tab.locked, !!tab.draftNote, !!tab.draftAt,
      key(tab.draftKey), draft(tab.offered), draft(tab.lost), tab.pane.inert, tab.editor && [tab.editor.isDirty, tab.editor.locked, tab.editor.replacing, words(tab.editor.words)], !!world.timers.find(timer => timer.id === tab.draftTimer)]),
    app: [app.closing, app.closeAfterSave, app.checkingDirty, world.loggedIn, element('login').hidden, element('save-dialog').open, element('close-sheet').hidden,
      element('app').dataset.screen, world.trail.map(entry => entry.screen), world.at],
    drafts: [...world.drafts.values()].map(draft), files: [...world.files].map(([path, list]) => [path, words(list)]), moved: [...world.moved.keys()],
    backups: [...world.backups].map(([path, list]) => [path, words(list.at(-1))]),
    lists: [rows('#results .doc-row'), rows('.m-home .draft-list .doc-row'), rows('.m-home .deleted-list .doc-row')],
    session: [...world.session.values()], timers: world.timers.filter(timer => timer.delay !== 5000).sort((a, b) => a.due - b.due).map(timer => timer.delay === 800),
    typed: world.words.size, words: [...names.values()], budget,
  };
  return JSON.stringify(state);
}

/** 상태 하나에서 할 수 있는 일을 모두 해 본다. */
async function expand(boot, {path, from, left, fine, phone}) {
  const found = new Map(), next = []; let runs = 0;
  const replay = async () => {
    const run = new Run(boot, boot.source, {phone, from}); runs++;
    for (;;) {await run.world.rest(); const head = run.world.heads()[0]; if (!head) break; run.world.finish(head);}  // 첫 화면
    let rest = {path, from};
    for (const [index, {name, picks, budget}] of path.entries()) {
      const result = await run.step(name, picks, budget), off = run.world.left;
      if (!result) throw new Error(`이야기가 이어지지 않는다: ${path.map(step => step.name).join(' → ')} ('${name}'을(를) 할 수 없음)`);
      if (off && result.made.slice(off.made).every(one => !one.pick)) rest = {path: path.slice(index + 1), from: off};
    }
    return Object.assign(run, {rest});
  };
  const note = world => {
    for (const one of world.broken.splice(0)) {
      const id = `${one.what} | ${one.where}`, old = found.get(id);
      found.set(id, {...old && old.story.length <= one.story.length ? old : one, count: (old?.count ?? 0) + 1});
    }
  };
  const here = await replay();
  if (fine === undefined) {note(here.world); return {runs, found, next: [{id: fingerprint(here.world, left), ...here.rest, left, phone}]};}  // 시작 이야기
  for (const {name} of moves(here.world)) for (const budget of left && fine ? [0, 1] : [0]) {
    for (let picks = []; picks;) {
      const run = await replay(); run.world.broken = [];
      const result = await run.step(name, picks, budget);
      if (!result) break;
      note(run.world);
      const made = result.made, off = run.world.left, rest = off && made.slice(off.made).every(one => !one.pick) ? {path: [], from: off} : {path: [...path, {name, picks, budget}], from};
      next.push({id: fingerprint(run.world, left - budget), ...rest, left: left - budget, phone});
      let last = made.length - 1;  // 다음 선택: 뒤에서부터 하나 올린다
      while (last >= 0 && made[last].pick + 1 >= made[last].count) last--;
      picks = last < 0 ? null : [...made.slice(0, last).map(one => one.pick), made[last].pick + 1];
    }
  }
  return {runs, found, next};
}

// 여기서부터 시작한다: 처음 · 임시저장본이 남음 · 새 문서의 임시저장본이 남음 · 원본 이름까지 바뀜 · 그 임시저장본을 원본 없이 엶 · 막대에 답하지 않고 고침 · 문서 둘을 연 채 새로고침.
const typed = ['목록에서 열기', '글 입력', '33초 기다림'], again = '강제 종료 뒤 다시 열기', renamed = [...typed, again, '밖에서 원본 이름 바꿈'], secret = ['목록에서 열기', '글 입력', '밖에서 원본에 암호 걺'];
const STARTS = [[], [...typed, again], ['새 문서', '글 입력', '33초 기다림', again], renamed, [...renamed, "'복구할 임시저장'에서 열기"], [...typed, again, '목록에서 열기', '글 입력'],
  ['새 문서', '저장', "저장 창에서 '새 이름'(으)로 저장", ...typed, '새로고침']];
/** 걸음마다 모든 상태를 작업자에게 나눠 준다. 이미 본 상태는 다시 하지 않는다. */
async function explore({web, broken, steps, inside, starts = STARTS}) {
  const began = Date.now(), found = new Map(), seen = new Set(), workers = Array.from({length: Math.max(2, availableParallelism() >> 1)}, () => new Worker(fileURLToPath(import.meta.url), {workerData: {web, broken}}));
  let runs = 0;
  const all = async nodes => {
    const next = []; let index = 0;
    await Promise.all(workers.map(async worker => {
      for (let node; (node = nodes[index++]);) {
        worker.postMessage(node);
        const [result] = await once(worker, 'message');  // 'error'가 오면 거절된다
        if (result.error) throw result.error;
        runs += result.runs;
        for (const [id, one] of result.found) {
          const old = found.get(id);
          found.set(id, {...old && old.story.length <= one.story.length ? old : one, count: (old?.count ?? 0) + one.count, phone: old ? old.phone && node.phone : node.phone});
        }
        for (const child of result.next) if (!seen.has(child.id)) {seen.add(child.id); next.push(child);}
      }
    }));
    return next;
  };
  try {
    // 휴대폰은 문서를 하나만 보여 주므로 둘을 연 시작은 데스크톱에서만 한다. 답하지 않고 고친 시작은 끼어드는 일 없이 조작만 잇는다(둘째 시작이 이미 거친다).
    let layer = await all(starts.flatMap(start => (start.includes('새로고침') ? [false] : [false, true]).map(phone => ({path: start.map(name => ({name, picks: [], budget: 0})), left: start.at(-1) === '글 입력' ? 0 : 1, phone}))));
    for (let depth = 0; depth < steps; depth++) {
      layer = await all(layer.map(node => ({...node, fine: depth < inside})));
      if (broken === undefined) console.error(`${depth + 1}걸음: 이야기 ${runs}개, 상태 ${seen.size}개, 어긋남 ${found.size}종류, ${((Date.now() - began) / 1000).toFixed(0)}초`);
    }
  } finally {for (const worker of workers) void worker.terminate();}
  return found;
}

// ---- 검사가 살아 있는지: main.ts를 한 곳씩 깨서(파일은 그대로 두고 읽은 글만) 정해 둔 어긋남이 나오는지 본다.
const BREAKS = [
  ['자동 저장이 답하지 않은 임시저장본을 덮어쓴다', 'tab.dirty && !tab.offered && !tab.locked', 'tab.dirty && !tab.locked', '임시저장된 글이 묻지 않고 지워짐 | saveDraft', [...typed, again, '목록에서 열기', '글 입력']],
  ['서버가 답하기 전에 임시저장본을 지운다', '    const saved: Saved = await json(', '    await dropDraft(tab);\n    const saved: Saved = await json(', '임시저장된 글이 묻지 않고 지워짐 | dropDraft < persist < save · 화면에', typed],
  ['미저장 탭을 묻지 않고 닫는다', 'if (!confirm(`${tabName(tab)}의', 'if (false && !confirm(`${tabName(tab)}의', '임시저장된 글이 묻지 않고 지워짐 | dropDraft < closeTab', typed],
  ['글을 쳐도 자동 저장 시계를 켜지 않는다', '  tab.draftTimer = window.setTimeout(', '  if (false) tab.draftTimer = window.setTimeout(', '33초가 지나도 임시저장되지 않음 | 마지막 편집이 글', ['목록에서 열기', '글 입력']],
  ['다시 열 때 묻지 않는다', "(await refreshDirty(tab) && !confirm('미저장 변경을 버리고 다시 열까요?'))", 'false', '화면의 글이 묻지 않고 닫힘 | load < loading < reopen', ['목록에서 열기', '글 입력']],
  ['로그아웃 때 임시저장본을 지우지 않는다', '  await clearDrafts();', ' ', '로그아웃 뒤에도 임시저장본이 기기에 남음 | 끝까지', [...typed, again]],
  ['저장할 때 답하지 않은 임시저장본을 지운다', 'const aside = !!left && await setDraftAside(left);', 'if (left) await deleteDraft(left.key); const aside = true;', '임시저장된 글이 묻지 않고 지워짐 | persist', [...typed, again, '목록에서 열기', '글 입력']],
  ['옮긴 임시저장본이 원본을 가리켜 열 수 없다', "key: `new:${draft.savedAt}:${draft.docId}`, docId: ''}", 'key: `new:${draft.savedAt}:${draft.docId}`}', '목록의 임시저장본이 열리지 않음', [...typed, again, '목록에서 열기', '글 입력', '저장', again]],
  ['서버가 거절할 수 있는데 삭제 요청 전에 임시저장본을 지운다', "  await json(`/api/documents/${tab.doc.id}`, {method: 'DELETE'", "  await dropDraft(tab);\n  await json(`/api/documents/${tab.doc.id}`, {method: 'DELETE'", '버리지 않은 글의 임시저장본이 지워짐', [...typed, '밖에서 원본 고침']],
  ['내보내기 전에 암호를 묻는다(그 사이 다른 파일이 열릴 수 있다)', 'const [exported, secret] = await Promise.all([editor.exportWithReport(format), hasPassword(editor)]);', 'const secret = await hasPassword(editor), exported = await editor.exportWithReport(format);', '암호 문서가 암호 없이 저장됨 | saveDraft', secret],
  ['내보낼 때 암호 문서인지 보지 않는다', 'if (secret) tab.locked = true;', '', '암호 문서가 암호 없이 저장됨', secret],
  ['이름이 바뀐 문서의 임시저장본을 열지 못한다', 'if (error.status !== 404) throw error;', 'throw error;', '목록의 임시저장본이 열리지 않음', renamed],
];
function change(broken) {
  if (broken === undefined) return undefined;
  const [name, before, after] = BREAKS[broken];
  return text => {
    if (text.split(before).length !== 2) throw new Error(`'${name}': main.ts에서 깰 자리를 하나로 찾지 못했다. check.mjs의 BREAKS를 지금 코드에 맞춘다`);
    return text.replace(before, () => after);
  };
}

if (!isMainThread) {
  process.on('unhandledRejection', () => {});  // 화면이 꺼지거나 편집기가 닫히면 기다리던 약속은 버려진다
  const boot = await readPage(workerData.web, change(workerData.broken));
  parentPort.on('message', async node => parentPort.postMessage(await expand(boot, node).catch(error => ({error}))));
} else {
  const {values} = parseArgs({options: {web: {type: 'string'}, steps: {type: 'string', default: '3'}, inside: {type: 'string', default: '1'}, break: {type: 'boolean'}}});
  const web = resolve(values.web ?? join(HERE, '../../../web')), listed = JSON.parse(readFileSync(join(HERE, 'known.json'), 'utf8'));
  if (values.break) {
    let missed = 0;
    // 암호는 다시 여는 도중에 자동 저장이 끼어들 때만 샌다. 나머지는 조작만 이어도 드러난다.
    for (const [index, [name, , , expected, start]] of BREAKS.entries()) {
      const caught = [...(await explore({web, broken: index, steps: 1, inside: start === secret ? 1 : 0, starts: [start]})).keys()].some(id => id.startsWith(expected) && !(id in listed));  // 알려진 결함과 이름이 같으면 평소 실행이 놓친다
      if (!caught) missed++;
      console.log(`${caught ? '잡음  ' : '놓침  '} ${name}`);
    }
    process.exit(missed ? 1 : 0);
  }
  const found = await explore({web, steps: Number(values.steps), inside: Number(values.inside)});
  const fresh = [...found].filter(([id]) => !(id in listed)), gone = Object.keys(listed).filter(id => !found.has(id));
  for (const [id, one] of fresh) {
    console.log(`\n■ 새 어긋남: ${id}  (${one.count}번${one.phone ? ', 휴대폰에서만' : ''})`);
    for (const line of one.story) console.log(`  ${line}`);
  }
  console.log(`\n새 어긋남 ${fresh.length}종류 · 알려진 어긋남 ${Object.keys(listed).length - gone.length}종류`);
  for (const id of gone) console.log(`이제 나오지 않음(고쳤으면 known.json에서 지운다): ${id}`);
  process.exit(fresh.length || gone.length ? 1 : 0);
}
