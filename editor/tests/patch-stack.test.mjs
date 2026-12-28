import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {execFileSync, spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {readLock, sha256} from '../artifacts.mjs';
import {isolatedGit} from '../git-env.mjs';
import {commitStack, exportStack, foldStack, isPushed} from '../../tools/patch-stack.mjs';

const AREAS = {wasmPatches: 'wasm', sdkPatches: 'sdk', studioPatches: 'studio'};

test('패치 파일과 lock 목록은 누락·중복 없이 일치한다', () => {
  const lock = readLock();
  const names = Object.keys(AREAS).flatMap(key => lock[key]);
  const files = Object.values(AREAS).flatMap(area =>
    readdirSync(new URL(`../patches/${area}/`, import.meta.url)).filter(n => n.endsWith('.patch')).map(n => `${area}/${n}`));
  assert.match(lock.rhwpCommit, /^[0-9a-f]{40}$/);
  assert.equal(new Set(names).size, names.length, '중복 패치 등록');
  assert.deepEqual([...names].sort(), files.sort(), '미등록 또는 누락 패치: 패치 파일을 더하거나 빼거나 이름을 바꾸면 editor/upstream.lock.json 목록과 docs/patch-stack.md 표를 같은 변경에서 고친다');
  const hashes = names.map(name => sha256(readFileSync(new URL('../patches/' + name, import.meta.url))));
  assert.equal(new Set(hashes).size, hashes.length, '내용이 같은 패치');
});

test('lock의 패치는 목록에 맞는 폴더에만 있다', () => {
  const lock = readLock();
  for (const [key, area] of Object.entries(AREAS)) {
    for (const name of lock[key]) assert.match(name, new RegExp(`^${area}/[^/]+\\.patch$`), `${key}: ${name}: 패치는 editor/patches/${area}/에 두고 lock에는 폴더를 포함한 이름으로 적는다`);
  }
  assert.deepEqual(readdirSync(new URL('../patches/', import.meta.url)).filter(n => n.endsWith('.patch')), [], 'editor/patches/ 바로 아래 패치는 어느 단계에도 적용되지 않는다');
});

test('Studio 패치 이름만 -studio.patch로 끝난다', () => {
  const lock = readLock();
  const wrong = [...lock.studioPatches.filter(n => !n.endsWith('-studio.patch')), ...lock.wasmPatches.filter(n => n.endsWith('-studio.patch'))];
  assert.deepEqual(wrong, [], 'Rust 패치는 editor/patches/wasm/<이름>.patch, 같은 기능의 화면 패치는 editor/patches/studio/<이름>-studio.patch로 나눈다');
});

test('Docker WASM 단계는 Rust 패치 폴더만 복사한다', () => {
  const docker = readFileSync(new URL('../../Dockerfile', import.meta.url), 'utf8');
  const beforeWasm = docker.slice(0, docker.indexOf('node editor/pipeline.mjs wasm'));
  const copied = [...beforeWasm.matchAll(/COPY editor\/patches\/(\S+)/g)].map(m => m[1]);
  assert.deepEqual(copied, ['wasm'], 'WASM 층에 Rust 패치 폴더 외의 패치 복사');
});

test('Docker WASM 단계의 lock 사본에는 SDK·Studio 목록이 없다', () => {
  const docker = readFileSync(new URL('../../Dockerfile', import.meta.url), 'utf8');
  assert.match(docker, /\{sdkPatches,studioPatches,studioTests,profiles,\.\.\.wasm\}/);
});

test('Studio 회귀 명령은 SDK 시험도 실행하고 SDK 패치가 그 기대 목록을 맞춘다(리뷰 9)', () => {
  const lock = readLock();
  assert.ok(lock.studioTests.includes('../npm/editor/tests/*.test.mjs'));
  const sdk = lock.sdkPatches.map(name => readFileSync(new URL('../patches/' + name, import.meta.url), 'utf8')).join('');
  assert.match(sdk, /^\+\+\+ b\/npm\/editor\/tests\/transport\.test\.mjs$/m);
});

test('docs/patch-stack.md 표는 lock의 패치마다 한 줄이다', () => {
  const lock = readLock();
  const doc = readFileSync(new URL('../../docs/patch-stack.md', import.meta.url), 'utf8');
  const rows = [...doc.matchAll(/^\|[^|]*`([\w.-]+\.patch)`[^|]*\|/gm)].map(row => row[1]).sort();
  assert.deepEqual(rows, [...lock.wasmPatches, ...lock.sdkPatches, ...lock.studioPatches].map(name => name.split('/').pop()).sort(),
    'docs/patch-stack.md 표: 패치를 더하면 한 줄을 더하고, 빼거나 합치면 그 줄을 지운다');
});

// git apply는 이진 패치의 index 줄에 전체 해시가 없으면 적용하지 못한다(2026-12-11 한자 패치를 손으로 내보내다 생김).
function shortBinaryIndex(patch) {
  return patch.split(/^diff --git /m).filter(part => part.includes('\nGIT binary patch\n') && !/^index [0-9a-f]{40}\.\.[0-9a-f]{40}/m.test(part)).map(part => part.split('\n')[0]);
}

test('이진 파일이 든 패치는 전체 해시를 가진다', () => {
  const lock = readLock();
  const bad = Object.keys(AREAS).flatMap(key => lock[key]).flatMap(name => shortBinaryIndex(readFileSync(new URL('../patches/' + name, import.meta.url), 'latin1')));
  assert.deepEqual(bad, [], '패치 파일은 node tools/patch-stack.mjs export로 다시 쓴다');
  assert.deepEqual(shortBinaryIndex('diff --git a/f b/f\nindex 00000000..cd0c50b3\nGIT binary patch\nliteral 1\n'), ['a/f b/f']);
});

test('patch-stack: 펼친 커밋을 고쳐 내보내면 바뀐 패치만 다시 쓰고, 어긋나면 파일을 되돌린다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'patch-stack-test-')), tree = join(dir, 'tree'), patches = join(dir, 'patches');
  const git = (...args) => execFileSync('git', ['-c', 'core.autocrlf=false', '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], {cwd: tree, env: isolatedGit, stdio: ['ignore', 'pipe', 'pipe']}).toString().trim();
  try {
    for (const path of [tree, join(patches, 'wasm'), join(patches, 'studio')]) mkdirSync(path, {recursive: true});
    const names = ['wasm/a.patch', 'studio/b-studio.patch'];
    const file = join(tree, 'f.txt');
    git('init', '-q'); writeFileSync(file, '1\n2\n3\n4\n5\n6\n7\n8\n9\n'); git('add', '.'); git('commit', '-qm', 'base');
    const base = git('rev-parse', 'HEAD');
    const commitAll = name => { git('add', '.'); git('commit', '-qm', name); };
    writeFileSync(file, 'A\n1\n2\n3\n4\n5\n6\n7\n8\n9\n'); commitAll(names[0]);
    writeFileSync(file, 'A\n1\n2\n3\n4\n5\n6\n7\n8\nB\n'); writeFileSync(join(tree, 'font.bin'), Buffer.from([0, 1, 2, 255])); commitAll(names[1]);
    assert.deepEqual(exportStack(tree, base, patches, names), names);
    assert.deepEqual(shortBinaryIndex(readFileSync(join(patches, names[1]), 'latin1')), []);
    assert.deepEqual(exportStack(tree, base, patches, names), []);

    // 사용자의 diff 설정(색·접두어·변환기)이 패치 형식을 바꾸지 않는다
    for (const [key, value] of [['color.ui', 'always'], ['diff.noprefix', 'true'], ['diff.upper.textconv', 'tr 1-9 a-i <']]) git('config', key, value);
    writeFileSync(join(tree, '.git/info/attributes'), 'f.txt diff=upper\n');
    assert.deepEqual(exportStack(tree, base, patches, names), []);

    // 첫 패치가 줄을 더해도 뒤 패치 파일은 그대로다
    git('checkout', '-q', '--detach', commitStack(tree, base, patches, names.slice(0, 1)));
    writeFileSync(file, 'A\nA2\n1\n2\n3\n4\n5\n6\n7\n8\n9\n'); git('commit', '-qa', '--amend', '-m', names[0]);
    git('apply', '--index', join(patches, names[1])); git('commit', '-qm', names[1]);
    assert.deepEqual(exportStack(tree, base, patches, names), [names[0]]);

    const kept = readFileSync(join(patches, names[0]));
    writeFileSync(join(tree, 'new.txt'), 'x\n');
    assert.throws(() => exportStack(tree, base, patches, names), /새 파일/);
    writeFileSync(file, 'x\n');
    assert.throws(() => exportStack(tree, base, patches, names), /커밋하지 않은 변경/);
    commitAll('이름 없는 커밋');
    assert.throws(() => exportStack(tree, base, patches, names), /이름 없는 커밋/);
    assert.deepEqual(readFileSync(join(patches, names[0])), kept);
  } finally { rmSync(dir, {recursive: true}); }
});

test('patch-stack: 다른 작업 폴더의 패치를 펼친 폴더면 고치지 않고 멈춘다', () => {
  const tree = mkdtempSync(join(tmpdir(), 'patch-stack-other-')), tool = fileURLToPath(new URL('../../tools/patch-stack.mjs', import.meta.url));
  const run = () => spawnSync(process.execPath, [tool, 'export', tree], {encoding: 'utf8', env: isolatedGit});
  try {
    execFileSync('git', ['init', '-q', tree], {env: isolatedGit});
    assert.match(run().stderr, /적혀 있지 않다.*\.git[\\/]docwork-repo/);
    writeFileSync(join(tree, '.git/docwork-repo'), '/other/docwork');
    const result = run();
    assert.equal(result.status, 1);
    assert.match(result.stderr, /node [\\/]other[\\/]docwork[\\/]tools[\\/]patch-stack\.mjs export/);
  } finally { rmSync(tree, {recursive: true}); }
});

test('patch-stack fold: 리뷰 지적을 고치면서 공용 함수를 바꾸면 멈춘다', () => {
  const tree = mkdtempSync(join(tmpdir(), 'patch-stack-shared-'));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], {cwd: tree, env: isolatedGit, stdio: ['ignore', 'pipe', 'pipe']}).toString().trim();
  const write = (shared, other, note = '') => {
    writeFileSync(join(tree, 'src/lib.rs'), `impl P {\n    pub(crate) fn shared(\n        &self,\n    ) -> u8 {\n        // ${note}\n        ${shared}\n    }\n\n    pub fn once(&self) -> u8 { ${other} }\n\n    pub fn many() -> u8 {\n        ${other}\n    }\n\n    fn hidden() -> u8 {\n        ${other}\n    }\n}\n`);
    git('add', '.');
  };
  try {
    git('init', '-q'); mkdirSync(join(tree, 'src'));
    for (const name of ['a', 'b']) writeFileSync(join(tree, `src/${name}.rs`), 'p.shared::<u8>(); hidden(); P::many();\n');
    for (const name of ['c', 'wasm_api']) writeFileSync(join(tree, `src/${name}.rs`), 'p.once();\n');
    writeFileSync(join(tree, 'src/d.rs'), 'impl Q {\n    pub fn many() -> u8 {\n        1\n    }\n}\n'); // 정의가 둘인 이름
    write(1, 1); git('commit', '-qm', 'base'); write(2, 1); git('commit', '-qm', 'wasm/a.patch');

    write(2, 3, '설명'); foldStack(tree, 'wasm/a.patch', []); // 주석만 바뀐 것, 한 곳만 부르는 것, 밖에서 못 부르는 것, 정의가 여럿이라 누구를 부르는지 모르는 것
    write(4, 3);
    const head = git('rev-parse', 'HEAD');
    assert.throws(() => foldStack(tree, 'wasm/a.patch', []), {message: /^  shared: src\/a\.rs, src\/b\.rs$[^]*--shared shared/m});
    assert.equal(git('rev-parse', 'HEAD'), head);
    git('add', '.'); foldStack(tree, 'wasm/a.patch', ['shared']); // 멈춘 fold는 스테이징을 푼다
  } finally { rmSync(tree, {recursive: true}); }
});

