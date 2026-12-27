import { BrowserWindow, session, net } from 'electron';
import { randomUUID } from 'node:crypto';
import { extname, join, relative, isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import { realpath } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { checkOutput, encodeFrames } from './media.ts';
import { streamMedia } from './stream.ts';
import type { Reporter } from './media.ts';
import { readConfig } from '../server/config.ts';

export type Scene={entry:string; duration:number; width:number; height:number; fps:number; query?:Record<string,string>; selector?:string};
export async function projectScene(root:string):Promise<Scene>{
  const config=await readConfig(join(root,'studio','studio.json'));
  const live=config.previews.find(v=>v.type==='live');
  if(!live) throw new Error('作品没有可重绘的实时画面');
  const {width,height}=config.frame;
  return {entry:live.page,duration:config.duration,width,height,fps:config.fps,selector:live.canvasSelector,
    query:{...live.query,[live.sizeParams.width]:String(width),[live.sizeParams.height]:String(height)}};
}

export async function inside(root:string,ref:string) {
  const file=await realpath(join(root,ref));
  const rel=relative(await realpath(root),file);
  if(!rel||rel.startsWith('..')||isAbsolute(rel)) throw new Error('文件位于作品之外');
  return file;
}

// No preload or app cookies. Code can only request files from this isolated work directory.
export async function draw(root:string, scene:Scene, out:string, signal:AbortSignal, report:Reporter) {
  const {width,height,duration,fps}=scene;
  checkOutput(scene);
  if(!Number.isFinite(duration)||duration<=0||duration>14400) throw new Error('画面时长应在 0 到 4 小时内');
  signal.throwIfAborted();
  const isolated=session.fromPartition('renderer-'+randomUUID());
  isolated.setPermissionRequestHandler((_contents,_perm,cb)=>cb(false));
  isolated.setPermissionCheckHandler(()=>false);
  isolated.webRequest.onBeforeRequest((d,cb)=>cb({cancel:!/^film:\/\/work\/|^data:|^blob:/.test(d.url)}));
  isolated.protocol.handle('film',async req=>{
    try {
      const url=new URL(req.url);
      const ref=decodeURIComponent(url.pathname.slice(1));
      if(url.host!=='work'||ref.includes(':')||ref.split(/[\\/]/).some(s=>s.startsWith('.'))) return new Response(null,{status:403});
      const file=await inside(root,ref);
      if(/\.(mp4|webm|m4v|mov|mp3|wav|m4a|ogg)$/i.test(file))return await streamMedia(req,file);
      const res=await net.fetch(pathToFileURL(file).href,{headers:req.headers});
      const headers=new Headers(res.headers);
      if(['.js','.mjs'].includes(extname(file))) headers.set('Content-Type','text/javascript');
      headers.set('Content-Security-Policy',"default-src 'self' data: blob:; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; frame-src 'none'; object-src 'none'; form-action 'none'");
      return new Response(res.body,{status:res.status,headers});
    }catch{return new Response(null,{status:404})}
  });
  const win=new BrowserWindow({show:false,width:640,height:360,webPreferences:{session:isolated,sandbox:true,
    contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}});
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  win.webContents.on('will-navigate',event=>event.preventDefault());
  isolated.on('will-download',event=>event.preventDefault());
  const destroy=()=>{if(!win.isDestroyed())win.destroy()};
  signal.addEventListener('abort',destroy,{once:true});
  let watchdog:NodeJS.Timeout|undefined;
  const arm=()=>{clearTimeout(watchdog);watchdog=setTimeout(destroy,45000)};
  try {
    arm();
    const url=new URL(scene.entry.replaceAll('\\','/'),'film://work/');
    url.search=new URLSearchParams(scene.query??{}).toString();
    await win.loadURL(url.href);
    const evaluate=(js:string)=>win.webContents.executeJavaScript(js);
    for(let i=0;!await evaluate('typeof window.renderFrame === "function" && window.__ready !== false');i++){
      if(i>=300) throw new Error('作品未提供可调用的 renderFrame(t)，请核对入口和素材');
      await delay(50,undefined,{signal});
    }
    async function* frames(){
      const n=Math.max(1,Math.round(duration*fps));
      const selector=JSON.stringify(scene.selector||'canvas');
      for(let i=0;i<n;i++){
        arm();
        signal.throwIfAborted();
        const b64=await evaluate('(async()=>{await window.renderFrame('+i/fps+');const c=document.querySelector('+selector+');'+
          'if(!c)throw Error("画面中缺少画布");if(c.width!=='+width+'||c.height!=='+height+')throw Error("画布尺寸与作品声明不一致");'+
          'return c.toDataURL("image/jpeg",0.97).split(",")[1]})()');
        if(typeof b64!=='string'||!b64||b64.length>50000000) throw new Error('绘制帧无效');
        if(i%Math.max(1,Math.round(fps/2))===0) report('正在绘制 · '+Math.floor(i*100/n)+'%');
        yield Buffer.from(b64,'base64');
      }
    }
    await encodeFrames(out,fps,frames(),signal);
  } finally {
    clearTimeout(watchdog); signal.removeEventListener('abort',destroy);
    destroy(); isolated.protocol.unhandle('film'); isolated.webRequest.onBeforeRequest(null);
  }
}
