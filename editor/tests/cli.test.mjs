import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const cli = join(root, 'editor/cli.mjs');
const run = (args, env = {}) => spawnSync(process.execPath, [cli, ...args], { cwd: root, encoding: 'utf8', env: { ...process.env, ...env } });

test('--fast는 검사 명령에 쓸 수 없다(빠른 빌드 거부 검사를 건너뛰지 않게)', () => {
  for (const command of [['check-native'], ['verify-local']]) {
    const r = run([...command, '--fast']);
    assert.equal(r.status, 1, command.join(' '));
    assert.match(r.stderr, /--fast는 build·prepare에만 쓴다/);
  }
});

test('docker build가 실패하면 받던 임시 폴더를 지우고 기기 전체 이미지를 정리하지 않는다', () => {
  const bin = mkdtempSync(join(tmpdir(), 'fake-docker-'));
  const calls = join(bin, 'calls');
  // 받은 인자를 적고, --output 대상에 일부 파일을 남긴 채 실패하는 가짜 docker.
  writeFileSync(join(bin, 'docker'), `#!${process.execPath}
const fs=require('fs'),path=require('path');
fs.appendFileSync(${JSON.stringify(calls)},process.argv.slice(2).join(' ')+'\\n');
const out=process.argv.find(a=>a.startsWith('type=local,dest='));
if(out){const dest=out.slice('type=local,dest='.length);fs.mkdirSync(dest,{recursive:true});fs.writeFileSync(path.join(dest,'partial'),'x');}
process.exit(1);
`);
  chmodSync(join(bin, 'docker'), 0o755);
  const editor = join(root, '.generated/editor');
  const leftovers = () => (existsSync(editor) ? readdirSync(editor).filter((n) => n.startsWith('.native-')) : []);
  const before = leftovers();
  const r = run(['build', 'native'], { PATH: bin + delimiter + process.env.PATH, DOCWORK_DOCKER_CACHE: '' });
  assert.equal(r.status, 1);
  assert.deepEqual(leftovers(), before, '실패한 빌드의 .generated/editor/.native-<uuid> 폴더가 남음');
  const lines = readFileSync(calls, 'utf8').trim().split('\n');
  assert.equal(lines.length, 1, `docker는 build 한 번만 불려야 한다: ${lines.join(' | ')}`);
  assert.match(lines[0], /^build --target native-assets /);
});

test('시험만 돌리는 docker 단계는 이미지를 남기지 않는다', () => {
  // 이름 없는 4~9GB 이미지가 돌 때마다 쌓여 Docker 디스크 125GB가 찼다(2026-12-24).
  const bin = mkdtempSync(join(tmpdir(), 'fake-docker-'));
  const calls = join(bin, 'calls');
  writeFileSync(join(bin, 'docker'), `#!${process.execPath}\nrequire('fs').appendFileSync(${JSON.stringify(calls)},process.argv.slice(2).join(' ')+'\\n');\n`);
  chmodSync(join(bin, 'docker'), 0o755);
  const r = run(['verify-local', 'studio-node-tests', 'rust-lint', 'rust-tests'], { PATH: bin + delimiter + process.env.PATH });
  assert.equal(r.status, 0, r.stderr);
  const lines = readFileSync(calls, 'utf8').trim().split('\n');
  assert.equal(lines.length, 3, lines.join(' | '));
  for (const line of lines) assert.match(line, /--output type=cacheonly/);
});