test('patch-stack fold: 함수 첫 줄 앞에 끼워 넣기만 해도 공용 함수를 바꾼 것이다', () => {
  const tree = mkdtempSync(join(tmpdir(), 'patch-stack-insert-'));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], {cwd: tree, env: isolatedGit, stdio: ['ignore', 'pipe', 'pipe']}).toString().trim();
  const write = guard => { writeFileSync(join(tree, 'src/lib.rs'), `pub fn guarded() -> u8 {\n${guard}    1\n}\n`); git('add', '.'); };
  try {
    git('init', '-q'); mkdirSync(join(tree, 'src'));
    for (const name of ['a', 'b']) writeFileSync(join(tree, `src/${name}.rs`), 'guarded();\n');
    write(''); git('commit', '-qm', 'base'); writeFileSync(join(tree, 'x'), ''); git('add', '.'); git('commit', '-qm', 'wasm/a.patch');
    write('    return 2;\n');
    assert.throws(() => foldStack(tree, 'wasm/a.patch', []), /guarded: src\/a\.rs, src\/b\.rs/);
  } finally { rmSync(tree, {recursive: true}); }
});

test('patch-stack fold: 이 브랜치로 올린 패치는 커밋을 고쳐 써도 올린 것으로 본다', () => {
  const repo = mkdtempSync(join(tmpdir(), 'patch-stack-pushed-')), file = name => join(repo, 'editor/patches/wasm', name);
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], {cwd: repo, env: isolatedGit, stdio: ['ignore', 'pipe', 'pipe']}).toString().trim();
  const commit = (...args) => { git('add', '.'); git('commit', '-qm', 'x', ...args); };
  try {
    git('init', '-q', '-b', 'fix/a'); mkdirSync(join(repo, 'editor/patches/wasm'), {recursive: true});
    for (const name of ['a.patch', 'b.patch']) writeFileSync(file(name), '1\n');
    commit(); git('update-ref', 'refs/remotes/origin/main', 'HEAD');
    writeFileSync(file('a.patch'), '2\n'); commit();
    assert.equal(isPushed(repo, 'wasm/a.patch'), false); // 아직 올리지 않음
    git('update-ref', 'refs/remotes/origin/fix/a', 'HEAD');
    writeFileSync(file('a.patch'), '3\n'); commit('--amend');
    assert.equal(isPushed(repo, 'wasm/a.patch'), true);
    assert.equal(isPushed(repo, 'wasm/b.patch'), false);
  } finally { rmSync(repo, {recursive: true}); }
});

