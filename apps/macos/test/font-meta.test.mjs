import test from 'node:test';
import assert from 'node:assert';
import { patchCmapGlyphRange } from '../scripts/font-meta.mjs';

// maxp(글리프 5개)와 cmap format 4 두 구간: 'A'→1, 종결 구간 0xFFFF는 idDelta 0(→65535, 잘못된 값)
function fontWithBadTerminalSegment() {
  const b = Buffer.alloc(100);
  b.writeUInt32BE(0x00010000, 0);
  b.writeUInt16BE(2, 4);
  const rec = (i, tag, off, len) => { b.write(tag, 12 + i * 16, 'latin1'); b.writeUInt32BE(off, 12 + i * 16 + 8); b.writeUInt32BE(len, 12 + i * 16 + 12); };
  rec(0, 'cmap', 52, 44);
  rec(1, 'maxp', 44, 6);
  b.writeUInt32BE(0x00005000, 44);
  b.writeUInt16BE(5, 48); // numGlyphs
  b.writeUInt16BE(0, 52); b.writeUInt16BE(1, 54); // cmap version, numTables
  b.writeUInt16BE(3, 56); b.writeUInt16BE(1, 58); b.writeUInt32BE(12, 60);
  const sub = 64;
  b.writeUInt16BE(4, sub); b.writeUInt16BE(32, sub + 2); b.writeUInt16BE(4, sub + 6); // format, length, segCountX2
  b.writeUInt16BE(0x41, sub + 14); b.writeUInt16BE(0xffff, sub + 16); // endCode
  b.writeUInt16BE(0x41, sub + 20); b.writeUInt16BE(0xffff, sub + 22); // startCode
  b.writeUInt16BE((1 - 0x41) & 0xffff, sub + 24); b.writeUInt16BE(0, sub + 26); // idDelta
  return { b, idDelta1: sub + 26, idDelta0: sub + 24 };
}

test('종결 구간 0xFFFF의 잘못된 idDelta를 0번 글리프로 고치고 정상 구간은 그대로 둔다', () => {
  const { b, idDelta0, idDelta1 } = fontWithBadTerminalSegment();
  assert.strictEqual(patchCmapGlyphRange(b), 1);
  assert.strictEqual(b.readUInt16BE(idDelta1), 1);
  assert.strictEqual(b.readUInt16BE(idDelta0), (1 - 0x41) & 0xffff);
  assert.strictEqual(patchCmapGlyphRange(b), 0); // 두 번째 실행은 변경 없음
});
