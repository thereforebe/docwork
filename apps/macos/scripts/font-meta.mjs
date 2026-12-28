// TTF/OTF/TTC의 name·OS/2 표에서 글꼴 이름·굵기·기울임을 읽는다(글리프는 읽지 않는다).
import fs from 'node:fs';

function utf16be(buf) {
  let s = '';
  for (let i = 0; i + 1 < buf.length; i += 2) s += String.fromCharCode(buf.readUInt16BE(i));
  return s;
}

function readFace(b, base) {
  const numTables = b.readUInt16BE(base + 4);
  const tables = {};
  for (let i = 0; i < numTables; i++) {
    const r = base + 12 + i * 16;
    tables[b.toString('latin1', r, r + 4)] = { off: b.readUInt32BE(r + 8) };
  }
  const names = {}; // nameID -> Set
  const nt = tables.name;
  if (nt) {
    const count = b.readUInt16BE(nt.off + 2);
    const strOff = nt.off + b.readUInt16BE(nt.off + 4);
    for (let i = 0; i < count; i++) {
      const r = nt.off + 6 + i * 12;
      const platform = b.readUInt16BE(r), id = b.readUInt16BE(r + 6);
      const len = b.readUInt16BE(r + 8), off = strOff + b.readUInt16BE(r + 10);
      if (platform !== 3 && platform !== 0) continue; // Windows·Unicode 항목만(UTF-16BE)
      const v = utf16be(b.subarray(off, off + len)).replace(/\0/g, '').trim();
      if (v) (names[id] ??= new Set()).add(v);
    }
  }
  let weight = 400, italic = false;
  if (tables['OS/2']) {
    const rawWeight = b.readUInt16BE(tables['OS/2'].off + 4);
    if (rawWeight >= 1 && rawWeight <= 1000) weight = rawWeight;
    italic = (b.readUInt16BE(tables['OS/2'].off + 62) & 1) === 1;
  }
  const first = (id) => (names[id] ? [...names[id]][0] : '');
  const families = [...(names[16] ?? []), ...(names[1] ?? [])];
  return {
    family: first(16) || first(1),
    style: first(17) || first(2) || 'Regular',
    fullName: first(4),
    postscriptName: first(6),
    aliases: [...new Set([...families, ...(names[4] ?? [])])],
    weight,
    slant: italic ? 'italic' : 'normal',
  };
}

// cmap format 4에서 글리프 수를 넘는 번호를 0(.notdef)으로 바꾼다(제자리 수정, 크기 불변).
// 1995년 한양 글꼴(H2*.TTF)은 0xFFFF를 넣어 두어 Chromium의 글꼴 검사기(OTS)가 글꼴 전체를 거부한다.
// 반환: 고친 항목 수. TTC는 다루지 않는다.
export function patchCmapGlyphRange(b) {
  if (b.toString('latin1', 0, 4) === 'ttcf') return 0;
  const numTables = b.readUInt16BE(4);
  const tables = {};
  for (let i = 0; i < numTables; i++) {
    const r = 12 + i * 16;
    tables[b.toString('latin1', r, r + 4)] = b.readUInt32BE(r + 8);
  }
  if (tables.cmap === undefined || tables.maxp === undefined) return 0;
  const numGlyphs = b.readUInt16BE(tables.maxp + 4);
  const cmap = tables.cmap;
  let fixed = 0;
  const seen = new Set();
  for (let i = 0, n = b.readUInt16BE(cmap + 2); i < n; i++) {
    const sub = cmap + b.readUInt32BE(cmap + 4 + i * 8 + 4);
    if (seen.has(sub) || b.readUInt16BE(sub) !== 4) continue;
    seen.add(sub);
    const len = b.readUInt16BE(sub + 2);
    const segX2 = b.readUInt16BE(sub + 6);
    const endCodes = sub + 14, startCodes = endCodes + segX2 + 2, idDeltas = startCodes + segX2, idRangeOffsets = idDeltas + segX2;
    for (let s = 0; s < segX2 / 2; s++) {
      const end = b.readUInt16BE(endCodes + s * 2), start = b.readUInt16BE(startCodes + s * 2);
      const delta = b.readUInt16BE(idDeltas + s * 2), roPos = idRangeOffsets + s * 2, ro = b.readUInt16BE(roPos);
      if (start > end) continue;
      if (ro === 0) {
        // 한 글자 구간(대표적으로 종결 구간 0xFFFF가 idDelta 0으로 65535를 가리키는 경우)은 idDelta로 0번에 보낸다.
        if (start === end && ((start + delta) & 0xffff) >= numGlyphs) {
          b.writeUInt16BE((0x10000 - start) & 0xffff, idDeltas + s * 2);
          fixed++;
        }
        continue;
      }
      for (let c = start; c <= end; c++) {
        const p = roPos + ro + (c - start) * 2;
        if (p + 2 > sub + len) break;
        const raw = b.readUInt16BE(p);
        if (raw !== 0 && ((raw + delta) & 0xffff) >= numGlyphs) {
          b.writeUInt16BE(0, p);
          fixed++;
        }
      }
    }
  }
  return fixed;
}

export function readFontFaces(file) {
  const b = fs.readFileSync(file);
  const tag = b.toString('latin1', 0, 4);
  if (tag === 'ttcf') {
    const n = b.readUInt32BE(8);
    return Array.from({ length: n }, (_, i) => ({ faceIndex: i, ...readFace(b, b.readUInt32BE(12 + i * 4)) }));
  }
  return [{ faceIndex: 0, ...readFace(b, 0) }];
}
