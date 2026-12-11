import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const cli = join(root, 'editor/cli.mjs');
const run = (args, env = {}) => spawnSync(process.execPath, [cli, ...args], { cwd: root, encoding: 'utf8', env: { ...process.env, ...env } });

test('--fast는 검사 명령에 쓸 수 없다(빠른 빌드 거부 검사를 건너뛰지 않게)', () => {
  for (const command of [['check-native'], ['verify-local'], ['verify-native']]) {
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
