import { contextBridge, ipcRenderer } from 'electron';
import type { StudioApi } from '../shared/desktop.ts';

function call<T>(name:string,...args:unknown[]):Promise<T> {
  return ipcRenderer.invoke('studio:'+name,...args);
}
const api:StudioApi = {
  list:()=>call('list'), agents:()=>call('agents'), sample:shotId=>call('sample',shotId),
  settings:()=>call('settings'), updateSettings:patch=>call('updateSettings',patch),
  createCategory:name=>call('createCategory',name), renameCategory:(from,to)=>call('renameCategory',from,to),
  deleteCategory:name=>call('deleteCategory',name),
  pick:kind=>call('pick',kind), pickFolder:(title,defaultPath)=>call('pickFolder',title,defaultPath),
  pickLyrics:()=>call('pickLyrics'), setLyrics:id=>call('setLyrics',id), clearLyrics:id=>call('clearLyrics',id),
  pickAttachments:id=>call('pickAttachments',id),
  stageAttachment:(id,input)=>call('stageAttachment',id,input),
  checkAttachments:(id,refs)=>call('checkAttachments',id,refs),
  exportChat:id=>call('exportChat',id),
  openPath:target=>call('openPath',target), create:input=>call('create',input),
  remove:(id,mode)=>call('remove',id,mode),
  relink:id=>call('relink',id),patch:(id,values)=>call('patch',id,values),
  reviewVersions:(id,versionIds,status)=>call('reviewVersions',id,versionIds,status),
  updateVersionTracks:(id,versionId,tracks)=>call('updateVersionTracks',id,versionId,tracks),
  restoreApproved:id=>call('restoreApproved',id),
  addAsset:(id,targetVersionId,targetRole)=>call('addAsset',id,targetVersionId,targetRole),start:(id,task)=>call('start',id,task),
  approve:(id,job,assignee,text)=>call('approve',id,job,assignee,text),
  crew:(id,job,action)=>call('crew',id,job,action),
  sound:(id,cue)=>call('sound',id,cue),
  receive:id=>call('receive',id),
  cancel:(id,jobId)=>call('cancel',id,jobId), exportFilm:(id,opts)=>call('exportFilm',id,opts),
  preview:id=>call('preview',id), sync:(id,version,apply)=>call('sync',id,version,apply),
  restore:id=>call('restore',id),legacy:id=>call('legacy',id),reveal:(id,job)=>call('reveal',id,job),
  media:(id,ref)=>'videocut://studio/media/'+encodeURIComponent(id)+'/'+encodeURIComponent(ref),
  onChange(callback) {
    const receive=(_event:unknown,id?:string,focus?:boolean,jobId?:string)=>callback(id,focus,jobId);
    ipcRenderer.on('studio:change',receive);
    return ()=>{ipcRenderer.off('studio:change',receive)};
  },
};
if(process.isMainFrame) contextBridge.exposeInMainWorld('studio',api);
