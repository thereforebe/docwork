// 웹 화면(web/src/main.ts·drafts.ts·ui-helpers.mjs)을 고치지 않고 Node에서 띄우는 최소 브라우저.
// 화면 구조는 web/index.html에서 그대로 읽는다. 없는 id·모르는 선택자·새 import는 조용히 넘기지 않고 오류로 알린다.
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {stripTypeScriptTypes} from 'node:module';

let changes = 0;
const VOID = new Set(['meta', 'input', 'link', 'br', 'img', 'hr']);

class Node {
  constructor(tag) {
    this.tag = tag; this.children = []; this.parent = null; this.attrs = {}; this.listeners = {}; this.dataset = {}; this.text = '';
    this.hidden = false; this.disabled = false; this.inert = false; this.checked = false; this.value = ''; this.files = []; this.classes = new Set();
    this.style = {setProperty() {}};
    const classes = this.classes;
    this.classList = {add: (...names) => {changes++; names.forEach(name => classes.add(name));}, remove: (...names) => {changes++; names.forEach(name => classes.delete(name));},
      contains: name => classes.has(name),
      toggle: (name, on = !classes.has(name)) => {if (on !== classes.has(name)) changes++; if (on) classes.add(name); else classes.delete(name); return on;}};
  }
  set className(value) {changes++; this.classes.clear(); value.split(/\s+/).filter(Boolean).forEach(name => this.classes.add(name));}
  get className() {return [...this.classes].join(' ');}
  get id() {return this.attrs.id;}
  get textContent() {return this.text + this.children.map(child => child.textContent).join('');}
  set textContent(value) {if (this.children.length) changes++; this.children = []; this.text = String(value);}
  set innerHTML(value) {this.textContent = '';}
  setAttribute(name, value) {this.attrs[name] = String(value);}
  getAttribute(name) {return this.attrs[name] ?? null;}
  append(...nodes) {for (const node of nodes) if (typeof node === 'string') this.text += node; else {node.remove(); changes++; node.parent = this; this.children.push(node);}}
  replaceChildren(...nodes) {changes++; for (const child of this.children) child.parent = null; this.children = []; this.text = ''; this.append(...nodes);}
  remove() {if (this.parent) {changes++; this.parent.children = this.parent.children.filter(child => child !== this); this.parent = null;}}
  contains(node) {for (; node; node = node.parent) if (node === this) return true; return false;}
  walk(into = []) {for (const child of this.children) {into.push(child); child.walk(into);} return into;}
  matches(selector) {
    const parts = compiled(selector);
    if (!parts[0](this)) return false;
    let node = this.parent;
    for (const part of parts.slice(1)) {
      while (node && !(node.tag && part(node))) node = node.parent;
      if (!node) return false;
      node = node.parent;
    }
    return true;
  }
  // 화면 구조나 class가 바뀔 때까지 답을 다시 쓴다(updateControls가 한 이야기에서 수백 번 같은 것을 묻는다).
  querySelectorAll(selector) {
    if (this.asked !== changes) {this.asked = changes; this.answers = new Map();}
    if (!this.answers.has(selector)) this.answers.set(selector, this.walk().filter(node => node.matches(selector)));
    return this.answers.get(selector);
  }
  querySelector(selector) {return this.querySelectorAll(selector)[0] ?? null;}
  closest(selector) {for (let node = this; node; node = node.parent) if (node.matches && selector.split(',').some(one => node.matches(one.trim()))) return node; return null;}
  addEventListener(type, listener) {(this.listeners[type] ??= []).push(listener);}
  dispatchEvent(event) {
    event.target ??= this;
    for (let node = this; node; node = node.parent) {
      node[`on${event.type}`]?.(event);
      for (const listener of node.listeners[event.type] ?? []) listener(event);
    }
    return true;
  }
  click() {if (!this.disabled) this.dispatchEvent(makeEvent('click'));}
  focus() {} blur() {} scrollIntoView() {} setPointerCapture() {}
  showModal() {this.open = true;}
  close() {this.open = false;}
  getBoundingClientRect() {return {left: 0, top: 0, width: 330, height: 800};}
}
// 'a .b[c=d]' → 뒤에서부터 견주는 함수들. 쓰는 꼴(태그·#id·.class·[속성]·자손)만 안다.
const known = new Map();
function compiled(selector) {
  if (!known.has(selector)) known.set(selector, selector.trim().split(/\s+/).reverse().map(part => {
    const tests = [];
    const rest = part.replace(/\[([\w-]+)(?:=["']?([^"'\]]*)["']?)?\]|([.#]?)([\w-]+)/g, (all, attr, value, mark, name) => {
      if (attr) {
        const data = attr.startsWith('data-') ? camel(attr.slice(5)) : '';
        tests.push(node => {const own = data ? node.dataset[data] : node.attrs[attr]; return own !== undefined && (value === undefined || own === value);});
      } else tests.push(mark === '.' ? node => node.classes.has(name) : mark === '#' ? node => node.attrs.id === name : node => node.tag === name);
      return '';
    });
    if (rest) throw new Error(`page.mjs가 모르는 선택자: ${selector}`);
    return node => tests.every(test => test(node));
  }));
  return known.get(selector);
}
const camel = name => name.replace(/-(\w)/g, (all, letter) => letter.toUpperCase());
export const makeEvent = (type, extra = {}) => ({type, preventDefault() {this.defaultPrevented = true;}, stopImmediatePropagation() {}, ...extra});

function parse(html) {
  const root = new Node('#document'), stack = [root];
  for (const [, close, tag, rest, text] of html.replace(/<!--[\s\S]*?-->|<!doctype[^>]*>|<svg[\s\S]*?<\/svg>/gi, '').matchAll(/<(\/?)([a-zA-Z][\w-]*)([^>]*)>|([^<]+)/g)) {
    const top = stack.at(-1);
    if (text !== undefined) {if (text.trim()) top.text += text.trim(); continue;}
    if (close) {while (stack.length > 1 && stack.pop().tag !== tag); continue;}
    const node = new Node(tag);
    for (const [, name, value = ''] of rest.matchAll(/([\w-]+)(?:="([^"]*)")?/g)) {
      if (name === 'class') node.className = value;
      else if (name.startsWith('data-')) node.dataset[camel(name.slice(5))] = value;
      else if (['hidden', 'disabled', 'checked'].includes(name)) node[name] = true;
      else {node.attrs[name] = value; if (name === 'value') node.value = value;}
    }
    top.append(node);
    if (tag === 'option' && (!top.value || 'selected' in node.attrs)) top.value = node.attrs.value ?? node.text;  // select의 첫 값
    if (!VOID.has(tag) && !rest.endsWith('/')) stack.push(node);
  }
  return root;
}

// main.ts가 들여오는 것. 목록이 달라지면 멈추고 알린다: 새 모듈이 임시저장에 닿는지 사람이 봐야 한다.
const IMPORTS = {'./hancom-fonts.mjs': 'readPersonalFonts,supplyPersonalFonts', '@rhwp/editor': 'createEditor', './style.css': '',
  './law': 'listWatchedLaws,renderLaw,setupLaw,ymd', './research': 'initResearch,papersSaved,renderView,setupResearch',
  './ui-helpers.mjs': 'badgeOf,crumbParts,expiredDraftKeys,indexSummaryText,jumpTerms,markPieces,openable,parentFolder,periodStart,rangeLabel,rememberRecent,shortTime,unreadableText',
  './drafts': 'clearDrafts,deleteDraft,getDraft,listDrafts,putDraft'};
const INNER = ['tabs', 'active', 'busy', 'closing', 'closeAfterSave', 'folder', 'job', 'checkingDirty', 'csrf'];
const GLOBALS = ['window', 'document', 'location', 'history', 'sessionStorage', 'localStorage', 'indexedDB', 'fetch', 'confirm', 'prompt', 'matchMedia',
  'setTimeout', 'clearTimeout', 'setInterval', 'Date', 'Event', 'CSS', 'URL', 'Blob'];

/** web/ 폴더 하나를 읽어 화면을 만드는 함수를 돌려준다. 화면은 부를 때마다 처음 상태로 새로 뜬다(다시 읽기·강제 종료와 같다). */
export async function readPage(web, change = text => text) {
  const html = readFileSync(join(web, 'index.html'), 'utf8');
  const helpers = await import(pathToFileURL(join(web, 'src/ui-helpers.mjs')));
  const main = change(readFileSync(join(web, 'src/main.ts'), 'utf8'));
  const seen = {};
  for (const [, names = '', from] of main.matchAll(/^import (?:\{([^}]*)\} from )?'([^']+)';$/gm))
    seen[from] = names.split(',').map(name => name.trim()).filter(name => name && !name.startsWith('type ')).sort().join();
  const differs = [...new Set([...Object.keys(seen), ...Object.keys(IMPORTS)])].filter(from => seen[from] !== IMPORTS[from]);
  if (differs.length) throw new Error(`main.ts의 import가 달라졌다(${differs.join(', ')}). page.mjs의 IMPORTS와 스킬의 '검사하는 코드'를 함께 고친다`);
  // 줄 번호를 지켜 오류와 반례가 main.ts의 줄을 가리키게 한다(new Function이 앞에 붙이는 두 줄은 world.mjs가 뺀다).
  const code = (source, name) => stripTypeScriptTypes(source.replace(/^import .*$/gm, '').replace(/^export (?=const|function|async)/gm, '')) + `\n//# sourceURL=${name}\n`;
  const inner = INNER.map(name => `get ${name}() {return ${name};}`).join(', ');
  const drafts = new Function(...GLOBALS, code(readFileSync(join(web, 'src/drafts.ts'), 'utf8'), 'drafts.ts')
    + 'return {putDraft, getDraft, deleteDraft, listDrafts, clearDrafts};');
  const names = Object.values(IMPORTS).join().split(',').filter(Boolean);
  const start = new Function(...GLOBALS, ...names, code(main, 'main.ts') + `return {${inner}, tabName};`);
  return Object.assign(globals => {
    const document = parse(html);
    document.body = document.querySelector('body');
    document.createElement = tag => {
      const node = new Node(tag);
      if (tag === 'iframe') node.contentWindow = new Node('window');
      return node;
    };
    const ids = new Map(document.walk().filter(node => node.attrs.id).map(node => [node.attrs.id, node]));
    document.getElementById = id => ids.get(id) ?? (() => {throw new Error(`index.html에 id="${id}"가 없다`);})();
    document.visibilityState = 'visible';
    const window = new Node('window');
    Object.assign(window, {innerWidth: 1400, setTimeout: globals.setTimeout});
    const all = {...globals, window, document, Event: function (type) {return makeEvent(type);}, CSS: {escape: text => text}, Blob: class {}};
    const given = GLOBALS.map(name => all[name]);
    const nothing = () => {};
    const times = new Map(), shortTime = at => times.get(at) ?? times.set(at, helpers.shortTime(at)).get(at);  // 날짜 꼴 만들기가 느려 한 번만
    // drafts.ts는 저장소를 기다린 뒤에 거래를 만들어 부른 곳이 끊긴다. 부르는 순간의 자리를 적어 둔다.
    const stored = Object.fromEntries(Object.entries(drafts(...given)).map(([name, run]) => [name, (...args) => {globals.called(); return run(...args);}]));
    const modules = {...helpers, shortTime, ...stored, createEditor: globals.createEditor, readPersonalFonts: async () => null, supplyPersonalFonts: nothing,
      listWatchedLaws: nothing, renderLaw: nothing, setupLaw: nothing, ymd: text => text, initResearch: nothing, papersSaved: nothing, renderView: nothing, setupResearch: nothing};
    const app = start(...given, ...names.map(name => modules[name]));
    return {window, document, app, history: globals.history, element: document.getElementById};
  }, {source: main.split('\n')});
}