test('patch-stack fold: 스테이징한 변경만 그 패치에 합치고 작업 트리는 건드리지 않는다', () => {
  // 2026-12-21·23: 합치려고 돌린 git rebase가 시험 중인 폴더의 표본과 소스를 바꾸었다.
  const dir = mkdtempSync(join(tmpdir(), 'patch-stack-fold-')), tree = join(dir, 'tree'), f = join(tree, 'f.txt'), g = join(tree, 'g.txt');
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], {cwd: tree, env: isolatedGit, stdio: ['ignore', 'pipe', 'pipe']}).toString().trim();
  const commit = name => { git('add', '.'); git('commit', '-qm', name); };
  try {
    mkdirSync(tree); git('init', '-q');
    writeFileSync(f, '1\n2\n3\n4\n5\n6\n7\n8\n9\n'); writeFileSync(g, 'g\n'); commit('base');
    writeFileSync(f, 'A\n1\n2\n3\n4\n5\n6\n7\n8\n9\n'); commit('wasm/a.patch');
    writeFileSync(f, 'A\n1\n2\n3\n4\n5\n6\n7\n8\nB\n'); commit('wasm/b.patch');
    writeFileSync(g, 'g\nC\n'); commit('studio/c-studio.patch');
    assert.throws(() => foldStack(tree, 'wasm/a.patch'), /스테이징한 변경이 없다/);

    writeFileSync(f, 'A\nA2\n1\n2\n3\n4\n5\n6\n7\n8\nB\n'); writeFileSync(g, 'g\nC\nC2\n'); git('add', 'f.txt');
    const before = statSync(f).mtimeMs;
    foldStack(tree, 'wasm/a.patch');
    assert.equal(git('log', '--reverse', '--format=%s'), 'base\nwasm/a.patch\nwasm/b.patch\nstudio/c-studio.patch');
    assert.equal(git('show', 'HEAD~2:f.txt'), 'A\nA2\n1\n2\n3\n4\n5\n6\n7\n8\n9');
    assert.equal(git('show', '--format=', '--name-only', 'HEAD~1'), 'f.txt');
    assert.equal(git('status', '--porcelain'), 'M g.txt');
    assert.equal(statSync(f).mtimeMs, before);

    git('commit', '-qam', 'studio/d-studio.patch'); writeFileSync(f, 'A\nA2\n1\n2\n3\n4\n5\n6\n7\n8\nB2\n'); git('add', '.');
    const head = git('rev-parse', 'HEAD');
    assert.throws(() => foldStack(tree, 'wasm/a.patch'), /f\.txt/);
    assert.equal(git('rev-parse', 'HEAD'), head);
    assert.throws(() => foldStack(tree, 'wasm/none.patch'), /wasm\/none\.patch/);
  } finally { rmSync(dir, {recursive: true}); }
});

