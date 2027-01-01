import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';

import { isolatedGit } from '../git-env.mjs';
import { APP_CHECKS, MANUAL_CHECKS, checkFailure } from '../app-checks.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
// .githooks/pre-commit은 DOCWORK_RULES_STAGED=1로 부른다. 그때는 작업 트리가 아니라 커밋될 내용(색인)을 읽는다:
// 작업 트리를 읽으면 홈 경로를 스테이징한 뒤 작업 트리만 고친 커밋이 검사를 통과했다(2026-12-11 재현).
const STAGED = process.env.DOCWORK_RULES_STAGED === '1';
function stagedBlobs(cwd, env = process.env) {
  const entries = execFileSync('git', ['ls-files', '-s', '-z'], { cwd, env }).toString().split('\0').filter(Boolean)
    .map((line) => { const [mode, sha] = line.slice(0, line.indexOf('\t')).split(' '); return { mode, sha, path: line.slice(line.indexOf('\t') + 1) }; });
  // 하위 모듈(160000)은 이 저장소에 없는 커밋을 가리켜 읽을 내용이 없다. 목록에는 두어야 readBuffer가 '색인에 없음'으로 막지 않는다.
  const blobs = new Map(entries.filter(({ mode }) => mode === '160000').map(({ path }) => [path, Buffer.alloc(0)]));
  const files = entries.filter(({ path }) => !blobs.has(path));
  const out = execFileSync('git', ['cat-file', '--batch'], { cwd, env, input: files.map((e) => e.sha).join('\n') + '\n', maxBuffer: 1 << 30 });
  let pos = 0;
  for (const { sha, path } of files) {
    const end = out.indexOf(10, pos);
    const [got, type, length] = out.subarray(pos, end).toString().split(' ');
    if (got !== sha || type !== 'blob') throw new Error(`${path}: 색인 항목을 읽지 못함(${got} ${type})`);
    const size = Number(length);
    blobs.set(path, out.subarray(end + 1, end + 1 + size));
    pos = end + 2 + size;
  }
  return blobs;
}
let staged;
function readBuffer(path) {
  if (!STAGED) return readFileSync(join(root, path));
  const blob = (staged ??= stagedBlobs(root)).get(path);
  if (!blob) throw new Error(`${path}: 색인에 없음`);
  return blob;
}
const read = (path) => readBuffer(path).toString('utf8');
const cached = STAGED ? ['--cached'] : [];

test('커밋 전 훅은 색인(커밋될 내용)을 검사한다', () => {
  assert.match(readFileSync(join(root, '.githooks/pre-commit'), 'utf8'), /DOCWORK_RULES_STAGED=1 node --test editor\/tests\/repo-rules\.test\.mjs/);
  const repo = mkdtempSync(join(tmpdir(), 'repo-rules-'));
  execFileSync('git', ['init', '-q'], { cwd: repo, env: isolatedGit });
  writeFileSync(join(repo, 'a.md'), 'kim@icloud.com\n');
  writeFileSync(join(repo, 'b.md'), 'x');
  execFileSync('git', ['add', 'a.md', 'b.md'], { cwd: repo, env: isolatedGit });
  execFileSync('git', ['update-index', '--add', '--cacheinfo', `160000,${'1'.repeat(40)},a.sub`], { cwd: repo, env: isolatedGit }); // 하위 모듈 뒤의 b.md도 제 내용으로 읽는다
  writeFileSync(join(repo, 'a.md'), 'clean\n');
  const blobs = stagedBlobs(repo, isolatedGit);
  assert.deepEqual(personalLines([...blobs].map(([path, buf]) => ({ path, text: buf.toString('utf8') }))), ['a.md:1']);
  assert.equal(blobs.get('b.md').toString(), 'x');
});

test('isolatedGit은 저장소에 묶인 변수만 빼고 인증·설정 전달 변수는 남긴다', () => {
  const given = { GIT_DIR: '/x', GIT_INDEX_FILE: '/x/index', GIT_SSL_CAINFO: '/ca.pem', GIT_CONFIG_COUNT: '0' };
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', `import { isolatedGit } from '${new URL('../git-env.mjs', import.meta.url)}'; console.log(Object.keys(isolatedGit).filter((k) => k in ${JSON.stringify(given)}).sort().join())`],
    { env: { ...process.env, ...given } }).toString().trim();
  assert.equal(out, 'GIT_CONFIG_COUNT,GIT_SSL_CAINFO');
});

