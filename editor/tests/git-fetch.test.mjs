import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {spawn,spawnSync} from 'node:child_process';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {isolatedGit} from '../git-env.mjs';

// GitHub가 응답 머리만 주고 멎는 것을 흉내 낸다. 제한이 없으면 git은 끝없이 기다렸다(51948967575: 61분).
test('빠진 파일을 받다 연결이 멎으면 끊고 다시 받는다',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'git-fetch-')),origin=join(dir,'origin'),work=join(dir,'work');
  const env={...isolatedGit,GIT_CONFIG_GLOBAL:'/dev/null',GIT_CONFIG_NOSYSTEM:'1',GIT_PROJECT_ROOT:dir,GIT_HTTP_EXPORT_ALL:'1'};
  const git=(cwd,...args)=>{const r=spawnSync('git',['-c','user.name=t','-c','user.email=t@example.invalid',...args],{cwd,env,encoding:'utf8'});assert.equal(r.status,0,r.stderr);};
  let stalls=0;
  const server=createServer((request,response)=>{
    if(request.method==='POST'&&stalls>0){stalls--;response.writeHead(200,{'Content-Type':'application/x-git-upload-pack-result'});response.flushHeaders();return;}
    const url=new URL(request.url,'http://localhost'),header=name=>request.headers[name]??'';
    const cgi=spawn('git',['http-backend'],{env:{...env,PATH_INFO:url.pathname,QUERY_STRING:url.search.slice(1),REQUEST_METHOD:request.method,CONTENT_TYPE:header('content-type'),HTTP_CONTENT_ENCODING:header('content-encoding'),GIT_PROTOCOL:header('git-protocol')}});
    const chunks=[];request.pipe(cgi.stdin);cgi.stdout.on('data',chunk=>chunks.push(chunk));
    cgi.on('close',()=>{const all=Buffer.concat(chunks),end=all.indexOf('\r\n\r\n');
      response.writeHead(200,Object.fromEntries(all.subarray(0,end).toString().split('\r\n').map(line=>line.split(': '))));response.end(all.subarray(end+4));});
  });
  // git과 그 자식을 한 묶음으로 끊어야 멎은 받기가 시험을 붙잡지 않는다.
  const run=(command,args)=>new Promise(resolve=>{const child=spawn(command,args,{cwd:work,env,detached:true,stdio:['ignore','ignore','inherit']});
    const timer=setTimeout(()=>process.kill(-child.pid,'SIGKILL'),15_000);child.on('close',(code,signal)=>{clearTimeout(timer);resolve(code??signal);});});
  try{
    mkdirSync(join(origin,'docs'),{recursive:true});mkdirSync(work);
    writeFileSync(join(origin,'a.txt'),'a');writeFileSync(join(origin,'docs/b.txt'),'b');
    for(const args of [['init','-q'],['add','.'],['commit','-qm','x'],['config','uploadpack.allowFilter','true'],['config','uploadpack.allowAnySHA1InWant','true']])git(origin,...args);
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    git(work,'init','-q');git(work,'remote','add','origin',`http://127.0.0.1:${server.address().port}/origin/.git`);git(work,'config','core.sparseCheckout','true');
    writeFileSync(join(work,'.git/info/sparse-checkout'),'/*\n!/docs/\n');
    assert.equal(await run('git',['fetch','-q','--depth','1','--filter=blob:none','origin','HEAD']),0);
    assert.equal(await run('git',['checkout','-q','--detach','FETCH_HEAD']),0);
    assert.ok(!existsSync(join(work,'docs/b.txt')));
    writeFileSync(join(work,'.git/info/sparse-checkout'),'/*\n');stalls=1;
    const module=JSON.stringify(new URL('../git-fetch.mjs',import.meta.url).href);
    assert.equal(await run(process.execPath,['--input-type=module','-e',`import {fetchingGit} from ${module};process.exitCode=fetchingGit(['read-tree','-mu','HEAD'],{seconds:1}).status;`]),0);
    assert.equal(stalls,0,'멎은 응답을 거치지 않았다');
    assert.ok(existsSync(join(work,'docs/b.txt')));
  }finally{server.closeAllConnections();server.close();rmSync(dir,{recursive:true,force:true});}
});
