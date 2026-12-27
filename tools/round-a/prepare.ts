// 把隔离的森林试演装入正式工作台。已存在的项目（含创作者选择）绝不覆盖。
import { execFileSync } from 'node:child_process';
import { cp, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { StudioConfig } from '../../shared/studio-config.ts';
import type { RecordFile } from '../../server/rehearsal.ts';
import { digest, importTake } from '../../server/take.ts';
import { convertTimeline } from '../../server/timeline.ts';
import { readConfig, readJson } from '../../server/config.ts';

const home = resolve(import.meta.dirname,'../../tmp/round-a');
const source = resolve(import.meta.dirname,'../../../nerverforget');
const copy = join(home,'forest/work/base');
const original = await readConfig(join(source,'studio/studio.json'));
const offset = 159, duration = 14, fps = 30;
const target = process.argv[2] ?? 'forest';
if (!/^[a-z0-9_-]+$/.test(target)) throw Error('使用独立的试演目录名');
const projects = resolve(import.meta.dirname,'../../local/works');
await mkdir(projects,{recursive:true});
await mkdir(join(projects,target));
const root = await realpath(join(projects,target));
for (const dir of ['incoming','media','studio']) await mkdir(join(root,dir));

const audio = join(source,original.audio!.path);
const track = 'media/original.wav';
// 从头解码后用时间样点裁切，避免 MP3 粗定位落在临近的压缩帧。
execFileSync('ffmpeg',['-nostdin','-v','error','-i',audio,'-vn','-af',
  'atrim=start=' + offset + ':duration=' + duration + ',asetpts=PTS-STARTPTS','-c:a','pcm_s16le',join(root,track)]);
const timing = await readJson(join(copy,'data/timeline.json'),'节拍');
const lyrics = await readJson(join(copy,'data/lyrics.json'),'歌词');
const timeline = convertTimeline(original,timing,lyrics);
const within = (t:number) => t >= offset && t < offset + duration;
const relative = (t:number) => Math.round((t-offset)*1e6)/1e6;
function clip<T extends {start:number;end:number}>(items:T[]) {
  return items.filter(t => t.end > offset && t.start < offset+duration)
    .map(t => ({...t,start:Math.max(0,relative(t.start)),end:Math.min(duration,relative(t.end))}));
}
const env = timeline.envelope!;
const local = {
  fps:env.rate, duration, bpm:timeline.bpm, beats:timeline.beats.filter(within).map(relative),
  accents:timeline.accents?.filter(within).map(relative), sections:clip(timeline.sections),
  env:{mix:env.values.slice(offset*env.rate,(offset+duration)*env.rate)},
  lines:clip(timeline.cues).map(c => ({...c,id:c.id.slice(1),singer:c.speaker})), singers:timeline.speakers,
};
const data = 'media/timeline.json';
await writeFile(join(root,data), JSON.stringify(local));
const config:StudioConfig = {
  schemaVersion:1, kind:'mv', title:'我不曾忘记 · 森林', rehearsal:true, fps, duration, frame:{width:960,height:540},
  audio:{path:track}, timeline:{timing:{path:data,format:'nerverforget-timeline-v1'},cues:{path:data,format:'nerverforget-lyrics-v1'}},
  previews:[],
};
const takes = [];
for (const [id,label,note,frame] of [
  ['base','原版','女孩撑叶，精灵在叶下跳起。',255],
  ['a','等雨停','精灵先松开手，多等一瞬，再压低身子跳起来。',231],
  ['b','碰一下手','女孩点头递出手，精灵跳起来回应她。',266],
] as const) {
  const take = await importTake(root,join(home,'forest/media',id+'.mp4'),config,id,label,note,frame);
  const snapshot = join(root,'snapshots',id);
  for (const name of ['src','data','render/cdp.mjs','capture.json']) {
    await cp(join(home,'forest/work',id,name),join(snapshot,name),{recursive:true});
  }
  const capture = JSON.parse(await readFile(join(snapshot,'capture.json'),'utf8'));
  if (capture.sha256 !== take.sha256) throw Error('画面与渲染记录不匹配 ' + id);
  for (const [file,hash] of Object.entries(capture.inputs)) {
    if (digest(await readFile(join(snapshot,file))) !== hash) throw Error('创作副本与渲染记录不匹配 ' + id + file);
  }
  takes.push(take);
  config.previews.push({type:'video', id, label, path:take.path});
}
if (new Set(takes.map(t => t.sha256)).size !== takes.length) throw Error('试演内容重复');
const s:RecordFile = {
  rev:0, focus:{take:'base',frame:210,range:[5,12]}, takes, history:[],
  timeline:convertTimeline(config,local,local),
  brief:{
    work:'我不曾忘记', shot:'13 · 林间避雨', offset,
    production:{ snapshots:'snapshots/{take}',entry:'src/scenes/forest.js',
      renderer:resolve(import.meta.dirname,'forest/render.mjs') },
    question:{prompt:'你更想看到谁先靠近？',options:['女孩先走回来','精灵先等她']},
    source:{path:audio,sha256:digest(await readFile(audio))},
    audio:{path:track,sha256:digest(await readFile(join(root,track)))},
    intent:'她折回来撑起叶子。让人看见精灵从害怕到愿意再跟她走。',
    constraints:['本轮试演沿用绘本画风、同一条原声和 169.13 秒切回奔跑的时刻。'],
    analysis:'原声从原曲 159 秒起连续裁切 14 秒。拍点为 analysis/features.py 估计，段落为手工划分，歌词采用副本 data/lyrics.json 的校订时间。未直接听辨原曲。',
    cuts:[{start:0,label:'队尾落单'},{start:2.57,label:'精灵淋雨'},{start:3.93,label:'折返撑叶'},{start:10.13,label:'牵手再跑'}],
    review:{frame:255, fact:'原版精灵在起跳前已经举着手，落地后仍是同一个姿势。',interpretation:'这只手贴着帽沿，容易看漏它对女孩的回应。'},
  },
};
await writeFile(join(root,'studio/rehearsal.json'),JSON.stringify(s,null,2));
await writeFile(join(root,'studio/studio.json'),JSON.stringify(config,null,2));
console.log('已装入', root, takes.map(t=>[t.id,t.sha256]), '位置 /?trial=' + target);
