// 파일은 NAS의 기존 /data/hancom-fonts 마운트에서, 바이트는 Studio realm에서 읽는다.
export async function readPersonalFonts(fetcher=globalThis.fetch){
  const response=await fetcher('/hancom-fonts/manifest.json',{cache:'no-cache'});
  if(response.status===404)return null;
  if(!response.ok)throw new Error(`개인 글꼴 목록 읽기 실패 (${response.status})`);
  return response.json();
}
export async function supplyPersonalFonts(frame,catalog,base){
  const {revision,faces}=catalog, byId=new Map(faces.map(f=>[f.id,f]));
  await frame.rhwpStudio.fonts.setProvider({
    async getSnapshot(){return {revision,faces:faces.map(({file,faceIndex,...face})=>face)};},
    async readFace(id,rev,signal){
      const face=byId.get(id);
      if(!face||rev!==revision)throw new Error(`알 수 없는 글꼴: ${id}`);
      const response=await frame.fetch(new URL(encodeURIComponent(face.file),base),{signal});
      if(!response.ok)throw new Error(`글꼴 읽기 실패 (${response.status})`);
      return {bytes:await response.arrayBuffer(),faceIndex:face.faceIndex};
    },
    subscribe(){return ()=>{};},
  });
}
