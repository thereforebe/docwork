import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = process.env.RHWP_SDK_FIXTURE;
const skip = !root;

async function sdk(request, supported = true) {
  const { RhwpEditor } = await import(pathToFileURL(join(root, 'npm/editor/index.js')).href);
  return new RhwpEditor(null, { request, supports: () => supported });
}

test('SDK는 새 문서 RPC와 보고서 포함 내보내기만 호출한다', { skip }, async () => {
  const calls = [];
  const editor = await sdk(async (method, params) => {
    calls.push([method, params]);
    return method === 'newDocument' ? { pageCount: 1 } : {
      bytes: new Uint8Array([1]), contentLoss: { schemaVersion: 1, outputFormat: params.format, count: 0, losses: [] },
    };
  });
  assert.deepEqual(await editor.newDocument({ skipUnsavedGuard: true }), { pageCount: 1 });
  assert.equal((await editor.exportWithReport('hwpx')).contentLoss.count, 0);
  assert.deepEqual(calls, [['newDocument', { skipUnsavedGuard: true }], ['exportWithReport', { format: 'hwpx' }]]);
  assert.equal(editor._lastDocumentEpoch, null);
});

test('보고서 누락·형식 불일치·잘못된 손실 개수·빈 바이트를 거절한다', { skip }, async () => {
  const valid = { bytes: new Uint8Array([1]), contentLoss: { schemaVersion: 1, outputFormat: 'hwp', count: 0, losses: [] } };
  for (const result of [
    { bytes: valid.bytes },
    { ...valid, bytes: [] },
    { ...valid, bytes: new Uint8Array() },
    { ...valid, contentLoss: { ...valid.contentLoss, outputFormat: 'hwpx' } },
    { ...valid, contentLoss: { ...valid.contentLoss, count: 1 } },
    { ...valid, contentLoss: { ...valid.contentLoss, count: -1 } },
  ]) {
    const editor = await sdk(async () => result);
    await assert.rejects(editor.exportWithReport('hwp'), /Invalid reported export/);
  }
});

test('미지원 capability 또는 형식은 RPC 전에 거절한다', { skip }, async () => {
  let calls = 0;
  const editor = await sdk(async () => { calls++; }, false);
  await assert.rejects(editor.newDocument(), { code: 'CAPABILITY_UNSUPPORTED', message: /docwork-new-document-v1/ });
  await assert.rejects(editor.exportWithReport('hwp'), { code: 'CAPABILITY_UNSUPPORTED', message: /docwork-export-report-v1/ });
  await assert.rejects(editor.exportWithReport('pdf'), /Unsupported export format/);
  assert.equal(calls, 0);
});

test('손실 항목은 삭제하지 않고 호출자에게 그대로 전달한다', { skip }, async () => {
  const report = { schemaVersion: 1, outputFormat: 'hwp', count: 1, losses: [{ reason: 'unsupportedByOutputFormat' }] };
  const editor = await sdk(async () => ({ bytes: new Uint8Array([1]), contentLoss: report }));
  assert.equal((await editor.exportWithReport('hwp')).contentLoss, report);
});

test('SDK 패치는 Studio 진입점·embed 라우팅·capability 목록을 함께 바꾼다', { skip }, () => {
  const read = path => readFileSync(join(root, path), 'utf8');
  const main = read('rhwp-studio/src/main.ts');
  assert.match(main, /wasm\.flushDeferredPagination\(\)/);
  assert.match(main, /if \(!pagination\.ok\)/);
  assert.match(main, /await createNewDocument\(true\)/);
  assert.match(main, /if \(propagateError\) throw error/);
  const runtime = read('rhwp-studio/src/embed/runtime.ts');
  assert.match(runtime, /newDocument: 'docwork-new-document-v1'/);
  assert.match(runtime, /method === 'newDocument' \|\| method === 'exportWithReport'/);
  const caps = text => text.match(/'notify-saved-v1',\s*'docwork-new-document-v1',\s*'docwork-export-report-v1',\s*'document-state-v1'/);
  assert.ok(caps(read('npm/editor/transport.js')));
  assert.ok(caps(read('npm/editor/tests/transport.test.mjs')));
});