test('prepare는 마지막 빌드 뒤 Dockerfile이 바뀌었거나, 빌드 기록이 없거나 산출물과 맞지 않으면 옛 산출물을 앱에 넣지 않는다', () => {
  // 엔진 식별자는 Dockerfile을 해시하지 않는다(Studio 사슬 캐시 보호). 빌드 명령만 바뀐 뒤의 옛 산출물은 이 기록으로 막는다.
  const temp = mkdtempSync(join(tmpdir(), 'cli-recipe-'));
  cpSync(join(root, 'editor'), join(temp, 'editor'), { recursive: true, filter: (p) => !p.includes(`${join('editor', 'tests')}`) });
  for (const [name, text] of Object.entries({ 'index.html': 'host', 'host.js': 'bridge' })) {
    mkdirSync(join(temp, 'packages/native-host'), { recursive: true });
    writeFileSync(join(temp, 'packages/native-host', name), text);
  }
  writeFileSync(join(temp, 'Dockerfile'), 'FROM scratch\n');
  const bin = mkdtempSync(join(tmpdir(), 'fake-docker-'));
  // --output 대상에 최소 산출물과 manifest를 만들고 성공하는 가짜 docker.
  writeFileSync(join(bin, 'docker'), `#!${process.execPath}
const fs=require('fs'),path=require('path');
const out=process.argv.find(a=>a.startsWith('type=local,dest='));
const dest=out.slice('type=local,dest='.length);
for(const [name,text] of Object.entries({'studio/index.html':process.env.FAKE_STUDIO||'studio','studio/a.wasm':'WASM','sdk/index.js':'SDK','pkg/rhwp.js':'JS','pkg/rhwp_bg.wasm':'WASM'})){
  const file=path.join(dest,name);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,text);
}
import(${JSON.stringify(pathToFileURL(join(temp, 'editor/artifacts.mjs')).href)}).then(m=>m.writeManifest(dest,{profile:'native',editorDir:${JSON.stringify(join(temp, 'editor'))}}));
`);
  chmodSync(join(bin, 'docker'), 0o755);
  const tempCli = (args) => spawnSync(process.execPath, [join(temp, 'editor/cli.mjs'), ...args], {
    cwd: temp, encoding: 'utf8', env: { ...process.env, PATH: bin + delimiter + process.env.PATH, DOCWORK_DOCKER_CACHE: '' },
  });
  const built = tempCli(['build', 'native']);
  assert.equal(built.status, 0, built.stderr);
  const prepared = tempCli(['prepare']);
  assert.equal(prepared.status, 0, prepared.stderr);

  writeFileSync(join(temp, 'Dockerfile'), 'FROM scratch\nRUN true\n');
  const changed = tempCli(['prepare']);
  assert.equal(changed.status, 1, 'Dockerfile이 바뀐 뒤 옛 산출물을 넣음');
  assert.match(changed.stderr, /Dockerfile이 바뀌었다.*npm run editor:native/);

  assert.equal(tempCli(['build', 'native']).status, 0);
  assert.equal(tempCli(['prepare']).status, 0, '다시 빌드하면 넣는다');
  rmSync(join(temp, '.generated/editor/native.build.json'));
  const missing = tempCli(['prepare']);
  assert.equal(missing.status, 1, '빌드 기록 없이 넣음');
  assert.match(missing.stderr, /Dockerfile 기록\(native\.build\.json\)이 없다/);

  for (const broken of ['{broken', 'null']) {
    writeFileSync(join(temp, '.generated/editor/native.build.json'), broken);
    const unreadable = tempCli(['prepare']);
    assert.equal(unreadable.status, 1);
    assert.match(unreadable.stderr, /빌드 기록\(native\.build\.json\)이 깨졌다.*npm run editor:native/);
  }

  // 백업에서 옛 산출물을 되살리면(Dockerfile은 지금 것과 같아도) 기록과 맞지 않아 거부한다.
  const editorDir = join(temp, '.generated/editor');
  assert.equal(tempCli(['build', 'native']).status, 0);
  const second = spawnSync(process.execPath, [join(temp, 'editor/cli.mjs'), 'build', 'native'], {
    cwd: temp, encoding: 'utf8', env: { ...process.env, PATH: bin + delimiter + process.env.PATH, DOCWORK_DOCKER_CACHE: '', FAKE_STUDIO: 'studio v2' },
  });
  assert.equal(second.status, 0, second.stderr);
  const backups = join(temp, '.generated/backups');
  const older = readdirSync(backups).map((d) => join(backups, d, 'editor-native')).find((d) => existsSync(d) && readFileSync(join(d, 'studio/index.html'), 'utf8') === 'studio');
  assert.ok(older, '첫 빌드의 백업');
  renameSync(join(editorDir, 'native'), join(temp, 'newer-native'));
  renameSync(older, join(editorDir, 'native'));
  const restored = tempCli(['prepare']);
  assert.equal(restored.status, 1, '백업에서 되살린 옛 산출물을 넣음');
  assert.match(restored.stderr, /산출물이 빌드 기록과 다르다/);
});