test('patch-stack fold: 실패한 합치기는 스테이징을 풀어 다음 fold가 다른 패치에 넣지 못하게 한다', () => {
  // 2026-12-28: 부딪쳐 멈춘 fold의 스테이징이 남아, 다른 패치 이름으로 부른 다음 fold가 그 파일을 시험 패치에 넣었다(두 번).
  const dir = mkdtempSync(join(tmpdir(), 'patch-stack-unstage-')), tree = join(dir, 'tree'), f = join(tree, 'f.txt');
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], {cwd: tree, env: isolatedGit, stdio: ['ignore', 'pipe', 'pipe']}).toString().trim();
  const commit = name => { git('add', '.'); git('commit', '-qm', name); };
  try {
    mkdirSync(join(tree, 'skip'), {recursive: true}); git('init', '-q');
    writeFileSync(f, '1\n2\n3\n'); writeFileSync(join(tree, 'skip/s.txt'), 's\n'); commit('base');
    writeFileSync(f, 'A\n1\n2\n3\n'); commit('wasm/a.patch');
    writeFileSync(f, 'B\n1\n2\n3\n'); commit('studio/b-studio.patch');
    git('sparse-checkout', 'set', '--no-cone', '/*', '!/skip/'); // 펼친 트리처럼 받지 않은 파일이 있다
    writeFileSync(f, 'C\n1\n2\n3\n'); git('add', 'f.txt');
    assert.throws(() => foldStack(tree, 'wasm/a.patch'), /wasm\/a\.patch에서 부딪친다[^]*스테이징을 풀었다[^]*git add/);
    assert.equal(git('diff', '--cached', '--name-only'), '');
    assert.equal(git('diff', '--name-status', 'HEAD'), 'M\tf.txt'); // 받지 않은 skip/s.txt가 지워진 것으로 나오지 않는다
    assert.equal(git('ls-files', '-t', 'skip'), 'S skip/s.txt');
    assert.throws(() => foldStack(tree, 'studio/b-studio.patch'), /스테이징한 변경이 없다/);
  } finally { rmSync(dir, {recursive: true}); }
});

