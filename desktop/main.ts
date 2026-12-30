import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, nativeTheme, net, Notification, protocol, session, shell, Tray } from 'electron';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { access, lstat, mkdir, readFile, realpath, stat } from 'node:fs/promises';
import { BRAND_APP_ID, BRAND_DISPLAY, BRAND_EN, BRAND_ZH, LEGACY_USER_DATA_NAME } from '../shared/brand.ts';
import { validateCategoryName } from '../shared/categories.ts';
import { sampleTeam } from '../shared/crew.ts';
import { mistDefaults, mistPosition, mistShots } from '../shared/mist.ts';
import { DEFAULT_THEME, THEME_SPECS, type ThemeChrome } from '../shared/themes.ts';
import { streamMedia } from './stream.ts';
import { createStudioServer } from '../server/server.ts';
import { Library, normKey, readLyricsFile, sanitizeFolderName } from './library.ts';
import { LYRIC_EXTENSIONS } from '../shared/lyrics.ts';
import { Jobs } from './jobs.ts';
import { createAgentBridge } from './agents.ts';
import { ATTACHMENT_FILTERS, filterValidAttachments, formatChatMarkdown, importAttachmentFromFile, stageAttachmentFromBytes } from './attachments.ts';
import { atomicWrite, serialized } from '../server/storage.ts';
import { draw, projectScene, inside } from './render.ts';
import { poster } from './media.ts';
import { SettingsStore } from './settings.ts';
import { MAX_ATTACHMENTS, MODEL_NAME_RE, type AppSettings, type AttachmentRef, type Project, type StagedAttachmentInput, type StudioApi, type ThemeId } from '../shared/desktop.ts';

const brand = BRAND_DISPLAY;
const DEFAULT_CHROME = THEME_SPECS[DEFAULT_THEME].chrome;
const web=join(app.getAppPath(),'web','dist');
const assets=app.isPackaged ? process.resourcesPath : join(app.getAppPath(),'desktop');
const iconPng=join(assets,'icon.png');
const iconIco=join(assets,'icon.ico');
const windowIcon=process.platform==='win32'?iconIco:iconPng;
if(app.isPackaged) {
  process.env.VIDEOCUT_BIN=join(process.resourcesPath,'bin');
  process.env.PATH=process.env.VIDEOCUT_BIN+';'+process.env.PATH;
}
if(!app.isPackaged&&process.env.VIDEOCUT_TEST_HOME) app.setPath('userData',process.env.VIDEOCUT_TEST_HOME);
app.setName(BRAND_EN);
app.setAppUserModelId(BRAND_APP_ID);
protocol.registerSchemesAsPrivileged(['videocut','film'].map(scheme=>({scheme,
  privileges:{standard:true,secure:true,supportFetchAPI:true,stream:true,corsEnabled:true}})));

const defaultWorksRoot = join(app.getPath('userData'), 'works');
const legacyWorksRoot = join(app.getPath('appData'), LEGACY_USER_DATA_NAME, 'works');
const legacyRoots = (!process.env.VIDEOCUT_TEST_HOME && legacyWorksRoot.toLowerCase() !== defaultWorksRoot.toLowerCase())
  ? [legacyWorksRoot] : [];
const settingsStore = new SettingsStore(app.getPath('userData'), defaultWorksRoot);
const library = new Library(defaultWorksRoot, { legacyRoots });
let window:BrowserWindow;
let tray:Tray|undefined;
let quitting=false;
const reviews=new Map<string,{win:BrowserWindow;closed:Promise<void>}>();
const removing=new Set<string>();
const files=new Set<string>();
const lyricsFiles=new Set<string>();
const folders=new Set<string>();

function titleBarOverlay(spec: ThemeChrome) {
  return { color: spec.overlay, symbolColor: spec.symbol, height: 38 };
}

