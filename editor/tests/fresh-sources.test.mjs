import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,mkdirSync,mkdtempSync,rmSync,statSync,utimesSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {isolatedGit} from '../git-env.mjs';
import {withFreshSources} from '../fresh-sources.mjs';

// 브랜치마다 이미지 층의 소스는 옛 시각을 지닌다. target의 산출물보다 오래됐어도 내용이 앞 빌드와 다르면 새로 보여야 한다(#112).
test('앞 빌드와 내용이 다른 소스만 새 시각을 받고, 끊긴 빌드 뒤에는 모두 받는다',()=>{
  const dir=mkdtempSync(join(tmpdir(),'fresh-sources-')),state=join(dir,'target/state.json');
  const layer=files=>{for(const [name,text] of Object.entries(files)){writeFileSync(join(dir,name),text);utimesSync(join(dir,name),1000,1000);}};
  const fresh=()=>['samples/c.hwpx','src/a.rs','src/b.rs'].filter(name=>statSync(join(dir,name)).mtimeMs>1e9);
  const build=(files,work=()=>{})=>{layer(files);withFreshSources(dir,state,work);return fresh();};
  try{
    assert.equal(spawnSync('git',['init','-q',dir],{env:isolatedGit}).status,0);
    for(const name of ['src','samples'])mkdirSync(join(dir,name));
    const main={'samples/c.hwpx':'1','src/a.rs':'1','src/b.rs':'1'},branch={...main,'src/a.rs':'2'},all=Object.keys(main);
    assert.deepEqual(build(main),all,'기록이 없으면 모두');
    assert.deepEqual(build(main),[],'같은 소스는 다시 컴파일하지 않는다');
    assert.deepEqual(build(branch),['src/a.rs']);
    assert.deepEqual(build(main),['src/a.rs'],'앞서 만든 층으로 돌아와도 다시 컴파일한다');
    assert.deepEqual(build({...main,'samples/c.hwpx':'2'}),['samples/c.hwpx'],'엔진이 include_bytes!로 안는 표본');
    layer(branch);
    assert.throws(()=>withFreshSources(dir,state,()=>{throw new Error('끊김');}),/끊김/);
    assert.ok(!existsSync(state));
    assert.deepEqual(build(main),all,'끊긴 빌드가 무엇을 남겼는지 모른다');
  }finally{rmSync(dir,{recursive:true,force:true});}
});
