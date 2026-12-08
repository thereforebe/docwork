// 합성 NAS 서버에서 개인 글꼴 목록→CanvasKit→실제 글꼴 바이트 공급을 확인한다.
const {app,BrowserWindow}=require('electron');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const assert=require('node:assert/strict');
app.setPath('userData',fs.mkdtempSync(path.join(os.tmpdir(),'nas-fonts-browser-')));
app.whenReady().then(async()=>{
  const win=new BrowserWindow({show:false,width:1200,height:900,webPreferences:{backgroundThrottling:false}});
  try{
    await win.loadURL(process.argv[2]);
    const result=await win.webContents.executeJavaScript(`(async()=>{
      const wait=ms=>new Promise(r=>setTimeout(r,ms));
      document.getElementById('password').value='synthetic-font-password';
      document.getElementById('login-form').requestSubmit();
      for(let i=0;i<120&&document.getElementById('app').hidden;i++)await wait(250);
      if(document.getElementById('app').hidden)throw new Error('합성 로그인 실패');
      document.getElementById('new').click();
      for(let i=0;i<240&&(document.body.classList.contains('busy')||!document.querySelector('iframe'));i++)await wait(250);
      const frame=document.querySelector('iframe')?.contentWindow;
      if(!frame?.rhwpStudio)throw new Error(document.getElementById('message').textContent);
      const catalog=await fetch('/hancom-fonts/manifest.json').then(r=>r.json());
      const state=frame.rhwpStudio.fonts.getState();
      const renderer=frame.rhwpStudio.renderer?.getDiagnostics?.();
      // 글꼴 렌더링에서 쓰는 동일 realm ArrayBuffer를 실제 파일로도 확인한다.
      const response=await frame.fetch('/hancom-fonts/'+encodeURIComponent(catalog.faces[0].file));
      const bytes=await response.arrayBuffer();
      return {state,renderer,faces:catalog.faces.length,fontBytes:bytes.byteLength,message:document.getElementById('message').textContent};
    })()`);
    console.log(JSON.stringify(result));
    assert.ok(result.faces>0&&result.fontBytes>0);
    assert.equal(result.message,'새 문서 · 기본 저장 형식 HWPX');
    assert.equal(result.state.active,true);
    assert.equal(result.state.count,result.faces);
    assert.equal(result.state.lastError,null);
    app.exit(0);
  }catch(error){console.error(error);app.exit(1);}
});
