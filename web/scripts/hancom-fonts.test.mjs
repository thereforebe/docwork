import test from 'node:test';
import assert from 'node:assert/strict';
import {readPersonalFonts,supplyPersonalFonts} from '../src/hancom-fonts.mjs';
test('글꼴이 없는 NAS는 기존 렌더러를 쓰고 인증·서버 오류는 숨기지 않는다',async()=>{
  assert.equal(await readPersonalFonts(async()=>({status:404,ok:false})),null);
  await assert.rejects(()=>readPersonalFonts(async()=>({status:401,ok:false})),/401/);
});
test('iframe realm에서 읽은 바이트와 faceIndex를 공급하고 revision을 검사한다',async()=>{
  let provider,url;
  const bytes=new ArrayBuffer(4),catalog={revision:'test',faces:[{id:'f',file:'가상 글꼴.ttf',family:'가상 글꼴',faceIndex:1}]};
  const frame={rhwpStudio:{fonts:{setProvider:async p=>{provider=p;}}},fetch:async u=>{url=String(u);return {ok:true,arrayBuffer:async()=>bytes};}};
  await supplyPersonalFonts(frame,catalog,'http://localhost/hancom-fonts/');
  assert.deepEqual(await provider.getSnapshot(),{revision:'test',faces:[{id:'f',family:'가상 글꼴'}]});
  assert.deepEqual(await provider.readFace('f','test'),{bytes,faceIndex:1});
  assert.match(url,/%20/);
  await assert.rejects(()=>provider.readFace('f','old'),/글꼴/);
});
