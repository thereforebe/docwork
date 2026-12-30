// 화면 밖의 세계: NAS 서버, 이 기기의 저장소(IndexedDB·sessionStorage), 편집기, 시계. 끝나지 않은 일은 모두 `waiting`에 쌓이고
// 부르는 쪽(보통 시험은 settle, 스킬 verify-web-drafts는 check.mjs)이 하나씩 끝낸다. 그래서 어떤 순서도 만들 수 있고, 같은 선택은 늘 같은 결과를 낸다.
import {makeEvent} from './page.mjs';

Error.stackTraceLimit = 30;
const DOC = '보고서.hwpx';
const LOCK = '(열기 암호)', SECRET = '비밀', HML = '(HML)';  // 원본의 종류를 나타내는 낱말. 편집기가 암호 없이 내보내면 LOCK이 빠진다
const idOf = path => `id-${path}`;
const encode = words => new TextEncoder().encode(JSON.stringify(words));
export const decode = bytes => JSON.parse(new TextDecoder().decode(bytes));
const hashOf = words => Buffer.from(words.join('+')).toString('hex');  // 같은 내용이면 같은 해시
const sleep = () => new Promise(resolve => setImmediate(resolve));

export class World {
  constructor(boot, source, {phone = false, from = null} = {}) {
    Object.assign(this, {boot, source, phone, loggedIn: true, files: new Map([[DOC, ['원본']]]), moved: new Map(), backups: new Map(), drafts: new Map(),
      session: new Map(), local: new Map(), clock: 1e12, words: new Map(), broken: [], story: [], choose: () => 0, asking: null, dropped: null, editors: 0});
    if (from) {const {made, ...rest} = from; Object.assign(this, rest, World.prototype.keep.call(rest));}
  }

  // ---- 사용자가 친 글. 한 번 칠 때마다 번호 하나를 받아 끝까지 따라간다.
  type(how) {
    // '버리고 닫기'를 누른 뒤 닫히기까지 몇 ms 사이에 친 글은 그 답에 든 것으로 본다(dropped).
    const editor = this.page.app.active.editor, word = `글${this.words.size + 1}`;
    this.words.set(word, {how, at: this.clock, kept: false, agreed: this.dropped === this.page.app.active, saved: false, killed: false});
    editor.words = [...editor.words, word]; editor.isDirty = true;
    // 편집기 창에서 실제로 나는 사건. 글자가 아니면 편집기가 기본 동작을 막아 input이 없다.
    const events = {글: ['keydown', 'input'], Enter: ['keydown'], 메뉴: ['pointerup'], 붙여넣기: ['paste']}[how];
    for (const type of events) editor.element.contentWindow.dispatchEvent(makeEvent(type, {key: how}));
  }
  /** 버려도 된다고 답했다. 그 조작이 끝날 때까지만 유효하다(endStep): 답한 뒤 다음 물음을 취소하거나 서버가 거절하면 글은 그대로여야 한다. */
  agree(words) {for (const word of words) if (this.words.has(word)) this.words.get(word).consent = true;}
  open() {return this.page ? this.page.app.tabs.filter(tab => tab.editor && !tab.editor.dead) : [];}
  onScreen() {return new Set(this.open().flatMap(tab => tab.editor.words));}
  onDevice() {return new Set([...this.drafts.values()].flatMap(draft => decode(draft.bytes)));}
  onServer() {return new Set([...this.files.values(), ...this.moved.values(), ...[...this.backups.values()].flat()].flat());}