function applyThemeToWindow(theme: ThemeId) {
  const spec = THEME_SPECS[theme]?.chrome ?? DEFAULT_CHROME;
  nativeTheme.themeSource = spec.source;
  if (window && !window.isDestroyed()) {
    window.setBackgroundColor(spec.background);
    if (process.platform === 'win32' && typeof window.setTitleBarOverlay === 'function') {
      window.setTitleBarOverlay(titleBarOverlay(spec));
    }
  }
}
function applyWinAppDetails(win: BrowserWindow) {
  if (process.platform !== 'win32') return;
  const relaunchCommand = app.isPackaged
    ? `"${process.execPath}"`
    : `"${process.execPath}" "${app.getAppPath()}"`;
  win.setAppDetails({
    appId: BRAND_APP_ID,
    appIconPath: iconIco,
    appIconIndex: 0,
    relaunchCommand,
    relaunchDisplayName: BRAND_DISPLAY,
  });
}
const notifyChange=(id?:string,focus=false,jobId?:string)=>{
  if(window&&!window.isDestroyed())window.webContents.send('studio:change',id,focus,jobId);
};
function open(id?:string,jobId?:string){
  if(!window||window.isDestroyed())return;
  if(window.isMinimized())window.restore();
  window.show();window.focus();
  if(id)notifyChange(id,true,jobId);
  tray?.destroy();tray=undefined;
}
function hide(){
  if(!tray) {
    tray=new Tray(nativeImage.createFromPath(iconPng).resize({width:32,height:32}));
    tray.on('click',()=>open());
    tray.setContextMenu(Menu.buildFromTemplate([{label:'返回' + BRAND_ZH,click:()=>open()},
      {label:'退出',click:()=>app.quit()}]));
  }
  tray.setToolTip(brand+' · '+jobs.count+' 项任务进行中');
  window.hide();
}
const { detectAgents, runAgent } = createAgentBridge(undefined, {
  policy: async () => (await settingsStore.load()).codexQuotaPolicy,
  async confirm({ reason, activity, model, signal }) {
    if (quitting || !window || window.isDestroyed() || signal.aborted) return false;
    if (window.isMinimized() || !window.isVisible()) open();
    const { response } = await dialog.showMessageBox(window, {
      type: 'question', title: 'Codex 额度使用确认',
      message: '允许这一次 Codex 调用使用额外余额吗？',
      detail: [activity, '模型 · ' + model, '', reason + '。继续可能扣减当前账户的额外余额。',
        '本次授权仅用于这一步，后续调用会重新检查额度。'].join('\n'),
      buttons: ['取消', '仅允许本次'], defaultId: 0, cancelId: 0, signal,
    });
    return response === 1 && !signal.aborted && !quitting;
  },
});
let detected: Awaited<ReturnType<typeof detectAgents>> = [];
let detecting: ReturnType<typeof detectAgents>|undefined;
function checkAgents(){
  return detecting ??= refreshAgents().finally(()=>{detecting=undefined});
}
async function refreshAgents(){
  const list=await detectAgents();
  const agy=list.find(info=>info.id==='agy' && info.available);
  if(agy){
    // A transient service timeout must not turn a previously verified model family into a raw ID.
    const path=join(app.getPath('userData'),'agy-models.json');
    if(agy.models?.length){
      await atomicWrite(path,JSON.stringify({version:agy.version,models:agy.models})).catch(()=>{});
    }else{
      try{
        const data=JSON.parse(await readFile(path,'utf8'));
        if(data.version===agy.version && Array.isArray(data.models) && data.models.length<=50 &&
          data.models.every((m:unknown)=>m && typeof m==='object' && 'id' in m && typeof m.id==='string' &&
            MODEL_NAME_RE.test(m.id) && 'label' in m && typeof m.label==='string')){
          agy.models=data.models.map(({id,label}:{id:string;label:string})=>({id,label}));
          agy.version+=' · 沿用上次模型清单';
        }
      }catch{ /* No previously verified inventory for this installation. */ }
    }
  }
  return detected=list;
}
const jobs=new Jobs(library,{draw,projectScene},{
  changed(id){
    notifyChange(id);
    tray?.setToolTip(brand+(jobs.count?' · '+jobs.count+' 项任务进行中':' · 任务已结束'));
  },
  notify(id,title,body,jobId) {
    if(quitting||window.isDestroyed()||window.isFocused())return;
    if(Notification.isSupported()){
      const n=new Notification({title,body,icon:iconPng});
      n.on('click',()=>open(id,jobId));n.show();
    }else tray?.displayBalloon({title,content:body,icon:iconPng});
  }
},runAgent,async ()=>(await settingsStore.load()).agentDefaults,()=>detected);
const video=['mp4','m4v','mov','webm','mkv','avi'];
const audio=['mp3','wav','flac','m4a','aac','ogg','opus','wma'];
const media=[...video,...audio,'jpg','jpeg','png','webp','gif','avif','bmp'];
const pick:StudioApi['pick']=async kind=>{
  const {filePaths}=await dialog.showOpenDialog(window,kind==='folder'?{properties:['openDirectory']}:
    {properties:['openFile'],filters:[{name:'媒体文件',extensions:kind==='audio'?audio:kind==='video'?video:media}]});
  const file=filePaths[0];
  if(file){
    files.add(file);
    if(kind==='folder') folders.add(resolve(file));
  }
  return file??null;
};
const pickLyrics:StudioApi['pickLyrics']=async ()=>{
  const {canceled,filePaths}=await dialog.showOpenDialog(window,{
    title:'选择歌词文件', properties:['openFile'],
    filters:[{name:'歌词与字幕文件',extensions:LYRIC_EXTENSIONS.map(ext=>ext.slice(1))}],
  });
  const file=filePaths[0];
  if(canceled||!file)return null;
  const {parsed}=await readLyricsFile(file);
  lyricsFiles.add(file);
  return {path:file,name:basename(file),format:parsed.format,timed:parsed.timed,
    lineCount:parsed.lines.length,titleHint:parsed.meta?.title || basename(file,extname(file))};
};
const pickFolder:StudioApi['pickFolder']=async (title, defaultPath)=>{
  const {filePaths}=await dialog.showOpenDialog(window,{
    title:title || '选择文件夹',
    defaultPath:defaultPath || library.root,
    properties:['openDirectory','createDirectory'],
  });
  const dir=filePaths[0];
  if(dir) folders.add(resolve(dir));
  return dir??null;
};
async function cover(p:Project){
  const v=p.versions.find(v=>v.id===p.selected);
  if(!v||v.poster)return p;
  try{
    const rel='media/'+v.id+'.jpg';
    await mkdir(join(library.dir(p.id),'media'),{recursive:true});
    await poster(await library.resolve(p.id,v.path), join(library.dir(p.id),rel),v.duration||1);
    return await library.update(p.id,state=>{state.versions.find(item=>item.id===v.id)!.poster=rel});
  } catch{return p}
}
async function sample(shotId?:string){
  const p=await library.create({kind:'linked',...mistDefaults,file:join(assets,'demo'),copy:true});
  const team = sampleTeam(detected.length ? detected : await checkAgents());
  await library.update(p.id, state => {
    state.team = team;
    state.sample = 'mist';
    state.position = mistPosition(shotId);
    state.shots = structuredClone(mistShots);
  });
  if(p.selected)return cover(await library.get(p.id));
  return jobs.start(p.id,{preview:true});
}

