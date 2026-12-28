'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { writeOpenedFile, saveErrorText } = require('../host-save');

test('Finder로 연 파일에 저장 바이트를 바꿔 넣고 임시 파일을 남기지 않는다', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'opened-file-'));
  const target = path.join(dir, 'a.hwpx');
  fs.writeFileSync(target, 'old');
  assert.strictEqual(await writeOpenedFile(target, new Uint8Array([1, 2, 3])), true);
  assert.deepStrictEqual([...fs.readFileSync(target)], [1, 2, 3]);
  assert.deepStrictEqual(fs.readdirSync(dir), ['a.hwpx']);
});

test('연 파일이 없거나 빈 바이트면 쓰지 않는다', async () => {
  assert.strictEqual(await writeOpenedFile(undefined, new Uint8Array([1])), false);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'opened-file-'));
  const target = path.join(dir, 'a.hwpx');
  fs.writeFileSync(target, 'old');
  assert.strictEqual(await writeOpenedFile(target, new Uint8Array()), false);
  assert.strictEqual(fs.readFileSync(target, 'utf8'), 'old');
});

test('쓰기에 실패하면 원본과 폴더를 그대로 두고 오류를 낸다', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'opened-file-'));
  const target = path.join(dir, 'a.hwpx');
  fs.writeFileSync(target, 'old');
  fs.chmodSync(dir, 0o500); // 폴더에 쓸 수 없어 임시 파일을 못 만든다
  try {
    await assert.rejects(writeOpenedFile(target, new Uint8Array([1])));
  } finally { fs.chmodSync(dir, 0o700); }
  assert.deepStrictEqual(fs.readdirSync(dir), ['a.hwpx']);
  assert.strictEqual(fs.readFileSync(target, 'utf8'), 'old');
});

test('원본 권한을 유지하고 링크로 열었으면 실제 파일을 바꾼다', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'opened-file-'));
  const real = path.join(dir, 'real.hwpx');
  const link = path.join(dir, 'link.hwpx');
  fs.writeFileSync(real, 'old');
  fs.chmodSync(real, 0o600);
  fs.symlinkSync(real, link);
  assert.strictEqual(await writeOpenedFile(link, new Uint8Array([7])), true);
  assert.ok(fs.lstatSync(link).isSymbolicLink(), '링크는 그대로');
  assert.deepStrictEqual([...fs.readFileSync(real)], [7]);
  assert.strictEqual(fs.statSync(real).mode & 0o777, 0o600);
});

test('이름이 한도(APFS 255자)에 가까운 파일에도 저장한다', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'opened-file-'));
  const name = '가'.repeat(245) + '.hwpx'; // 250자
  const target = path.join(dir, name);
  fs.writeFileSync(target, 'old');
  assert.strictEqual(await writeOpenedFile(target, new Uint8Array([1, 2, 3])), true);
  assert.deepStrictEqual([...fs.readFileSync(target)], [1, 2, 3]);
  assert.deepStrictEqual(fs.readdirSync(dir), [name]);
});

test('Finder 태그 같은 확장 속성과 읽기 전용 권한을 저장 뒤에도 유지한다', { skip: process.platform !== 'darwin' }, async () => {
  const { execFileSync } = require('node:child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'opened-file-'));
  const target = path.join(dir, 'a.hwpx');
  fs.writeFileSync(target, 'old-and-longer-than-new');
  execFileSync('xattr', ['-w', 'com.example.tag', 'kept', target]);
  fs.chmodSync(target, 0o400);
  assert.strictEqual(await writeOpenedFile(target, new Uint8Array([1, 2, 3])), true);
  assert.deepStrictEqual([...fs.readFileSync(target)], [1, 2, 3]);
  assert.strictEqual(execFileSync('xattr', ['-p', 'com.example.tag', target], { encoding: 'utf8' }).trim(), 'kept');
  assert.strictEqual(fs.statSync(target).mode & 0o777, 0o400);
  assert.deepStrictEqual(fs.readdirSync(dir), ['a.hwpx']);
});

test('같은 폴더의 두 파일을 같은 ms에 저장해도 둘 다 성공한다', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'opened-file-'));
  const [a, b] = ['a.hwpx', 'b.hwpx'].map((name) => path.join(dir, name));
  fs.writeFileSync(a, 'old');
  fs.writeFileSync(b, 'old');
  const now = Date.now;
  Date.now = () => 1700000000000;
  try {
    assert.deepStrictEqual(await Promise.all([writeOpenedFile(a, new Uint8Array([1])), writeOpenedFile(b, new Uint8Array([2]))]), [true, true]);
  } finally { Date.now = now; }
  assert.deepStrictEqual([...fs.readFileSync(a), ...fs.readFileSync(b)], [1, 2]);
  assert.deepStrictEqual(fs.readdirSync(dir).sort(), ['a.hwpx', 'b.hwpx']);
});

test('저장 실패 까닭에 영문 오류나 임시 파일 경로를 보이지 않는다', () => {
  const text = (code) => saveErrorText(Object.assign(new Error(`${code}: i/o error, rename '/Volumes/a/.hwp-save-1.tmp'`), { code }));
  for (const code of ['EIO', 'ENXIO', 'ETIMEDOUT', 'EBUSY', 'ENAMETOOLONG']) assert.doesNotMatch(text(code), /[A-Za-z/]/, code);
  assert.strictEqual(text('EXDEV'), '알 수 없는 오류입니다(EXDEV).');
  assert.strictEqual(saveErrorText(new Error('까닭')), '까닭');
});

test('같은 파일에 연속 저장을 겹쳐 불러도 마지막 저장이 항상 남는다', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'opened-file-race-'));
  const target = path.join(dir, 'a.hwpx');
  fs.writeFileSync(target, 'init');
  const fsp = require('node:fs/promises');
  const origRename = fsp.rename, origRealpath = fsp.realpath;
  let calls = 0, asked = 0;
  fsp.realpath = async (...args) => {
    if (++asked === 1) await new Promise((r) => setTimeout(r, 40)); // 앞 저장의 실제 경로를 더 늦게 알게 한다
    return origRealpath(...args);
  };
  fsp.rename = async (...args) => {
    const n = ++calls;
    if (n === 1) await new Promise((r) => setTimeout(r, 80)); // 앞 저장이 더 늦게 끝나도록 지연
    return origRename(...args);
  };
  try {
    const p1 = writeOpenedFile(target, new Uint8Array(Buffer.from('first-older')));
    const p2 = writeOpenedFile(target, new Uint8Array(Buffer.from('second-newer')));
    assert.deepStrictEqual(await Promise.all([p1, p2]), [true, true]);
  } finally { fsp.rename = origRename; fsp.realpath = origRealpath; }
  assert.strictEqual(fs.readFileSync(target, 'utf8'), 'second-newer');
});
