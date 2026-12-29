import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { promisify } from 'node:util';
import { join } from 'node:path';
import { copyFile, mkdir, readdir } from 'node:fs/promises';
import type { Project, OutputOptions } from '../shared/desktop.ts';

const exec = promisify(execFile);
export interface MediaInfo { duration:number; width:number; height:number; fps:number; audio:boolean }
export type Reporter = (message:string)=>void;
export const mediaBin = (name:'ffprobe'|'ffmpeg') => process.env.VIDEOCUT_BIN ? join(process.env.VIDEOCUT_BIN, name+'.exe') : name;
const local = ['-protocol_whitelist','file,pipe,data'];
export async function probe(file:string):Promise<MediaInfo> {
  const { stdout } = await exec(mediaBin('ffprobe'), ['-v','error', ...local, '-show_entries',
    'stream=codec_type,width,height,avg_frame_rate,duration:format=duration','-of','json',file],
    {timeout:30000,windowsHide:true});
  const data = JSON.parse(stdout);
  const v = data.streams.find((stream:{codec_type:string})=>stream.codec_type==='video');
  const [num,den] = (v?.avg_frame_rate ?? '0/1').split('/').map(Number);
  return {duration:Number(data.format?.duration)||Number(v?.duration)||0,
    fps:den?num/den:0,width:v?.width??0,height:v?.height??0,
    audio:data.streams.some((s:{codec_type:string})=>s.codec_type==='audio')};
}

export async function ffmpeg(args:string[], signal?:AbortSignal, progress?:Reporter, frames?:AsyncIterable<Buffer>) {
  signal?.throwIfAborted();
  const proc = spawn(mediaBin('ffmpeg'),['-hide_banner','-loglevel','error','-nostdin','-progress','pipe:1',...args],
    {windowsHide:true,signal,stdio:'pipe'});
  const done = once(proc,'close');
  let stderr = '';
  proc.stderr.on('data', b=>{stderr=(stderr+b).slice(-2000)});
  proc.stdout.on('data', b=>{
    const match=/out_time=(\d+:\d+:\d+)/.exec(String(b));
    if(match && !frames) progress?.('正在合成 · '+match[1]);
  });
  // Encoding errors can arrive as EPIPE before the child emits its diagnostic.
  proc.stdin.on('error',()=>{});
  async function stream() {
    if(frames) for await(const frame of frames){
      signal?.throwIfAborted();
      if(proc.stdin.destroyed) break;
      await new Promise<void>((resolve,reject)=>proc.stdin.write(frame,e=>e?reject(e):resolve()));
    }
    proc.stdin.end();
  }
  try{
    const [[code]] = await Promise.all([done,stream()]);
    signal?.throwIfAborted();
    if(code!==0) throw new Error(stderr || '媒体编码失败');
  } catch(e) {
    proc.kill();
    throw signal?.aborted ? signal.reason : stderr ? new Error(stderr) : e;
  }
}

export async function poster(file:string, out:string, duration:number) {
  await ffmpeg(['-ss',String(Math.min(duration*.3,4)),...local,'-i',file,'-frames:v','1','-vf','scale=640:-2','-q:v','3','-y',out]);
}

/** 在交接时从实际视频解码连续帧。起点按时间描述，不把可变帧率素材标成精确帧号。 */
export async function reviewFrames(file:string, dest:string, position:number, signal:AbortSignal) {
  const {fps,duration,width}=await probe(file);
  if(!width || !(duration>0)) throw Error('无法确认审片素材的画面与时长');
  const interval=fps>0?1/fps:1/24;
  const start=Math.max(0,Math.min(duration-5*interval,position-2*interval));
  await mkdir(dest);
  await ffmpeg(['-ss',String(start),...local,'-i',file,'-frames:v','5','-vf','scale='+Math.min(768,width)+':-2',
    '-fps_mode','passthrough','-q:v','2','-n',join(dest,'%02d.jpg')],signal);
  const names=(await readdir(dest)).filter(name=>/^\d+\.jpg$/.test(name)).sort();
  if(!names.length) throw Error('审片素材未解码出参考帧');
  return {start,files:names.map(name=>join(dest,name))};
}

export async function encodeFrames(file:string,fps:number, frames:AsyncIterable<Buffer>, signal:AbortSignal){
  await ffmpeg(['-f','image2pipe','-framerate',String(fps),'-vcodec','mjpeg','-i','pipe:0',
    '-an','-c:v','libx264','-pix_fmt','yuv420p','-crf','16','-preset','veryfast','-movflags','+faststart','-y',file],signal,undefined,frames);
}