  /** 성질 1·2·6을 사건 하나가 끝날 때마다 본다. 어긴 일은 그 일을 한 코드의 자리(`where`)로 묶는다. */
  inspect(where) {
    const stored = [...this.files.values(), ...[...this.drafts.values()].map(draft => decode(draft.bytes))];
    if (stored.some(list => list.includes(SECRET) && !list.includes(LOCK))) this.fail('암호 문서가 암호 없이 저장됨', where, SECRET);
    const screen = this.onScreen(), device = this.onDevice(), server = this.onServer();
    for (const [word, state] of this.words) {
      if (server.has(word)) state.saved = true;  // 파일이 된 글은 더 따라가지 않는다
      if (state.saved || state.agreed || state.killed) continue;
      if (device.has(word)) {state.kept = true; continue;}
      if (state.consent) {if (state.kept) state.dropped = where; state.kept = false; if (!screen.has(word)) state.agreed = true; continue;}
      if (state.kept) this.fail('임시저장된 글이 묻지 않고 지워짐', `${where} · ${this.offered.has(word) ? '막대에서 묻던 것' : this.shown.has(word) ? '화면에 열린 것' : '목록에만 있던 것'}`, word);
      else if (!screen.has(word)) this.fail('화면의 글이 묻지 않고 닫힘', `${where} · 마지막 편집이 ${state.how}`, word);
    }
  }
  /** 조작 하나가 끝났다. 버리겠다고 답했지만 화면에 남은 글은 버려진 것이 아니므로, 그 기기 사본만 지웠으면 어긋난 것이다. */
  endStep() {
    const screen = this.onScreen(), device = this.onDevice();
    for (const [word, state] of this.words) {
      if (state.dropped && !state.saved && !state.agreed && !state.killed && screen.has(word) && !device.has(word)) this.fail('버리지 않은 글의 임시저장본이 지워짐', state.dropped, word);
      state.consent = false; state.dropped = null;
    }
  }
  /** 조작을 시작할 때 어디에 있던 글인지 적어 둔다. 지워진 글이 무엇이었는지 말하는 데만 쓴다. */
  look() {
    this.offered = new Set(this.page.app.tabs.flatMap(tab => tab.offered ? decode(tab.offered.bytes) : []).filter(word => !this.onScreen().has(word)));
    this.shown = this.onScreen();
  }
  /** 성질 3: 화면을 띄운 채 33초를 가만히 두면, 묻고 있는 것이 없는 한 화면의 글은 모두 기기에 있다. */
  inspectAutosave() {
    const device = this.onDevice();
    for (const tab of this.open()) {
      const told = tab !== this.page.app.active || /암호/.test(this.page.element('autosave').textContent);
      if (tab.offered || tab.draftNote || tab.locked && told) continue;  // 복구·버리기를 묻는 중이거나 임시저장 실패·암호 문서임을 화면에 알림
      for (const word of tab.editor.words) {
        const state = this.words.get(word);
        if (state && Math.max(state.at, this.answered ?? 0) + 33000 <= this.clock && !state.saved && !state.agreed && !device.has(word)) this.fail('33초가 지나도 임시저장되지 않음', `마지막 편집이 ${state.how}`, word);
      }
    }
  }
  fail(what, where, word) {
    Object.assign(this.words.get(word) ?? {}, {agreed: true});  // 한 글은 한 번만 알린다
    this.broken.push({what, where, word, story: [...this.story]});
  }
  /** 지금 도는 main.ts 함수들의 이름. 이름 없는 처리기는 그것이 걸린 단추·사건 이름으로 적는다(줄 번호는 고칠 때마다 달라진다). */
  caller() {
    const names = [];
    for (const [, name, line] of new Error().stack.matchAll(/at (?:async )?(?:(?:Object\.)?([\w$]+) \()?(?:[^\n]*?)main\.ts:(\d+):\d+/g)) {
      let label = name === 'eval' ? '' : name;
      if (!label) for (let i = Number(line) - 3; i >= 0 && !label; i--) {
        const found = this.source[i].match(/^\w*\(?element(?:<\w+>)?\('([\w-]+)'\)\.on\w+|^\s*element\('(version-list)'|^window\.addEventListener\('(\w+)'|^(?:async )?function (\w+)|^const (\w+) = \(/);
        if (found) label = found.slice(1).find(Boolean);
      }
      if (label && names.at(-1) !== label && label !== 'action') names.push(label);
    }
    return names.join(' < ') || '(화면 밖)';
  }

  // ---- 끝나지 않은 일
  wait(channel, label, run, quiet = false) {
    return new Promise((resolve, reject) => {
      const item = {channel, label, quiet, reject, effect: run, run: () => {try {resolve(run());} catch (error) {reject(error);}}};
      this.waiting.push(item);
    });
  }
  heads() {return this.waiting.filter((item, index) => this.waiting.findIndex(other => other.channel === item.channel) === index);}
  finish(item) {
    this.waiting.splice(this.waiting.indexOf(item), 1);
    item.run();
  }
  /** 다른 일에 영향을 주지 않는 조용한 일(목록 읽기 등)은 차례가 오면 바로 끝낸다. */
  async rest() {
    for (;;) {
      await sleep();
      const quiet = this.heads().find(item => item.quiet);
      if (!quiet) return;
      this.finish(quiet);
    }
  }

  /** 부른 일을 차례대로 끝까지. `at`번째 일이 끝나기 앞에 `during`을 끼워 넣는다. 끼워 넣었으면 true. */
  async settle(during, at) {
    for (let count = 0, used = false; ; count++) {
      await this.rest();
      if (during && !used && count === at) {used = true; await during(); await this.rest();}
      const head = this.heads()[0];
      if (!head) return used;
      this.finish(head);
    }
  }
  drain = () => this.settle();
  nextTimer() {return this.timers.filter(timer => timer.delay !== 5000).sort((a, b) => a.due - b.due)[0];}  // 5초는 알림 글 지우기
  ring(timer) {this.timers.splice(this.timers.indexOf(timer), 1); this.clock = Math.max(this.clock, timer.due); timer.run();}
  async pass(time) {
    const until = this.clock + time;
    void this.tick(); await this.drain();
    for (let timer; (timer = this.nextTimer()) && timer.due <= until;) {this.ring(timer); await this.drain();}
    this.clock = Math.max(this.clock, until);
    void this.tick(); await this.drain();
  }

  // ---- 화면 띄우기·끄기
  start() {
    this.waiting = []; this.timers = []; this.calls = []; this.trail = [{screen: 'menu'}]; this.at = 0;
    const store = map => ({getItem: key => map.get(key) ?? null, setItem: (key, value) => {map.set(key, value);}, removeItem: key => {map.delete(key);}});
    const world = this, page = {};
    const mine = run => (...args) => world.page === page || !world.page ? run(...args) : undefined;
    const FakeDate = class extends Date {static now() {return world.clock;}};
    Object.assign(page, this.boot({
      location: {origin: 'https://nas.test', search: '', pathname: '/'}, sessionStorage: store(this.session), localStorage: store(this.local),
      history: {get state() {return world.trail[world.at];}, replaceState(state) {world.trail[world.at] = state;},
        pushState(state) {world.trail = [...world.trail.slice(0, world.at + 1), state]; world.at++;},
        back() {void world.wait('history', '뒤로 이동', () => {if (world.at > 0) {world.at--; page.window.dispatchEvent(makeEvent('popstate', {state: world.trail[world.at]}));}});}},
      indexedDB: this.database(), fetch: (url, options) => this.request(url, options), prompt: () => null,
      confirm: text => this.confirm(text), called: () => this.calls.push(this.caller()),
      matchMedia: query => ({matches: query.includes('max-width') ? this.phone : !this.phone}),
      setTimeout: (run, delay) => {this.timers.push({id: ++this.ids, due: this.clock + delay, delay, run: mine(run)}); return this.ids;},
      clearTimeout: id => {this.timers = this.timers.filter(timer => timer.id !== id);},
      setInterval: (run, delay) => {this.tick = run;},
      Date: FakeDate, URL: Object.assign(function (...args) {return new URL(...args);}, {createObjectURL: () => 'blob:', revokeObjectURL() {}}),
      createEditor: pane => this.wait('editor', '편집기 준비', () => this.editor(pane, page)),
    }));
    page.window.userBack = () => page.history.back();
    this.page = page;
  }
  offered = new Set(); shown = new Set();  // look()가 채운다
  ids = 0; exports = []; exportMs = 0; losses = [];  // 내보낸 형식들, 한 번에 걸리는 시간, 내보낼 때 잃는 내용
  /** 화면을 끈다. 기기에 없는 글은 함께 사라지는 것이 알려진 한계다(자동 저장 간격 30초). */
  kill(keepSession) {
    const device = this.onDevice(), server = this.onServer();
    for (const word of this.onScreen()) if (!device.has(word) && !server.has(word) && this.words.has(word)) this.words.get(word).killed = true;
    this.page = null; this.waiting = [];
    if (!keepSession) this.session = new Map();
    this.left = {...this.keep(), made: this.made?.length ?? 0};
    this.start();
  }
  /** 화면을 끈 뒤에 남는 것 전부. 다시 켠 화면은 이것만 보고 뜨므로, 여기서부터는 앞 이야기를 되풀이하지 않아도 된다. */
  keep() {
    const words = new Map([...this.words].map(([word, state]) => [word, {...state}]));
    return {words, clock: this.clock, answered: this.answered, loggedIn: this.loggedIn, story: [...this.story], ...Object.fromEntries(['files', 'moved', 'backups', 'drafts', 'session', 'local'].map(name => [name, new Map(this[name])]))};
  }

  // ---- IndexedDB: 거래는 만든 순서대로 끝난다(같은 저장소의 쓰기 거래는 겹치지 않는다).
  database() {
    const world = this;
    const transaction = (store, mode) => {
      const made = {}, where = world.calls.shift();
      const act = (label, write, work) => {
        const request = {};
        void world.wait('idb', label, () => {
          if (world.full && label.startsWith('임시저장본 쓰기')) return made.onerror?.();  // 저장 공간이 찼다
          request.result = work(); made.oncomplete?.();
          if (write) world.inspect(where);
        }, !write);
        return request;
      };
      made.objectStore = () => ({
        put: record => act(`임시저장본 쓰기(${record.name})`, true, () => {world.drafts.set(record.key, record);}),
        delete: key => act('임시저장본 지우기', true, () => {world.drafts.delete(key);}),
        clear: () => act('임시저장본 모두 지우기', true, () => {world.drafts.clear();}),
        get: key => act('임시저장본 읽기', false, () => world.drafts.get(key)),
        getAll: () => act('임시저장 목록 읽기', false, () => [...world.drafts.values()]),
      });
      return made;
    };
    return {open: () => {
      const request = {result: {transaction, createObjectStore() {}}};
      void this.wait('idb', '저장소 열기', () => request.onsuccess(), true);
      return request;
    }};
  }

  // ---- 편집기(npm/editor의 계약): 요청은 받은 순서대로 처리하고, 닫으면 기다리던 요청이 모두 거절된다.
  editor(pane, page) {
    const world = this, channel = `editor${++this.editors}`;
    const ask = (label, work, quiet) => editor.dead ? Promise.reject(new Error('Editor destroyed')) : world.wait(channel, label, work, quiet);
    const element = page.document.createElement('iframe'); pane.append(element);
    const editor = {element, words: [], locked: false, isDirty: false, dead: false, replacing: false, onDocumentChanged() {},  // 사람이 치는 글에는 오지 않는 신호
      // 문서가 바뀌는 때와 다 열렸다는 답이 오는 때 사이에 다른 요청이 끼어들 수 있다.
      // Studio는 요청을 받자마자 옛 문서 대신 빈 쪽을 보인다(rhwp-studio main.ts loadBytes의 showBlankPage). 그동안 옛 글에는 칠 수 없다.
      loadFile: (bytes, name, options, where = world.caller()) => (editor.replacing = true, ask('편집기 문서 교체', () => {
        editor.replacing = false;
        const words = decode(bytes); editor.locked = words.includes(LOCK); editor.words = words.filter(word => word !== LOCK); editor.isDirty = false; world.inspect(where);}))
        .then(() => editor.dead ? Promise.reject(new Error('Editor destroyed')) : world.wait(`${channel}-load`, '문서 열림', () => {})),
      newDocument: () => ask('편집기 새 문서', () => {editor.words = []; editor.isDirty = false;}),
      exportWithReport: format => ask('편집기 내보내기', () => {world.exports.push(format); world.clock += world.exportMs; return encode(editor.words);}).then(bytes => ({bytes, contentLoss: {count: world.losses.length, losses: world.losses}})),
      getSaveProtectionState: () => ask('편집기에 암호 묻기', () => {
        if (editor.words.includes(HML)) throw Object.assign(new Error('Unsupported save format'), {code: 'UNSUPPORTED_SAVE_FORMAT'});
        return {requiresPasswordForSave: editor.locked, documentEpoch: 1, changeSeq: 1};
      }),
      // 편집기는 연 암호를 기억하는 문서만 그 암호로 다시 잠가 내보낸다(파일을 열 때 친 암호. 임시저장본을 읽어 들이면 없다).
      exportWithOpenPassword: ({format}) => ask('편집기 암호 내보내기', () => {
        if (!editor.locked) throw Object.assign(new Error('The password-save operation failed.'), {code: 'PASSWORD_SAVE_FAILED'});
        world.exports.push(`sealed ${format}`); world.clock += world.exportMs; return encode([LOCK, ...editor.words]);
      }).then(bytes => ({schemaVersion: 1, exportId: 'e'.repeat(32), documentEpoch: 1, changeSeq: 1, format, protection: 'password-protected',
        bytes, byteCount: bytes.length, contentLoss: {count: world.losses.length, losses: world.losses}})),
      notifySaved: () => ask('편집기에 저장됨 알림', () => {editor.isDirty = false;}),
      commands: {context: () => ask('편집기 상태 묻기', () => ({isDirty: editor.isDirty})), execute: async () => ({ok: true})},
      destroy() {
        const where = world.caller();
        editor.dead = true; element.remove();
        for (const item of world.waiting.filter(item => item.channel.startsWith(channel))) item.reject(new Error('Editor destroyed'));
        world.waiting = world.waiting.filter(item => !item.channel.startsWith(channel));
        world.inspect(where);
      }};
    return editor;
  }

  // ---- 서버(src/docanalyzer/web/storage.py의 save·delete·path_for_id와 같은 거절 규칙)
  request(url, {method = 'GET', headers, body} = {}) {
    const get = name => headers?.get?.(name) ?? headers?.[name] ?? null;
    const quiet = method === 'GET' && !/\/(content|text)/.test(url);
    const label = {GET: '서버에서 받기', PUT: '서버에 저장', POST: '서버에 보내기', DELETE: '서버에서 삭제'}[method];
    return this.wait('server', label, () => {
      const {status = 200, data = {}, words} = this.serve(method, decodeURIComponent(url), get, body);
      return {ok: status < 400, status, headers: {get: name => name === 'ETag' && words ? `"${hashOf(words)}"` : null},
        json: async () => status < 400 ? data : {detail: `서버 답 ${status}`}, arrayBuffer: async () => new Uint8Array(encode(words)).buffer};
    }, quiet);
  }
  serve(method, url, header, body) {
    const {files, backups} = this, doc = path => ({id: idOf(path), path, name: path});
    if (url === '/api/login') {this.loggedIn = true; return {data: {csrf: 'c'}};}
    if (!this.loggedIn) return {status: 401};
    if (url === '/api/logout') {this.loggedIn = false; this.agree(this.onDevice()); return {};}
    if (url === '/api/session') return {data: {csrf: 'c'}};
    if (url === '/api/index/summary') return {data: {total: 0, counts: {}, reasons: {}, last_full: null}};
    if (url.startsWith('/api/folders')) return {data: {folders: [], documents: [...files.keys()].map(doc)}};
    const gone = [...backups.keys()].filter(path => !files.has(path));
    if (url === '/api/deleted-documents') return {data: {total: gone.length, backup_bytes: 0, deleted_bytes: 0,
      items: gone.map(path => ({...doc(path), version: backups.get(path).length - 1, deleted_at: 1, size: 1}))}};
    const save = (path, words) => {
      if (files.has(path)) backups.set(path, [...backups.get(path) ?? [], files.get(path)]);
      files.set(path, words);
      return {data: {...doc(path), hash: hashOf(words), saved: true, indexed: true}};
    };
    const made = url.match(/^\/api\/documents\?path=(.+)$/);
    if (made) return files.has(made[1]) ? {status: 409} : decode(body).includes(LOCK) ? {status: 400} : save(made[1], decode(body));
    const [, path, rest] = url.match(/^\/api\/documents\/id-([^/]+)\/?(.*)$/) ?? [];
    if (!path) throw new Error(`world.mjs가 모르는 서버 요청: ${method} ${url}`);
    const version = rest.match(/^versions\/(\d+)\/restore$/);
    if (version && header('If-None-Match') === '*') return files.has(path) ? {status: 409} : save(path, backups.get(path)[version[1]]);
    if (!files.has(path)) return {status: 404};
    if (method !== 'GET' && header('If-Match') !== `"${hashOf(files.get(path))}"`) return {status: 412};
    if (version) return save(path, backups.get(path)[version[1]]);
    // 암호가 걸린 원본에는 암호 사본만, 암호 없는 원본에는 암호 없는 사본만 받는다.
    if (method === 'PUT') return decode(body).includes(LOCK) !== files.get(path).includes(LOCK) ? {status: 409} : save(path, decode(body));
    if (method === 'DELETE') {backups.set(path, [...backups.get(path) ?? [], files.get(path)]); files.delete(path); return {};}
    if (rest === 'versions') return {data: (backups.get(path) ?? []).map((words, id) => ({id, hash: hashOf(words), created_at: 1, size: 1}))};
    return {data: doc(path), words: files.get(path)};
  }

  // ---- 물음: 무엇을 버리는 데 동의한 것인지는 화면에 적힌 글로 정한다. 모르는 물음은 멈추고 알린다.
  confirm(text) {
    const yes = this.choose(2) === 0, active = this.page.app.active;
    this.story.push(`"${text.split('\n')[0]}" → ${yes ? '확인' : '취소'}`);
    if (yes) {
      if (/미저장 변경을 버리고 닫을까요/.test(text)) this.agree((this.asking ?? active).editor.words);
      else if (/미저장 변경을 버리고 다시 열까요|미저장 변경이 있습니다. 버리고 진행할까요|미저장 변경을 버리고 진행할까요/.test(text)) this.agree(active.editor.words);
      else if (/변경을 버리고 로그아웃할까요/.test(text)) this.agree(this.onScreen());
      else if (!/삭제할까요|되살릴까요|복원할까요|내려받을까요/.test(text)) throw new Error(`world.mjs가 모르는 물음: ${text}`);
    }
    return yes;
  }
}
export {DOC, HML, LOCK, SECRET, hashOf, sleep};
