// node tools/check-crew-film.mjs <含 project.json 的作品目录> <混音导出.mp4> <证据目录>
// 专用于 1280×720、24 fps 的《雾海来信》。直接测量解码结果，不执行成员交回的源码。
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { checked } from '../desktop/library-files.ts';
import { mediaBin } from '../desktop/media.ts';

const args = process.argv.slice(2);
if (args.length !== 3) throw Error('请依次指定作品目录、混音导出文件和证据目录');
const [root, exported, requested] = args.map(file=>resolve(file));
await mkdir(requested,{recursive:true});
const out = (await readdir(requested)).length ? await mkdtemp(join(requested,'check-')) : requested;

const sha = async file => createHash('sha256').update(await readFile(file)).digest('hex');
const local = file => ['-protocol_whitelist','file,pipe,data','-i',file];
const run = (name,args) => execFileSync(mediaBin(name), ['-v','error',...args],
  {windowsHide:true,maxBuffer:16*1024*1024,timeout:120000});
const ff = (...args) => run('ffmpeg',['-nostdin','-n',...args]);
const failures = [];
const check = (ok,reason) => { if (!ok) failures.push(reason); };
const report = {frameOrigin:0,failures};
const round = x => Number(x.toFixed(6));

function verifyVideo(file,name) {
  const {streams:[stream],frames} = JSON.parse(run('ffprobe',[
    '-select_streams','v:0','-show_entries','stream=width,height,avg_frame_rate,duration:frame=pts_time',
    '-of','json',...local(file),
  ]));
  if (!stream || stream.width!==1280 || stream.height!==720) throw Error(name+' 需要 1280×720 画面');
  if (frames.length!==216 || frames.some((f,i)=>!(Math.abs(Number(f.pts_time)-i/24)<0.00001)) ||
      !(Math.abs(Number(stream.duration)-9)<0.001)) throw Error(name+' 需要 9 秒、24 fps、连续 216 帧');
  return {...stream,frames:frames.length};
}

// 灯塔的静帧本身已有高亮。只看灯室周围的叠加光晕，基线取第 04 镜最初 12 帧。
// 8 位灰度均值连续三帧高于基线 0.6/1.2/1.8，抵抗 H.264 帧间压缩的轻微波动。
const roi = {x:1026,y:214,width:66,height:48};
function measure(file) {
  const {x,y,width,height} = roi;
  const area = width*height;
  const pixels = ff(...local(file),'-map','0:v:0','-vf','crop='+[width,height,x,y].join(':')+',format=gray',
    '-fps_mode','passthrough','-f','rawvideo','-');
  if (pixels.length!==216*area) throw Error('灯室取样区解码帧数不符');
  const series = [];
  for (let i=144;i<216;i++) {
    const sum = pixels.subarray(i*area,(i+1)*area).reduce((s,v)=>s+v,0);
    series.push(round(sum/area));
  }
  const baseline = series.slice(0,12).reduce((s,v)=>s+v,0)/12;
  const index = series.findIndex((v,i)=>v>baseline+.6 && series[i+1]>baseline+1.2 && series[i+2]>baseline+1.8);
  return {baseline:round(baseline),first:index===-1?null:144+index,series};
}

// 以原尺寸逐帧核对 YUV 误差，允许独立编码产生微小差异。另对整个导出与候选做同样的比较。
function compare(first,second,count) {
  const filter = '[0:v]trim=end_frame='+count+'[a];[1:v]trim=end_frame='+count+'[b];[a][b]psnr=stats_file=-';
  const lines = ff(...local(first),...local(second),'-filter_complex',filter,'-an','-f','null','-').toString();
  const errors = Array.from(lines.matchAll(/\bmse_avg:([\d.]+)/g),m=>Number(m[1]));
  if (errors.length!==count) throw Error('逐帧对比数量不符，预期 '+count+'，得到 '+errors.length);
  const max = Math.max(...errors);
  return {frames:count,worstFrame:errors.indexOf(max),maxRMSE:round(Math.sqrt(max)),mse:errors};
}

function samples(file) {
  const raw = ff(...local(file),'-map','0:a:0','-ar','48000','-ac','1','-f','s16le','-');
  return new Int16Array(raw.buffer,raw.byteOffset,raw.length/2);
}
function windComparison(source,film) {
  const a = samples(source), b = samples(film);
  if (a.length!==432000 || b.length<a.length || b.length>=a.length+1024) throw Error('原声或混音时长与 9 秒样片不符');
  const seconds = [];
  for (let i=0;i<9;i++) {
    let aa=0,bb=0,ab=0;
    for (let k=i*48000;k<(i+1)*48000;k++) { aa+=a[k]*a[k]; bb+=b[k]*b[k]; ab+=a[k]*b[k]; }
    const correlation=ab/Math.sqrt(aa*bb), rmsRatio=Math.sqrt(bb/aa);
    check(correlation>=.9999 && Math.abs(rmsRatio-1)<=.01,'第 '+(i+1)+' 秒的风声波形或音量不符');
    seconds.push({start:i,correlation:round(correlation),rmsRatio:round(rmsRatio)});
  }
  return {rate:48000,samples:b.length,seconds};
}