test('임시 저장소 시험은 훅이 넘긴 GIT_DIR·GIT_INDEX_FILE의 저장소를 바꾸지 않는다', { skip: process.env.DOCWORK_RULES_CHILD === '1' }, () => {
  const outer = mkdtempSync(join(tmpdir(), 'repo-rules-outer-'));
  execFileSync('git', ['init', '-q'], { cwd: outer, env: isolatedGit });
  const gitDir = join(outer, '.git');
  const env = { ...process.env, GIT_DIR: gitDir, GIT_INDEX_FILE: join(gitDir, 'index'), DOCWORK_RULES_CHILD: '1' };
  delete env.DOCWORK_RULES_STAGED;
  delete env.NODE_TEST_CONTEXT; // 바깥 node --test 안에서 부르면 이 값 때문에 자식이 시험을 돌리지 않는다
  const outerGit = (args) => execFileSync('git', args, { cwd: outer, env: isolatedGit }).toString().trim();
  const self = 'editor/tests/repo-rules.test.mjs';
  // 이 파일은 바깥 저장소를 읽는 시험도 있어 임시 저장소 시험만 고른다. 훅에서는 이 파일만 본다(나머지는 훅이 부르지 않는다).
  const runs = [['--test-name-pattern=^커밋 전 훅은 색인', self], ...(STAGED ? [] : execFileSync('git', ['ls-files', '-co', '--exclude-standard', 'editor/tests/*.test.mjs'], { cwd: root })
    .toString().split('\n').filter((path) => path && path !== self && /['"`](init|clone)['"`]|git (init|clone)/.test(read(path))).map((path) => [path]))];
  if (!STAGED) assert.ok(runs.length > 1, '임시 저장소를 만드는 시험을 찾지 못함');
  for (const args of runs) {
    execFileSync(process.execPath, ['--test', ...args], { cwd: root, env, stdio: 'pipe' });
    assert.deepEqual([outerGit(['ls-files']), outerGit(['for-each-ref']), outerGit(['config', '--bool', 'core.bare'])], ['', '', 'false'],
      `${args.at(-1)}: 임시 저장소에 쓰는 git에 editor/git-env.mjs의 isolatedGit을 env로 넘긴다`);
  }
});

test('앱 화면 점검은 모두 실행 목록이나 수동 목록에 있고 CI는 모든 묶음을 돈다', () => {
  const files = execFileSync('git', ['ls-files', ...(STAGED ? [] : ['-co', '--exclude-standard']), 'apps/macos/scripts/*.cjs', 'apps/ipad/Checks/*.cjs'], { cwd: root })
    .toString().split('\n').filter((path) => path && /app\.whenReady\(/.test(read(path)));
  assert.deepEqual([...Object.values(APP_CHECKS).flat(), ...Object.keys(MANUAL_CHECKS)].sort(), files.sort(),
    '점검을 더하거나 빼면 editor/app-checks.mjs의 APP_CHECKS(자동)나 MANUAL_CHECKS(까닭과 함께)를 고친다');
  const groups = read('.github/workflows/ci.yml').match(/^ +group: \[([^\]]+)\]/m)?.[1].split(/,\s*/);
  assert.deepEqual(groups, Object.keys(APP_CHECKS), 'ci.yml macos 작업의 group을 editor/app-checks.mjs APP_CHECKS의 묶음과 맞춘다');
  assert.ok(groups.length <= 3, '계정의 macOS 동시 실행 한도가 5개라 묶음을 더 늘리면 겹친 실행이 줄을 선다. 새 점검은 있는 묶음에 넣는다');
});

// CI가 돌리지 않아 고장을 몰랐다: 컴파일되지 않는 Swift(PR #43), 패치 통합 시험 3개(PR #79).
const CI_TESTS = [
  [/^tests\/test_\w+\.py$/, 'run: pytest -q'],
  [/^mcp\/test_server\.py$/, 'run: sh mcp/test.sh'],
  [/^editor\/tests\/[\w-]+\.test\.mjs$/, ' editor/tests/*.test.mjs'],
  [/^web\/scripts\/[\w-]+\.test\.mjs$/, ' web/scripts/*.test.mjs'],
  [/^apps\/ipad\/Checks\/scripts\.test\.mjs$/, ' apps/ipad/Checks/scripts.test.mjs'],
  [/^apps\/macos\/test\/[\w-]+\.test\.m?js$/, 'run: npm test --prefix apps/macos'],
  [/^apps\/ipad\/Checks\/(\w+\/)?main\.swift$/, 'node editor/cli.mjs swift-checks'],
];
const MANUAL_TESTS = { 'checks/ipad-ui/EditorUITests.swift': 'apps/ipad/scripts/test-ui.sh' };

test('시험 파일은 모두 CI가 돌린다', () => {
  const ci = read('.github/workflows/ci.yml');
  const files = execFileSync('git', ['ls-files', ...(STAGED ? [] : ['-co', '--exclude-standard'])], { cwd: root }).toString().split('\n')
    .filter((path) => /(^|\/)test_\w+\.py$|-check\.(py|mjs)$|\.test\.[cm]?[jt]s$|Tests\.swift$|\/Checks\/(\w+\/)?main\.swift$/.test(path));
  assert.deepEqual(files.filter((path) => !MANUAL_TESTS[path] && !CI_TESTS.some(([pattern, command]) => pattern.test(path) && ci.includes(command))), [],
    'ci.yml에 이 시험을 돌리는 단계를 두고 CI_TESTS에 적는다. 기기가 필요한 시험만 MANUAL_TESTS에 실행 명령과 함께 적는다');
  const checks = files.filter((path) => path.endsWith('/main.swift')).map((path) => path.replace('apps/ipad/', '../'));
  assert.deepEqual(checks.filter((path) => !read('editor/cli.mjs').includes(`'${path}'`)), [], 'editor/cli.mjs SWIFT_CHECKS에 점검과 함께 컴파일할 앱 소스를 적는다');
});

const ciChecks = (text) => [...new Set([...text.matchAll(/--target[ =]([\w-]+)|npm run ([\w:]+)|npm test --prefix ([\w/]+)|cli\.mjs (?:verify-local )?([\w-]+)|(?:python3?|sh|node) (?!editor\/cli\.)([\w/.-]+\.(?:py|sh|mjs))|run: (pytest)/g)]
  .map((match) => match.slice(1).find(Boolean)))];

// 빠진 검사가 push 뒤에 실패했다(2026-11-14 runtime 이미지, 12-17 clippy, 12-22 앱 점검). PowerShell 검사는 Mac에 pwsh가 없어 뺀다.
test('verify:local -- all은 CI가 돌리는 검사를 모두 돈다', () => {
  const gates = read('editor/cli.mjs').match(/^const GATES=\{$[\s\S]+?^\};$/m)?.[0] ?? '';
  assert.deepEqual(ciChecks(read('.github/workflows/ci.yml')).filter((name) => !gates.includes(`'${name}'`)), [],
    'CI에 더한 검사를 editor/cli.mjs GATES에도 더한다');
  assert.deepEqual(ciChecks('run: python3 tools/a.py\nrun: node tools/b.mjs\nrun: docker build --target=c .\nrun: docker build . --target d\nrun: node editor/cli.mjs e\nrun: node editor/cli.mjs verify-local f'), ['tools/a.py', 'tools/b.mjs', 'c', 'd', 'e', 'f']);
});

test('한글이 든 .ps1은 UTF-8 BOM으로 저장한다', () => {
  const files = execFileSync('git', ['ls-files', '*.ps1'], { cwd: root }).toString().split('\n').filter(Boolean);
  assert.deepEqual(files.filter((path) => /^(?!\ufeff)[^]*[^\0-\x7f]/.test(read(path))), [], 'BOM이 없으면 PowerShell 5.1이 한글을 깨뜨린다');
});

// 점검이 환경을 직접 만든 자리. 화면이 작은 CI에서만 깨지거나(2026-12-11 memo-check·hancom2022-check의 창 크기),
// 앞 실행이 남긴 자료로 로컬에서만 통과했다(같은 날 window-check의 자동 저장 복구).
function ownEnvironment(text) {
  return text.replace(/check-env\.cjs'\).*$/m, '').match(/new BrowserWindow\(|setPath\('userData'|['"/]\.venv\b|HWP_STATIC\b(?!=)|['"/]static'(?=\)| ?,)/g) ?? [];
}

test('점검의 창·앱 데이터·Python·빌드 확인은 check-env.cjs 하나가 만든다', () => {
  for (const path of [...Object.values(APP_CHECKS).flat(), ...Object.keys(MANUAL_CHECKS), '.claude/skills/verify-hwp-editor/drive.cjs']) {
    const text = read(path);
    assert.deepEqual(ownEnvironment(text), [], `${path}: apps/macos/scripts/check-env.cjs가 돌려주는 checkWindow·staticDir·python을 쓴다(앱 데이터는 불러오기만 하면 빈 폴더다)`);
    const env = text.match(/check-env\.cjs'\)\)?\(('apps\/macos\/static')?[,)]/);
    assert.ok(env, `${path}: const { checkWindow } = require('./check-env.cjs')('apps/macos/static');를 둔다`);
    if (/(server|main)\.js'\)/.test(text)) assert.ok(env[1], `${path}: 앱 화면을 여는 점검은 check-env.cjs에 'apps/macos/static'을 넘겨 옛 빌드를 막는다`);
  }
  assert.deepEqual(ownEnvironment("new BrowserWindow({ width: 1400 }); app.setPath('userData', dir); join(root, '.venv/bin/python'); listen(path.join(__dirname, '..', 'static'), 1); process.env.HWP_STATIC").length, 5);
});

test('앱 점검 실행기는 결과 없는 종료와 답하지 않은 IPC를 실패로 본다', () => {
  const passed = { status: 0, stdout: '{"ok":true}\n', stderr: "Error: No handler registered for 'start-screen'" };
  assert.equal(checkFailure(passed), null);
  assert.equal(checkFailure({ ...passed, stdout: '{\n "ok": true\n}' }), null);
  assert.match(checkFailure({ ...passed, stdout: '' }), /결과 없이/); // 2026-12-11 memo-check: 창이 먼저 닫혀 판정 없이 0으로 끝남
  assert.match(checkFailure({ ...passed, stderr: "Error: No handler registered for 'pick-save-file'" }), /pick-save-file/); // 2026-12-11 hancom2022-check
  assert.match(checkFailure({ ...passed, status: 1 }), /종료 코드 1/);
});

function hardcodedHomePaths(files) {
  return files.filter(({ text }) => /\/Users\/[a-z]|\/home\/[a-z]|[A-Z]:\\\\?Users\\/i.test(text)).map(({ path }) => path);
}

test('추적하는 코드에 설치 위치(사용자 홈 절대 경로)를 적지 않는다', () => {
  const paths = execFileSync('git', ['ls-files', '*.mjs', '*.cjs', '*.js', '*.ts', '*.py', '*.ps1', '*.sh', '*.swift', ':!editor/patches'], { cwd: root })
    .toString().split('\n').filter(Boolean).filter((p) => p !== 'editor/tests/repo-rules.test.mjs');
  const found = hardcodedHomePaths(paths.map((path) => ({ path, text: read(path) })));
  assert.deepEqual(found, [], '저장소 설치 위치를 하드코딩하지 말고 PowerShell은 $PSScriptRoot, Python은 __file__, Node는 import.meta.url·__dirname 기준으로 계산한다');
});

test('규칙 판정기는 실제 위반을 잡는다', () => {
  assert.deepEqual(hardcodedHomePaths([{ path: 'a.py', text: "p = '/Users/kim/docwork'" }, { path: 'b.ps1', text: 'C:\\Users\\kim' },
    { path: 'c.mjs', text: "join(root, 'Users')" }]), ['a.py', 'b.ps1']);
});

// 공개 저장소(2026-12-08부터): 비공개 경로(.gitignore 목록)와 개인 정보는 추적하지 않는다.
const PERSONAL = /@(?:icloud|gmail|naver|me|hotmail|outlook)\.com\b|\/Users\/(?!runner\b)[a-z][\w.-]*\/|[A-Z]:\\{1,2}Users\\{1,2}[A-Za-z]|\bwindows-(?:f|bc)\b|NightAgain_mac/;
function personalLines(files) {
  return files.flatMap(({ path, text }) => text.split('\n').flatMap((line, i) => (PERSONAL.test(line) ? [`${path}:${i + 1}`] : [])));
}

test('Git 제외 목록의 비공개 경로는 추적하지 않는다', () => {
  const tracked = execFileSync('git', ['ls-files', '-ci', '--exclude-standard'], { cwd: root }).toString().split('\n').filter(Boolean);
  assert.deepEqual(tracked, [], '공개하지 않는 경로가 추적됨: Git 제외 폴더로 옮기고 git rm --cached 한다');
});

test('추적하는 텍스트에 개인 이메일·홈 경로·기기 이름을 적지 않는다', () => {
  const paths = execFileSync('git', ['ls-files', '-z', '--', ':!editor/tests/repo-rules.test.mjs'], { cwd: root }).toString().split('\0').filter(Boolean);
  const files = paths.flatMap((path) => { const buf = readBuffer(path); return buf.includes(0) ? [] : [{ path, text: buf.toString('utf8') }]; });
  assert.deepEqual(personalLines(files), [], '개인 정보는 저장소에 두지 않는다');
  assert.deepEqual(personalLines([{ path: 'a.md', text: 'x\nkim@icloud.com' }, { path: 'b.md', text: '/Users/kim/x' }, { path: 'c.yml', text: '/Users/runner/x' }, { path: 'd.md', text: 'ssh windows-f' }]), ['a.md:2', 'b.md:1', 'd.md:1']);
});

// 앱 시험이 여는 표본은 깨끗한 native 빌드에 있어야 한다. 빌드는 rhwp samples/에서 pipeline.mjs의 sparse 목록만 받으므로
// 로컬에만 남은 표본(2026-12-08 PR #3의 field-01.hwp)을 쓰면 새 PC·CI에서 시험이 표본을 못 찾는다.
function nativeSamples(pipeline) {
  const list = pipeline.match(/const samples=\[([^\]]*)\]/);
  return list ? [...list[1].matchAll(/'([^']+)'/g)].map((m) => m[1].split('/').pop()) : [];
}
function samplesUsed(files) {
  return files.flatMap(({ path, text }) => [...text.matchAll(/openSample\(app, "([^"]+)"\)|studio\/samples\/([\w.-]+)/g)].map((m) => ({ path, name: m[1] || m[2] })));
}
const APP_TEST_FILES = () => execFileSync('git', ['ls-files', 'checks/ipad-ui/*.swift', 'apps/ipad/Checks/*.cjs', 'apps/macos/scripts/*.cjs'], { cwd: root })
  .toString().split('\n').filter(Boolean);

test('앱 시험은 native 빌드에 들어가는 표본만 연다', () => {
  const shipped = nativeSamples(read('editor/pipeline.mjs'));
  assert.ok(shipped.length > 0, 'editor/pipeline.mjs에서 const samples=[...] 목록을 찾지 못함');
  const missing = samplesUsed(APP_TEST_FILES().map((path) => ({ path, text: read(path) }))).filter(({ name }) => !shipped.includes(name));
  assert.deepEqual(missing, [], `표본을 editor/pipeline.mjs의 samples 목록(${shipped.join(', ')})에서 고르거나 그 목록에 더한다`);
  assert.deepEqual(samplesUsed([{ path: 'T.swift', text: 'openSample(app, "field-01.hwp")\nx("apps/ipad/web/studio/samples/biz_plan.hwp")' }]).map((x) => x.name), ['field-01.hwp', 'biz_plan.hwp']);
});

// iPad 편집 화면은 역할별 확장(EditorViewController+<역할>.swift)에 기능을 둔다.
// 본체 파일은 줄 수가 늘지 않게 막는다: PR #5 5936a28이 서버·재로드 처리를 본체에 더해(298→309줄) Codex 지적을 받았다.
// 줄이면 이 값도 낮춘다. 올릴 때는 본체에만 둘 수 있는 것(저장 프로퍼티 등)인지 PR에 적는다.
const IPAD_BASE_MAX_LINES = 238;

test('iPad EditorViewController 본체는 커지지 않는다', () => {
  const lines = read('apps/ipad/HwpEditor/EditorViewController.swift').split('\n').length - 1;
  assert.ok(lines <= IPAD_BASE_MAX_LINES,
    `EditorViewController.swift ${lines}줄 > ${IPAD_BASE_MAX_LINES}: 새 기능은 apps/ipad/HwpEditor/EditorViewController+<역할>.swift 확장에 넣는다`);
});

// 앱이 알리는 rhwp 버전은 lock의 rhwpVersion 하나에서 온다. pipeline.mjs가 그 값을 원본 Cargo.toml과 대조한다.
const RHWP_VERSION_MENTIONS = [
  ['apps/macos/NOTICE.md', /rhwp (\d+\.\d+\.\d+)/g],
  ['apps/macos/main.js', /rhwp (\d+\.\d+\.\d+)/g],
];

function staleRhwpVersions(version, files) {
  return files.flatMap(([path, re, text]) => {
    const found = [...text.matchAll(re)].map((m) => m[1]);
    return found.length ? found.filter((v) => v !== version).map((v) => `${path}: ${v}`) : [`${path}: 표기 없음`];
  });
}

test('앱·문서의 rhwp 버전 표기는 lock의 rhwpVersion과 같다', () => {
  const { rhwpVersion } = JSON.parse(read('editor/upstream.lock.json'));
  assert.match(rhwpVersion, /^\d+\.\d+\.\d+$/);
  assert.deepEqual(staleRhwpVersions('0.9.2', [['a.md', /rhwp (\d+\.\d+\.\d+)/g, 'rhwp 0.9.1']]), ['a.md: 0.9.1'], '판정기가 낡은 표기를 잡아야 한다');
  const files = RHWP_VERSION_MENTIONS.map(([path, re]) => [path, re, read(path)]);
  assert.deepEqual(staleRhwpVersions(rhwpVersion, files), [], `rhwp 버전 표기를 editor/upstream.lock.json의 rhwpVersion(${rhwpVersion})으로 고친다`);
});

// 이름을 여기 적으면 그것이 공개되므로 로컬 Git 설정에서 읽는다. 커밋 훅이 이 시험을 돌린다(설정이 없는 CI에서는 건너뜀).
test('저장소 파일은 비공개 저장소를 언급하지 않는다', (t) => {
  const names = spawnSync('git', ['config', 'docwork.privateNames'], { cwd: root, encoding: 'utf8' }).stdout.trim();
  if (!names) { t.skip('git config docwork.privateNames 없음'); return; }
  const { status, stdout, stderr } = spawnSync('git', ['grep', ...cached, '-nE', names], { cwd: root, encoding: 'utf8' });
  assert.equal(status, 1, `${stdout}${stderr}공개 저장소를 읽는 사람은 열 수 없다. 문장에서 비공개 저장소를 빼고, 필요한 내용은 이 저장소에 적는다`); // 1 = 찾은 것 없음
});

// 글이 가리키는 저장소 파일이 있는지 본다. 파일을 옮기거나 지운 뒤 남은 안내는 에이전트가 없는 길을 찾게 한다.
// 문서에서는 링크와 저장소 경로를, 코드에서는 주석이 가리키는 문서를 본다. src/·tests/의 나머지 경로는 rhwp 원본 트리의 것이라 보지 않는다.
const REPO_PATH = /(?<![\w./@$}+-])(?:(?:\.claude|\.githooks|\.github|apps|checks|docs|editor|hwp-convert|mcp|packages|src\/docanalyzer|tools|web)\/|tests\/(?=test_|fixtures))[\w.@+/-]*\w(?!\/?[\w*<{$+@-]|\.\w)/g;
const ROOT_DOC = /(?<![\w./@-])(?:AGENTS|CLAUDE|NOTICE|README|REGRESSION|TESTS)\.md\b/g;
const GENERATED = /^(?:apps\/macos\/(?:static|dist|node_modules)|apps\/ipad\/(?:web|build)|web\/(?:dist|node_modules)|tools\/HancomSecurityModule|\.claude\/settings(?:\.local)?\.json)(?:\/|$)/;
function deadPaths(files, exists) {
  return files.flatMap(({ path, text }) => {
    const doc = path.endsWith('.md');
    const links = doc ? [...text.matchAll(/\]\((?!https?:|#)([^)#\s]+)(?:#[^)]*)?\)/g)].map((m) => posix.join(posix.dirname(path), m[1])) : [];
    const named = [...text.matchAll(REPO_PATH), ...text.matchAll(ROOT_DOC)].map((m) => m[0]).filter((name) => doc || name.endsWith('.md'));
    return [...new Set([...links, ...named])].filter((name) => !GENERATED.test(name) && !exists(name) && !exists(posix.join(posix.dirname(path), name))).map((name) => `${path}: ${name}`);
  });
}

test('글이 가리키는 저장소 파일은 있다', () => {
  assert.deepEqual(deadPaths([
    { path: 'docs/a.md', text: '[있음](b.md#x) [없음](../c.md) `docs/b.md`\nnode tools/gone.mjs --out x, `apps/macos/static/x` tools/*.py REGRESSION.md' },
    { path: 'tools/x.mjs', text: '// 까닭은 docs/gone.md, 도구는 tools/gone.mjs' },
  ], (name) => name === 'docs/b.md'), ['docs/a.md: c.md', 'docs/a.md: tools/gone.mjs', 'docs/a.md: REGRESSION.md', 'tools/x.mjs: docs/gone.md']);
  const tracked = execFileSync('git', ['ls-files'], { cwd: root }).toString().split('\n').filter(Boolean);
  const known = new Set(tracked.flatMap((name) => name.split('/').map((_, i, all) => all.slice(0, i + 1).join('/'))));
  const files = tracked.filter((name) => /\.(?:md|[cm]?js|ts|py|sh|swift|yml|ps1|cmd)$|(?:^|\/)Dockerfile$/.test(name) && name !== 'editor/tests/repo-rules.test.mjs').map((path) => ({ path, text: read(path) }));
  assert.deepEqual(deadPaths(files, (name) => known.has(name)), [], '없어진 파일을 가리키는 줄은 지우거나 지금 있는 파일로 바꾼다');
});

// 빌드 캐시를 올리다 난 GitHub 오류가 통과한 검사를 실패로 만들지 않게 한다.
test('GitHub 빌드 캐시 올리기는 실패해도 빌드를 멈추지 않는다', () => {
  const exports = ['.github/workflows/ci.yml', 'editor/cli.mjs'].flatMap((path) => [...read(path).matchAll(/--cache-to(?:'?,'| )(type=gha[^\s']*)/g)].map((m) => m[1]));
  assert.ok(exports.length > 0, '--cache-to 표기를 찾지 못함: 이 시험의 정규식을 맞춘다');
  for (const value of exports) assert.match(value, /,ignore-error=true(,|$)/, `--cache-to에 ignore-error=true를 넣는다: ${value}`);
});

test('GitHub 빌드 캐시는 main에서만 올린다', () => {
  const ci = read('.github/workflows/ci.yml');
  assert.match(ci, /^  DOCWORK_CACHE_SAVE: \$\{\{ github\.ref == 'refs\/heads\/main' && '1' \|\| '' \}\}$/m);
  const message = 'PR이 올린 캐시는 그 PR만 쓰면서 main 캐시를 밀어낸다. --cache-to는 DOCWORK_CACHE_SAVE가 있을 때만 붙인다';
  const steps = ci.replaceAll(/\$\{\{ [^}]+ \}\}/g, 'X');
  assert.equal(steps.match(/\$\{DOCWORK_CACHE_SAVE:\+--cache-to \S+\w\}\s/g)?.length, steps.match(/--cache-to/g).length, message);
  assert.match(read('editor/cli.mjs'), /DOCWORK_CACHE_SAVE\?\['--cache-to',[^\]]+\]:\[\]/, message);
});

test('Node 시험은 문서만 바뀐 PR에서도 모두 돈다', () => {
  const step = read('.github/workflows/ci.yml').split(/^ {6}- /m).find((text) => text.includes('node --test editor/tests/*.test.mjs'));
  assert.doesNotMatch(step, /^ *if:/m, '문서를 읽는 시험이 건너뛰어진다. 단계에 if를 달지 않는다');
});

// ci.yml `changes` 작업의 셸을 임시 저장소에서 그대로 돌린다. 정규식만 보면 PR과 push를 가르는 자리가 틀려도 통과한다.
test('앱 빌드와 화면 점검은 앱이 읽지 않는 파일만 바뀐 PR에서만 건너뛴다', () => {
  const ci = read('.github/workflows/ci.yml');
  const script = ci.match(/- id: diff\n[\s\S]*?\n {8}run: \|\n((?:(?: {10}.*)?\n)+)/)[1].replaceAll(/^ {10}/gm, '');
  const repo = mkdtempSync(join(tmpdir(), 'ci-changes-'));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd: repo, env: isolatedGit }).toString().trim();
  git('init', '-q'); mkdirSync(join(repo, 'packages')); writeFileSync(join(repo, 'packages/host.js'), 'host'); git('add', '-A'); git('commit', '-q', '-m', 'base');
  const base = git('rev-parse', 'HEAD'), output = join(repo, '.git', 'output');
  const app = (event, paths, moved) => {
    git('checkout', '-q', '--detach', base);
    for (const path of paths) { mkdirSync(dirname(join(repo, path)), { recursive: true }); writeFileSync(join(repo, path), event + paths); }
    if (moved) git('mv', moved, 'web/moved.js');
    git('add', '-A'); git('commit', '-q', '-m', 'change'); writeFileSync(output, '');
    execFileSync('bash', ['-e', '-c', script], { cwd: repo, stdio: 'pipe', env: { ...isolatedGit, EVENT: event, PR_BASE: base, BEFORE: base, GITHUB_SHA: git('rev-parse', 'HEAD'), GITHUB_OUTPUT: output } });
    return readFileSync(output, 'utf8').match(/^app=(.*)$/m)?.[1];
  };
  const web = ['web/src/main.ts', 'src/docanalyzer/web/app.py', 'tests/test_web.py', 'docs/a.md'];
  assert.equal(app('pull_request', web), 'false');
  assert.equal(app('pull_request', web, 'packages/host.js'), 'true', '앱 파일을 web/로 옮긴 PR');
  for (const path of ['apps/macos/main.js', 'packages/native-host/host.js', 'editor/cli.mjs', 'src/docanalyzer/parsers/hwpx.py', 'src/constraints.txt', 'pyproject.toml', 'Dockerfile', '.github/workflows/ci.yml']) assert.equal(app('pull_request', [...web, path]), 'true', path);
  assert.equal(app('push', web), 'true', 'NAS 배포기는 건너뛴 작업을 통과로 치지 않는다. main push는 모두 돌린다');
  assert.match(ci, /^ {2}native:\n {4}needs: changes\n {4}if: .*needs\.changes\.outputs\.app != 'false'/m, 'macos는 needs: native라 함께 건너뛴다');
});

test('건너뛰는 경로 목록은 main push 필터와 PR의 정규식이 같다', () => {
  const ci = read('.github/workflows/ci.yml');
  const filter = [...ci.match(/paths-ignore: \[(.+)\]/)[1].matchAll(/'([^']+)'/g)].map(([, glob]) => glob.startsWith('**/*') ? `\\${glob.slice(4)}$` : glob.endsWith('/**') ? `^${glob.slice(0, -2)}` : `^${glob}$`).join('|');
  const lists = [...ci.matchAll(/grep -qvE '\(([^']+)\)'; then (code|app)=false/g)].map(([, list, name]) => [name, list]);
  assert.deepEqual(lists.map(([name]) => name), ['code', 'app']);
  assert.equal(lists[0][1], filter, '한쪽만 고치면 문서만 바뀐 main push가 건너뛴 작업뿐인 실행을 만들어 NAS 배포기가 통과한 실행을 놓친다');
  assert.ok(lists[1][1].startsWith(filter + '|'), 'app 목록은 문서 목록을 모두 담는다');
});

test('Node용 WASM은 Studio 단계에 매달리지 않는다', () => {
  const stages = new Map([...read('Dockerfile').matchAll(/^FROM (\S+) AS (\S+)\n([\s\S]*?)(?=^FROM |$(?![\s\S]))/gm)].map(([, from, name, body]) => [name, { from, body }]));
  const chain = [];
  for (let name = [...stages].find(([, { body }]) => body.includes('--out-dir pkg-node'))[0]; stages.has(name); name = stages.get(name).from) chain.push(name);
  assert.ok(!chain.includes('editor-tested'), `${chain.join(' ← ')}: Studio 패치만 바뀐 CI가 빈 cargo 캐시로 엔진 전체를 다시 컴파일한다(50646413648: 1003초). editor-toolchain에서 가른 단계에서 만들어 COPY --from으로 가져온다`);
});

// 에이전트 지침은 AGENTS.md 하나에 있고, 다른 파일은 그 절을 이름으로 가리킨다.
function missingAgentsSections(files, agents) {
  const headings = new Set([...agents.matchAll(/^#+ (.+)$/gm)].map((m) => m[1].trim()));
  return files.flatMap(({ path, text }) => [...text.matchAll(/AGENTS\.md`?(?:의)? ((?:'[^'\n]+'[·, ]*)+)/g)]
    .flatMap((m) => [...m[1].matchAll(/'([^']+)'/g)].map((q) => q[1])).filter((name) => !headings.has(name)).map((name) => `${path}: '${name}'`));
}

test('AGENTS.md 절을 가리키는 글은 있는 절 이름을 쓴다', () => {
  const agents = '# 문서\n## 있는 절\n';
  assert.deepEqual(missingAgentsSections([{ path: 'a', text: "`AGENTS.md`의 '있는 절'·'없는 절'" }], agents), ["a: '없는 절'"]);
  const paths = execFileSync('git', ['ls-files', '*.md', '*.mjs', '*.py', '*.sh', ':!editor/patches', ':!editor/tests/repo-rules.test.mjs'], { cwd: root }).toString().split('\n').filter(Boolean);
  const files = paths.map((path) => ({ path, text: read(path) }));
  assert.deepEqual(missingAgentsSections(files, read('AGENTS.md')), [], 'AGENTS.md 절 이름을 바꾸거나 지우면 가리키는 줄도 고친다');
});

// 병합 관문(tools/pr-review.mjs)이 읽는 꼴이다. 바꾸면 관문이 지적을 놓친다.
test('자동 리뷰 지시문은 병합 관문이 읽는 꼴을 시킨다', () => {
  const prompt = read('.github/claude-review.md');
  for (const shape of ['`[Claude 자동 리뷰]`', '`**[높음] 제목**`', '`**해결 확인 — [높음] 제목**: 근거`', '`**남음 — [높음] 제목**: 근거`']) assert.ok(prompt.includes(shape), shape);
});

test('CLAUDE.md는 AGENTS.md를 불러오는 한 줄만 둔다', () => {
  const paths = execFileSync('git', ['ls-files', 'CLAUDE.md', '**/CLAUDE.md'], { cwd: root }).toString().split('\n').filter(Boolean);
  for (const path of paths) assert.equal(read(path).trim(), '@AGENTS.md', `${path}: 지침 본문은 같은 폴더 AGENTS.md에 쓴다`);
});

// shortcut: tsc의 CommonJS 출력만 알아본다, 다른 생성 파일이 패치에 섞이면 그 표시를 더한다
test('패치에 tsc가 만든 파일이 섞이지 않는다', () => {
  const paths = execFileSync('git', ['ls-files', 'editor/patches/**/*.patch'], { cwd: root }).toString().split('\n').filter(Boolean);
  assert.ok(paths.length > 100, `패치 ${paths.length}개만 찾음`);
  const bad = paths.filter((path) => /^\+Object\.defineProperty\(exports, "__esModule"/m.test(read(path)));
  assert.deepEqual(bad, [], '.ts에서 만들어진 .js(PR #27의 action-runtime.js처럼): 펼친 트리에서 지우고 node tools/patch-stack.mjs export로 다시 쓴다');
});