test('verify-local은 실패한 검사와 돌리지 않은 검사를 적는다', (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'cli-step-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  cpSync(join(root, 'editor'), join(temp, 'editor'), { recursive: true, filter: (p) => !p.includes(join('editor', 'tests')) });
  const r = spawnSync(process.execPath, [join(temp, 'editor/cli.mjs'), 'verify-local', 'app-checks'], { cwd: temp, encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /editor\/cli\.mjs check-native 실행 실패 \(1\)/);
  assert.match(r.stdout, /실패: app-checks\n돌리지 않음: .*rust-lint/); // 2026-12-17: clippy를 돌리지 않은 것을 모르고 push했다
  const typo = spawnSync(process.execPath, [join(temp, 'editor/cli.mjs'), 'verify-local', 'lint'], { cwd: temp, encoding: 'utf8' });
  assert.match(typo.stderr, /lint.*rust-lint/s);
  // 인자 없이 부르면 가벼운 검사만 돈다: 전체를 push마다 되풀이해 42분씩 들었다(2026-12-26)
  const light = spawnSync(process.execPath, [join(temp, 'editor/cli.mjs'), 'verify-local'], { cwd: temp, encoding: 'utf8', env: { ...process.env, PATH: '' } });
  assert.match(light.stdout, /실패: docs, python, node, unseen\n돌리지 않음: .*native.*rust-tests/);
  // 하나가 실패해도 나머지 경로를 모두 본다
  for (const path of ['web/src', 'src/docanalyzer/web', 'tools/*.mjs editor/*.mjs', 'tools/engine_test.py']) assert.ok(light.stderr.includes(path), path);
  // --log는 시험마다 이름과 결과를 검사별 파일에 남기고, 실패하면 끝부분을 화면에도 보인다
  mkdirSync(join(temp, 'bin'));
  writeFileSync(join(temp, 'bin/python'), '#!/bin/sh\necho "$PYTEST_ADDOPTS $*"\necho 까닭 >&2\necho "판정 못 함  a.ts:3"\n[ "$1" != -m ]\n', { mode: 0o755 });
  writeFileSync(join(temp, 'bin/npm'), '#!/bin/sh\necho "$NODE_OPTIONS"\nexit 1\n', { mode: 0o755 });
  const logged = spawnSync(process.execPath, [join(temp, 'editor/cli.mjs'), 'verify-local', '--log', 'docs', 'python', 'node'], { cwd: temp, encoding: 'utf8', env: { ...process.env, PATH: join(temp, 'bin') + delimiter + process.env.PATH, DOCWORK_PYTHON: join(temp, 'bin/python') } });
  assert.match(logged.stderr, /까닭/);
  assert.match(logged.stdout, /▶ docs\n판정 못 함  a\.ts:3\n[^]*통과: docs\n실패: python, node/); // 통과한 검사의 안내
  // 가벼운 검사는 함께 돈다: 서로 상대가 시작하기를 기다리므로 차례로 돌면 실패한다
  const meet = (mine, other) => `#!/bin/sh\necho x >> "${join(temp, mine)}"\nfor i in 1 2 3 4 5 6 7 8 9 10; do [ -e "${join(temp, other)}" ] && exit 0; sleep 1; done\nexit 1\n`;
  const meeting = mkdtempSync(join(temp, 'meet-'));
  writeFileSync(join(meeting, 'python'), meet('docs', 'node'), { mode: 0o755 });
  writeFileSync(join(meeting, 'npm'), meet('node', 'docs'), { mode: 0o755 });
  const together = spawnSync(process.execPath, [join(temp, 'editor/cli.mjs'), 'verify-local', '--log', 'docs', 'node'], { cwd: temp, encoding: 'utf8', env: { ...process.env, PATH: meeting + delimiter + process.env.PATH, DOCWORK_PYTHON: join(meeting, 'python') } });
  assert.match(together.stdout, /통과: docs/);
  assert.equal(readFileSync(join(temp, 'docs'), 'utf8'), 'x\n', '같은 검사를 두 번 돌리지 않는다');
  // 신호로 죽은 검사(메모리 부족 등)는 종료 코드가 없다. 통과로 적지 않는다
  writeFileSync(join(meeting, 'python'), '#!/bin/sh\nkill -9 $PPID\n', { mode: 0o755 });
  const killed = spawnSync(process.execPath, [join(temp, 'editor/cli.mjs'), 'verify-local', '--log', 'docs'], { cwd: temp, encoding: 'utf8', env: { ...process.env, DOCWORK_PYTHON: join(meeting, 'python') } });
  assert.match(killed.stdout, /실패: docs/);
  assert.equal(killed.status, 1);
  const folder = join(temp, 'output/verify-local', readdirSync(join(temp, 'output/verify-local'))[0]);
  assert.match(readFileSync(join(folder, 'python.log'), 'utf8'), /-vvv --durations=20 -m pytest -q\n까닭[^]*실행 실패 \(1\)/);
  assert.match(readFileSync(join(folder, 'node.log'), 'utf8'), /--test-reporter=spec/);
});