test('patch-stack export: 펼친 뒤 저장소의 패치가 바뀌었으면 옛 내용으로 되돌려 쓰지 않고 멈춘다', () => {
  // 2026-12-28: main에 병합된 PR이 고친 패치 셋을, 그 전에 펼친 폴더의 export가 옛 내용으로 되돌렸다.
  const dir = mkdtempSync(join(tmpdir(), 'patch-stack-stale-')), tree = join(dir, 'tree'), patches = join(dir, 'patches'), file = join(tree, 'f.txt');
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], {cwd: tree, env: isolatedGit, stdio: ['ignore', 'pipe', 'pipe']}).toString().trim();
  const commitAll = (name, ...args) => { git('add', '.'); git('commit', '-qm', name, ...args); };
  try {
    for (const path of [tree, join(patches, 'wasm'), join(patches, 'studio')]) mkdirSync(path, {recursive: true});
    const names = ['wasm/a.patch', 'studio/b-studio.patch'];
    git('init', '-q'); writeFileSync(file, '1\n2\n3\n4\n5\n6\n7\n8\n9\n'); commitAll('base');
    const base = git('rev-parse', 'HEAD');
    writeFileSync(file, 'A\n1\n2\n3\n4\n5\n6\n7\n8\n9\n'); commitAll(names[0]);
    writeFileSync(file, 'A\n1\n2\n3\n4\n5\n6\n7\n8\nB\n'); commitAll(names[1]);
    assert.deepEqual(exportStack(tree, base, patches, names), names); // 기록이 없는 폴더는 보지 않고, 내보낸 뒤 기록을 남긴다
    writeFileSync(file, 'A\n1\n2\n3\n4\n5\n6\n7\n8\nB2\n'); commitAll(names[1], '--amend');
    assert.deepEqual(exportStack(tree, base, patches, names), [names[1]]); // 이 폴더가 내보낸 변경은 막지 않는다
    assert.deepEqual(exportStack(tree, base, patches, names), []);
    const exported = git('rev-parse', 'HEAD');
    writeFileSync(file, 'A\n1\n2\n3\n4\n5\n6\n7\n8\nB3\n'); commitAll(names[1], '--amend'); // 내보내기 전에 fold 한 것
    writeFileSync(join(patches, names[0]), 'merged\n'); // 다른 폴더에서 고쳐 병합된 패치
    assert.throws(() => exportStack(tree, base, patches, names), new RegExp(`wasm/a\\.patch[^]*diff ${exported} HEAD > (/|[A-Za-z]:\\\\)[^]*fixes\\.diff[^]*checkout[^]*apply (/|[A-Za-z]:\\\\)[^]*fold`));
    assert.match(git('diff', exported, 'HEAD'), /^\+B3$/m); // 알려 준 명령이 옮길 것을 꺼낸다
    assert.equal(readFileSync(join(patches, names[0]), 'utf8'), 'merged\n');
  } finally { rmSync(dir, {recursive: true}); }
});