function comparisonFrames(files) {
  const regions = files.map((_,i)=>'['+i+':v]crop=320:184:848:146[c'+i+']');
  const stack = '[c0][c1][c2]hstack=inputs=3,trim=start_frame=163:end_frame=180,setpts=PTS-STARTPTS';
  ff(...files.flatMap(local),'-filter_complex',[...regions,stack].join(';'),'-an','-start_number','163',join(out,'frame-%03d.png'));
  ff('-start_number','163',...local(join(out,'frame-%03d.png')),'-vf',
    "select='between(n,1,3)+between(n,13,15)',tile=1x6",'-frames:v','1',join(out,'comparison.png'));
  return {file:'comparison.png',columns:['原交办版本','剧组候选','混音导出'],rows:[164,165,166,176,177,178],
    sequence:'frame-163.png … frame-179.png'};
}

async function verify() {
  const project = JSON.parse(await readFile(await checked(root,'project.json'),'utf8'));
  const job = project.jobs.findLast(j=>j.crew && j.status==='done' && j.versionId);
  if (!job) throw Error('尚无完成的剧组候选');
  const base = project.versions.find(v=>v.id===job.base), version = project.versions.find(v=>v.id===job.versionId);
  if (!base || !version || base.id===version.id) throw Error('找不到本次交办的原版与候选版');
  const steps = job.crew.steps;
  const used = steps.find(s=>s.id===job.crew.pictureId && s.kind==='picture' && s.status==='done');
  const published = project.versions.filter(v=>steps.some(s=>s.kind==='picture' && s.id===v.jobId));
  report.handoff = {job:job.id,base:base.id,candidate:version.id,published:published.length,
    steps:steps.map(({id,kind,agent,revision,status,inputs,reviewPath})=>({id,kind,agent,revision,status,inputs,reviewPath}))};
  check(used?.version?.id===version.id && version.parent===base.id && version.jobId===used?.id &&
    published.length===1,'合作步骤与唯一发布候选不匹配');
  const asset = project.assets.find(a=>a.id===version.tracks?.[0]?.assetId);
  const sameWind = tracks => tracks?.length===1 && tracks[0].assetId===asset?.id && tracks[0].kind==='original' &&
    tracks[0].gain===1 && tracks[0].start===0 && !tracks[0].muted;
  check(asset?.path==='source/wind.wav' && sameWind(job.crew.tracks) && sameWind(version.tracks),
    '交办与候选应使用同一条原风声，起点 0、增益 1、未静音');
  const wind = await checked(root,'source/wind.wav');
  const reference = resolve(import.meta.dirname,'../desktop/demo/wind.wav');
  report.windHash = await sha(wind);
  check(report.windHash===await sha(reference),'项目的风声文件与内置原件不一致');
  const files = [await checked(root,base.path),await checked(root,version.path),await realpath(exported)];
  const names = ['原交办版本','剧组候选','混音导出'];
  report.video = [];
  report.beacon = {roi,startFrame:144,unit:'8-bit gray',consecutiveRise:[.6,1.2,1.8]};
  for (const [index,file] of files.entries()) {
    const name=names[index];
    const stats=verifyVideo(file,name);
    const light=measure(file);
    const expected=index===0 ? 165 : 177;
    check(light.first===expected,name+' 灯光起始帧预期 '+expected+'，实际 '+(light.first??'未检测到'));
    report.video.push({name,sha256:await sha(file),...stats,light});
  }
  report.unmodified = compare(files[0],files[1],144);
  report.exportMatch = compare(files[1],files[2],216);
  check(report.unmodified.maxRMSE<=1,'剧组画面前三镜与原版差异超出容许值');
  check(report.exportMatch.maxRMSE<=3,'混音导出画面与剧组候选差异超出容许值');
  report.wind = windComparison(wind,exported);
  report.evidence = comparisonFrames(files);
}

try { await verify(); } catch (error) { failures.push(error.message); }
report.ok = failures.length===0;
await writeFile(join(out,'report.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({ok:report.ok,dir:out,first:report.video?.map(v=>v.light.first),
  priorShotsMaxRMSE:report.unmodified?.maxRMSE,exportMaxRMSE:report.exportMatch?.maxRMSE,
  windMinCorrelation:report.wind&&Math.min(...report.wind.seconds.map(s=>s.correlation)),failures},null,2));
if (!report.ok) process.exitCode=1;