export type ResolveMedia = (ref:string)=>Promise<string>;
export function checkOutput(o:OutputOptions) {
  for(const n of [o.width,o.height]) if(n!==undefined&&(!Number.isInteger(n)||n<2||n>8192||n%2))
    throw new Error('画面宽高需为 2 至 8192 的偶数');
  if(o.fps!==undefined&&(!Number.isFinite(o.fps)||o.fps<1||o.fps>120)) throw new Error('帧率需在 1 到 120 之间');
}

// Capture external references before a long encode. App-owned candidate and media files are immutable.
export async function freezeInputs(p:Project, resolve:ResolveMedia, dest:string) {
  const refs = new Set<string>();
  const v = p.versions.find(v=>v.id===p.selected);
  if (v) refs.add(v.path);
  for(const track of p.tracks) {
    const asset=p.assets.find(a=>a.id===track.assetId);
    if(!asset) throw new Error('音轨缺少素材，请先替换');
    refs.add(asset.path);
  }
  const paths = new Map<string,string>();
  await mkdir(dest,{recursive:true});
  for(const ref of refs) {
    const file = await resolve(ref);
    if (ref.startsWith('source/')) {
      const out=join(dest,String(paths.size)+'-'+file.split(/[\\/]/).pop());
      await copyFile(file,out); paths.set(ref,out);
    } else paths.set(ref,file);
  }
  return async (ref:string)=>{const file=paths.get(ref);if(!file) throw new Error('导出时缺少已选素材');return file};
}

export async function mix(p:Project, input:string, resolve:ResolveMedia, out:string, options:OutputOptions,
    signal:AbortSignal, progress?:Reporter, imageDuration?:number) {
  checkOutput(options);
  const info=await probe(input);
  if(!info.width) throw new Error('请先采用一版有画面的影片');
  const duration=imageDuration??info.duration;
  if(!(duration>0 && Number.isFinite(duration))) throw new Error('无法确认影片时长');
  const args = [...(imageDuration?['-loop','1','-framerate',String(options.fps||30)]:[]),...local,'-i',input];
  const filters:string[]=[], outputs:string[]=[];
  for(const t of p.tracks) {
    if(t.muted||t.gain===0||t.start>=duration) continue;
    if(!Number.isFinite(t.start)||t.start<0||!Number.isFinite(t.gain)||t.gain<0||t.gain>2) throw new Error('音轨参数超出范围');
    const asset=p.assets.find(a=>a.id===t.assetId);
    if(!asset) throw new Error('音轨素材已丢失');
    const n=outputs.length+1;
    args.push(...local,'-i',await resolve(asset.path));
    filters.push('['+n+':a:0]asetpts=PTS-STARTPTS,volume='+t.gain+',adelay='+Math.round(t.start*1000)+':all=1[a'+n+']');
    outputs.push('[a'+n+']');
  }
  if(outputs.length) {
    filters.push(outputs.join('')+'amix=inputs='+outputs.length+':normalize=0:duration=longest,alimiter=limit=0.97:level=false:latency=true,apad[audio]');
    args.push('-filter_complex',filters.join(';'),'-map','0:v:0','-map','[audio]');
  } else if(!p.tracks.length&&info.audio) args.push('-map','0:v:0','-map','0:a:0');
  else args.push('-map','0:v:0','-an');
  const w=options.width||info.width+(info.width%2),h=options.height||info.height+(info.height%2);
  const vf=['scale='+w+':'+h+':force_original_aspect_ratio=decrease:force_divisible_by=2','pad='+w+':'+h+':(ow-iw)/2:(oh-ih)/2','setsar=1'];
  if(options.fps) vf.push('fps='+options.fps);
  args.push('-vf',vf.join(','),'-c:v','libx264','-crf','17','-preset','veryfast','-pix_fmt','yuv420p',
    '-c:a','aac','-b:a','192k','-ar','48000','-t',String(duration),'-movflags','+faststart','-y',out);
  await ffmpeg(args,signal,progress);
  const result=await probe(out);
  if(result.width!==w||result.height!==h||Math.abs(result.duration-duration)>Math.max(.12,2/(result.fps||25))||
    (outputs.length&&!result.audio)) throw new Error('导出文件的画幅、时长或音轨未通过复核');
  return result;
}