function availableProject(id:string){
  if(removing.has(id))throw Error('作品正在移除，请稍后重试');
  return id;
}

async function legacy(id:string){
  const prior=reviews.get(id);
  if(prior){
    if(!prior.win.isDestroyed()){prior.win.focus();return}
    await prior.closed;
  }
  const root=await library.legacyDir(id);
  const server=await createStudioServer(dirname(root),web);
  await new Promise<void>((ok,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',()=>ok())});
  const addr=server.address();
  if(!addr||typeof addr==='string')throw new Error('无法打开兼容审片');
  const origin='http://127.0.0.1:'+addr.port;
  const ses=session.fromPartition('review-'+id);
  ses.setPermissionRequestHandler((_wc,_p,cb)=>cb(false));
  ses.webRequest.onBeforeRequest((d,cb)=>cb({cancel:!d.url.startsWith(origin+'/')&&!/^(blob:|data:)/.test(d.url)}));
  const win=new BrowserWindow({width:1320,height:860,icon:windowIcon,backgroundColor:'#16171a',
    webPreferences:{session:ses,contextIsolation:true,nodeIntegration:false,sandbox:true}});
  applyWinAppDetails(win);
  const closed=new Promise<void>(resolve=>win.once('closed',()=>resolve()))
    .then(()=>server.shutdown()).finally(()=>{reviews.delete(id)});
  void closed.catch(error=>console.error('关闭兼容审片服务失败',error));
  reviews.set(id,{win,closed});
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  win.webContents.on('will-navigate',e=>e.preventDefault());
  await win.loadURL(origin+'/?trial='+encodeURIComponent(id));
}

async function closeReview(id:string){
  const review=reviews.get(id);
  if(!review)return;
  if(!review.win.isDestroyed())review.win.close();
  let timer:NodeJS.Timeout|undefined;
  try {
    await Promise.race([review.closed,new Promise<never>((_,reject)=>{
      timer=setTimeout(()=>reject(Error('兼容审片尚未关闭，请稍后重试')),3000);
    })]);
  } finally {
    clearTimeout(timer);
  }
}

// 分类清单和各作品分开落盘，避免连续改名或草稿自动保存重新登记旧名。
function saveWithCategory(save:()=>Promise<Project>){
  return serialized('library-categories',async ()=>{
    const saved=await save();
    if(saved.category)await settingsStore.ensureCategory(saved.category);
    return saved;
  });
}

function bind(){
  const actions:Omit<StudioApi,'media'|'onChange'>={
    list:()=>library.list(),agents:checkAgents,
    pick,pickFolder,pickLyrics,sample,
    legacy:id=>serialized('review:'+id,()=>legacy(availableProject(id))),
    sound:(id,cue)=>jobs.sound(availableProject(id),cue),
    async setLyrics(id){
      const picked=await pickLyrics();
      return picked ? library.setLyrics(availableProject(id),picked.path) : null;
    },
    clearLyrics:id=>library.clearLyrics(availableProject(id)),
    settings:()=>settingsStore.load(),
    createCategory:name=>serialized('library-categories',()=>settingsStore.addCategory(name)),
    renameCategory:(from,to)=>serialized('library-categories',async ()=>{
      const oldName=validateCategoryName(from);
      const newName=validateCategoryName(to);
      const next=await settingsStore.renameCategory(oldName,newName);
      await library.renameCategory(oldName,newName);
      notifyChange();
      return next;
    }),
    deleteCategory:name=>serialized('library-categories',async ()=>{
      const category=validateCategoryName(name);
      const next=await settingsStore.deleteCategory(category);
      await library.clearCategory(category);
      notifyChange();
      return next;
    }),
    async updateSettings(patch:Partial<AppSettings>){
      if(patch.worksRoot && !folders.has(resolve(patch.worksRoot)) && resolve(patch.worksRoot)!==resolve(defaultWorksRoot)){
        throw new Error('请通过文件夹选择器选择默认作品保存位置');
      }
      // 外部目录和分类只能由各自的专用操作维护。
      const safePatch: Partial<AppSettings> = {
        ...(patch.codexQuotaPolicy !== undefined ? { codexQuotaPolicy: patch.codexQuotaPolicy } : {}),
        ...(patch.shortcuts !== undefined ? { shortcuts: patch.shortcuts } : {}),
        ...(patch.theme !== undefined ? { theme: patch.theme } : {}),
        ...(patch.motion !== undefined ? { motion: patch.motion } : {}),
        ...(patch.worksRoot !== undefined ? { worksRoot: patch.worksRoot } : {}),
        ...(patch.agentDefaults !== undefined ? { agentDefaults: patch.agentDefaults } : {}),
      };
      const next = await settingsStore.update(safePatch);
      const history = await settingsStore.getHistoryRoots();
      applyThemeToWindow(next.theme);
      library.setWorksRoot(next.worksRoot);
      library.setLegacyRoots([...legacyRoots, ...history]);
      library.setExternalWorks(next.externalWorks);
      return next;
    },
    async openPath(target:string){
      const resolved = await realpath(resolve(target));
      if (!(await lstat(resolved)).isDirectory()) throw new Error('只能打开已登记的文件夹');
      const allowedDirs = new Set<string>();
      for (const candidate of [library.root, defaultWorksRoot, ...legacyRoots, ...(await settingsStore.getHistoryRoots())]) {
        const real = await realpath(candidate).catch(() => undefined);
        if (real) allowedDirs.add(real.toLowerCase());
      }
      for (const p of await library.list()) {
        if (!p.location) continue;
        const real = await realpath(p.location).catch(() => undefined);
        if (real) allowedDirs.add(real.toLowerCase());
      }
      if (!allowedDirs.has(resolved.toLowerCase())) throw new Error('不允许打开未登记的目录');
      const err = await shell.openPath(resolved);
      if (err) throw new Error(err);
    },
    async create(input){
      if(input.file&&!files.has(input.file)) throw new Error('请通过文件选择器重新选择');
      if(input.lyricsFile!==undefined&&!lyricsFiles.has(input.lyricsFile)) throw new Error('请通过文件选择器重新选择歌词文件');
      if(input.saveDir && !folders.has(resolve(input.saveDir)) && resolve(input.saveDir)!==resolve(library.root)){
        throw new Error('请通过文件夹选择器选择保存位置');
      }
      const created = await saveWithCategory(async () => {
        const saved = await library.create(input);
        const root = await realpath(library.root).catch(() => library.root);
        if (saved.location && normKey(dirname(saved.location)) !== normKey(root)) {
          const updated = await settingsStore.addExternalWork(saved.location);
          library.setExternalWorks(updated.externalWorks);
          return library.get(saved.id);
        }
        return saved;
      });
      return cover(created);
    },
    async remove(id,mode='trash'){
      if(mode!=='trash'&&mode!=='unlink')throw Error('无效的作品移除方式');
      removing.add(availableProject(id));
      try {
        await serialized('review:'+id,()=>closeReview(id));
        const wasActive=jobs.hasActive(id);
        await jobs.abortProject(id);
        await serialized('library-categories',async ()=>{
          const {dir,wasExternal}=await library.remove(id,mode,target=>shell.trashItem(target)).catch(async error=>{
            // 若回收失败，仍在库中的作品不能一直显示任务进行中。
            if(wasActive){
              await jobs.recover(id).catch(e=>console.warn('无法恢复中断的任务记录',e));
              notifyChange(id);
            }
            throw error;
          });
          if(wasExternal){
            const next=await settingsStore.removeExternalWork(dir);
            library.setExternalWorks(next.externalWorks);
          }
        });
        notifyChange();
      } finally {
        removing.delete(id);
      }
    },
    async relink(id){
      const folder=await pick('folder');
      return folder?library.relink(availableProject(id),folder):library.get(id);
    },
    patch:(id,patch)=>saveWithCategory(()=>library.patch(availableProject(id),patch)),
    async reviewVersions(id,versionIds,status){
      const project=await library.reviewVersions(availableProject(id),versionIds,status);
      notifyChange(id);
      return project;
    },
    async updateVersionTracks(id,versionId,tracks){
      const project=await library.updateVersionTracks(availableProject(id),versionId,tracks);
      notifyChange(id);
      return project;
    },
    async restoreApproved(id){
      const project=await library.restoreApproved(availableProject(id));
      notifyChange(id);
      return project;
    },
    async addAsset(id,targetVersionId,targetRole){
      const file=await pick('media');
      if(file){
        await library.addAsset(availableProject(id),file,targetVersionId,targetRole);
        notifyChange(id);
      }
      return library.get(id);
    },
    async receive(id){
      const {filePaths}=await dialog.showOpenDialog(window,{title:'选择可信的制作稿，画面代码将在本机隔离窗口绘制',properties:['openFile'],
        filters:[{name:'帧匠制作稿',extensions:['json']}]});
      const file=filePaths[0];
      if(!file)return false;
      if(extname(file).toLowerCase()!=='.json'||(await stat(file)).size>8*1024*1024) throw Error('请选择不超过 8 MB 的 JSON 制作稿');
      const delivery=await readFile(file,'utf8');
      await jobs.start(availableProject(id),{delivery});
      return true;
    },
    start:(id,task)=>jobs.start(availableProject(id),{task}),async cancel(id,job){await jobs.cancel(id,job)},
    approve:(id,job,assignee,text)=>jobs.approve(availableProject(id),job,assignee,text),
    crew:(id,job,action)=>jobs.crew.act(availableProject(id),job,action),
    async preview(id){await jobs.start(availableProject(id),{preview:true})},
    async exportFilm(id,options={}){
      const p=await library.get(id);
      const name=p.title.replace(/[\\/:*?"<>|]/g,'_');
      const target=await dialog.showSaveDialog(window,{title:'导出成片',defaultPath:join(app.getPath('videos'),name+'-'+Date.now()+'.mp4'),
        filters:[{name:'视频',extensions:['mp4']}]});
      if(!target.filePath)return false;
      if(extname(target.filePath).toLowerCase()!=='.mp4')throw new Error('请选择 MP4 文件名');
      if(await access(target.filePath).then(()=>true,()=>false))throw new Error('请另存为新文件，保留已有版本');
      await jobs.start(availableProject(id),{output:target.filePath,options});
      return true;
    },
    async sync(id,v,apply){
      const plan=await library.sync(availableProject(id),v,false);
      if(!apply||plan.conflicts.length||!plan.files.length)return plan;
      const ok=await dialog.showMessageBox(window,{type:'warning',message:'写回原工程的 '+plan.files.length+' 个文件？',
        detail:plan.files.slice(0,12).join('\n'),buttons:['取消','备份并写回'],defaultId:0,cancelId:0});
      return ok.response===1?library.sync(availableProject(id),v,true):Promise.reject(new Error('已取消写回'));
    },
    async restore(id){
      const ok=await dialog.showMessageBox(window,{type:'warning',message:'将上次写回的文件恢复为备份？',buttons:['取消','恢复'],defaultId:0,cancelId:0});
      if(ok.response===1)await library.restore(availableProject(id));else throw new Error('已取消恢复');
    },
    async reveal(id,jobId){
      const p=await library.get(id);
      const path=jobId?p.jobs.find(j=>j.id===jobId)?.output:undefined;
      if(path)shell.showItemInFolder(path);
      else {const err=await shell.openPath(library.dir(id));if(err)throw new Error(err)}
    },
    async pickAttachments(id:string):Promise<AttachmentRef[]>{
      await library.get(id);
      const {filePaths}=await dialog.showOpenDialog(window,{
        title:'选择参考附件（最多 '+MAX_ATTACHMENTS+' 个）',
        properties:['openFile','multiSelections'],
        filters:ATTACHMENT_FILTERS,
      });
      if(!filePaths.length)return [];
      const dir=library.dir(id);
      const imported:AttachmentRef[]=[];
      for(const file of filePaths.slice(0,MAX_ATTACHMENTS)){
        imported.push(await importAttachmentFromFile(dir,file));
      }
      return imported;
    },
    async stageAttachment(id:string,input:StagedAttachmentInput):Promise<AttachmentRef>{
      await library.get(id);
      return stageAttachmentFromBytes(library.dir(id),input);
    },
    async checkAttachments(id:string,refs:AttachmentRef[]){
      await library.get(availableProject(id));
      return filterValidAttachments(library.dir(id),refs);
    },
    async exportChat(id:string):Promise<boolean>{
      const p=await library.get(id);
      const markdown=formatChatMarkdown(p);
      const target=await dialog.showSaveDialog(window,{
        title:'导出对话与制作记录',
        defaultPath:join(app.getPath('documents'),sanitizeFolderName(p.title)+'-对话记录.md'),
        filters:[{name:'Markdown 文档',extensions:['md']}],
      });
      if(!target.filePath)return false;
      if(extname(target.filePath).toLowerCase()!=='.md')throw new Error('请选择 .md 文件名');
      await atomicWrite(target.filePath,markdown);
      return true;
    },
  };
  for(const [name,action] of Object.entries(actions)){
    ipcMain.handle('studio:'+name,(e,...args)=>{
      if(e.sender!==window.webContents||e.senderFrame!==window.webContents.mainFrame||
        !e.senderFrame.url.startsWith('videocut://studio/'))throw new Error('无效的工作区');
      return Reflect.apply(action,undefined,args);
    });
  }
}
async function asset(req:Request){
  try{
    const url=new URL(req.url);
    if(url.host!=='studio')throw Error();
    let file:string;
    if(url.pathname.startsWith('/media/')){
      const [, ,id,encoded]=url.pathname.split('/');
      const ref=decodeURIComponent(encoded);
      if(ref.startsWith('exports/')){
        const p=await library.get(id);
        const out=p.jobs.find(j=>j.id===ref.slice(8)&&j.status==='done')?.output;
        if(!out)throw Error();
        file=out;
      }else file=await library.resolve(id,ref);
      if(!media.includes(extname(file).slice(1).toLowerCase()))throw Error();
      return await streamMedia(req,file);
    }else{
      const name=decodeURIComponent(url.pathname.slice(1))||'index.html';
      if(name!=='index.html'&&!name.startsWith('assets/'))throw Error();
      file=await inside(web,name);
    }
    const res=await net.fetch(pathToFileURL(file).href,{headers:req.headers});
    const headers=new Headers(res.headers);
    headers.set('Content-Security-Policy',"default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self' blob:; object-src 'none'; frame-src 'none'; base-uri 'none'");
    return new Response(res.body,{headers,status:res.status});
  }catch{return new Response('找不到文件',{status:404})}
}
async function start(){
  const loadedSettings = await settingsStore.load();
  const history = await settingsStore.getHistoryRoots();
  library.setWorksRoot(loadedSettings.worksRoot);
  library.setLegacyRoots([...legacyRoots, ...history]);
  library.setExternalWorks(loadedSettings.externalWorks);
  const spec = THEME_SPECS[loadedSettings.theme]?.chrome ?? DEFAULT_CHROME;
  nativeTheme.themeSource = spec.source;
  protocol.handle('videocut',asset);
  session.defaultSession.setPermissionRequestHandler((_c,_p,cb)=>cb(false));
  Menu.setApplicationMenu(null);
  await jobs.recover();
  bind();
  window=new BrowserWindow({width:1480,height:930,minWidth:940,minHeight:590,title:brand,icon:windowIcon,
    backgroundColor:spec.background,titleBarStyle:'hidden',
    titleBarOverlay:titleBarOverlay(spec),
    show:false,webPreferences:{preload:join(import.meta.dirname,'preload.cjs'),
      sandbox:true,contextIsolation:true,nodeIntegration:false}});
  applyWinAppDetails(window);
  window.on('close',e=>{
    if(quitting)return;
    e.preventDefault();
    if(jobs.count)hide();else app.quit();
  });
  window.webContents.on('will-navigate',e=>e.preventDefault());
  window.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  window.once('ready-to-show',()=>window.show());
  await window.loadURL('videocut://studio/');
}
if(!app.requestSingleInstanceLock())app.quit();
else{
  app.on('second-instance',()=>open());
  app.on('before-quit',e=>{
    if(!quitting&&jobs.count&&dialog.showMessageBoxSync({type:'warning',message:'仍有任务在运行，停止并退出？',
      detail:'尚未完成的任务可能需要重试。',buttons:['继续运行','停止并退出'],defaultId:0,cancelId:0})!==1){
      e.preventDefault();return;
    }
    quitting=true;jobs.stop();tray?.destroy();
  });
  app.on('window-all-closed',()=>app.quit());
  app.whenReady().then(start).catch(error=>{dialog.showErrorBox(BRAND_ZH + '未能启动',String(error));app.quit()});
}
