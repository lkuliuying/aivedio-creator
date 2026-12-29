import type { AttachmentType, LyricsData, Project, Shot, TaskInput } from '../shared/desktop.ts';
import { formatLyricsForPrompt } from '../shared/lyrics.ts';

const startingPoints = {
  music:'先分析歌曲的节拍、段落和歌词，围绕原声设计 MV，切镜不要改变既定歌曲时长。',
  narration:'按已有旁白重音、停顿、句意分镜和安排字幕，保留录音。',
  article:'保留文章原意，改编为脚本、角色和逐句旁白，安排分镜与字幕。',
  idea:'从灵感提炼故事、角色、画风、运镜和声音方案，完成原创短片。',
  linked:'基于当前工程修改指定部分，保留其他镜头、原声和共享绘制逻辑。',
  video:'以导入的视频为基础，按导演意图制作新版本。',
};
const attachmentTypeNames: Record<AttachmentType, string> = {
  image: '图片', audio: '音频', video: '视频', text: '文本',
};
export function lyricsContext(lyrics?: LyricsData) {
  if (!lyrics) return undefined;
  return {
    文件名: lyrics.name, 相对路径: lyrics.path, 格式: lyrics.format, 带时间轴: lyrics.timed,
    句数: lyrics.lines.length, 内容: formatLyricsForPrompt(lyrics),
  };
}

export function brief(
  p: Project,
  task: TaskInput,
  attachments?: Array<{ name: string; relPath: string; type: AttachmentType }>,
){
  const base=p.versions.find(v=>v.id===(task.versionId??p.selected));
  const role=p.team.find(a=>a.agent===task.agent)?.role||'制作';
  const previous=task.type==='chat'&&!task.discussion
    ? p.jobs.filter(j=>j.reply&&j.status==='done'&&!j.proposal&&j.agent===task.agent).slice(-6)
      .map(j=>({agent:j.agent,prompt:j.prompt,reply:j.reply!.slice(0,2000)}))
    : [];
  const context={
    片名:p.title,创意:p.brief,制作阶段:p.stage,职责:role,团队:p.team,此前讨论:previous,
    时刻:task.time,出点:task.end,框选:task.rect,镜头:base?.id===p.selected?p.shots:base?.shots??p.shots,选中版本:base?.label,画面时长:base?.duration,
    批注:p.marks.filter(m=>m.versionId===base?.id),素材:p.assets.map(a=>({名称:a.name,相对路径:a.path.replace(/^source\//,''),时长:a.duration,类别:a.type})),
    歌词:lyricsContext(p.lyrics),
  };
  const attachmentSection = attachments?.length ? [
    '用户本轮附带参考文件（仅读取当前工作目录内的这些相对路径，不要访问目录外路径）：',
    ...attachments.map(a => `- ${a.relPath}（原名：${a.name}，类型：${attachmentTypeNames[a.type] ?? a.type}）`),
    ...(task.agent === 'codex' && attachments.some(a => a.type === 'image') ? ['其中图片附件已同步直接传入本轮视觉上下文。'] : []),
  ].join('\n') : '';
  const message=[
    '你是试片室的影视创作者。'+startingPoints[p.kind],
    '只处理当前任务。禁止联网调用其他服务、上传文件、外部工具、付费调用或访问工作目录以外的内容。不能替导演验收。未听到的音频和未看到的画面要如实说明。',
    JSON.stringify(context),
    ...(attachmentSection ? [attachmentSection] : []),
    '导演要求：'+task.prompt,
  ];
  if(task.type==='chat') return [...message,'用中文回答，提出可独立交接的完整创作方案和关键取舍。指出对已有方案的修改。仅讨论，等待导演确认，不要制作或修改文件。'].join('\n');
  const stage=p.autonomy==='auto'?'按已确认的要求做到完整候选片，留待导演验收。':
    p.stage==='idea'?'制作方向小样，保留故事及声音提案，候选片等待导演确认方向。':
    p.stage==='sample'?'制作有声粗分镜和可审阅的关键戏，等导演确认样片。':'按已确认的分镜完成整片或指定的返修。';
  return [...message,stage,p.autonomy==='ask'?'本次只完成指定的一步。':'',
    '优先直接修改已有绘制源码，保持原来的 renderFrame(t) 约定，可以写 index.html 或生成 result.mp4。不要改 media 输入。'+
    '也可以仅在回复中交回 JSON，宿主会离线渲染。必须提供可播放成果或足以实际绘制画面的完整代码。',
    '最终回复单个 JSON 对象。格式 {"summary":"中文修改说明","duration":8,"width":1280,"height":720,"fps":30,'+
    '"shots":[{"title":"镜头名","start":0,"end":8,"description":"动作与台词"}],'+
    '"cues":[{"kind":"voice","text":"旁白","start":0}],"draw":"完整的 JavaScript 绘制函数体"}。',
    'draw 可使用 ctx (Canvas 2D)、w、h、t (成片秒数)、duration、await image("media/…")、await video("media/…",t)。'+
    '使用确定性的时间函数，每帧完整绘制。不要引入在线资源。若已交回文件可省略 draw。不要编造文件路径。'+
    '声音可用本地旁白 voice、环境 ambience(风或雨)、动作 effect(脚步或敲击)，每条含 text、start、可选 duration。不要重复已有音轨。'+
    '多个镜头用绝对时间。为复杂动作设计起势和落点，勿用标题卡代替叙事。'].join('\n');
}

export type Cue={kind:'voice'|'ambience'|'effect';text:string;start:number;duration?:number};
export type Delivery={summary:string;duration:number;width:number;height:number;fps:number;shots:Shot[];draw?:string;cues:Cue[]};
export function parseDelivery(text:string):Delivery {
  const source=text.trim().replace(/^\x60{3}(?:json)?\s*/i,'').replace(/\s*\x60{3}$/,'');
  let data;
  try{data=JSON.parse(source)} catch{ data={summary:text.slice(0,4000)} }
  if(!data || typeof data!=='object') throw new Error('制作者交回的说明无效');
  const {width=1280,height=720,fps=30,duration=8}=data;
  if(!Number.isFinite(duration)||duration<=0||duration>14400)throw new Error('交回的时长不在有效范围内');
  const shots:Shot[]=[], cues:Cue[]=[];
  for(const s of data.shots??[]) {
    if(typeof s?.title!=='string'||!Number.isFinite(s.start)||!Number.isFinite(s.end)||s.start<0||s.end<=s.start)
      throw new Error('分镜缺少有效起止时间');
    shots.push({id:String(shots.length+1),title:s.title,start:s.start,end:s.end,description:String(s.description??'')});
  }
  for(const c of data.cues??[]) {
    if(!['voice','ambience','effect'].includes(c?.kind)||typeof c.text!=='string'||!Number.isFinite(c.start)||c.start<0||
      (c.duration!==undefined&&(!Number.isFinite(c.duration)||c.duration<=0||c.duration>600)))throw new Error('声音制作参数无效');
    cues.push({kind:c.kind,text:c.text,start:c.start,duration:c.duration});
  }
  return {summary:String(data.summary||'收到新的制作版本').slice(0,8000),duration,width,height,fps,shots,cues,
    draw:typeof data.draw==='string'?data.draw:undefined};
}

export function scenePage(d: Delivery) {
  if(!Number.isInteger(d.width)||!Number.isInteger(d.height)||!d.draw)throw new Error('缺少可渲染的画面');
  return '<!doctype html><meta charset="utf-8"><canvas width="'+d.width+'" height="'+d.height+'"></canvas><script>\n'+
    'const ctx=document.querySelector("canvas").getContext("2d"),w=ctx.canvas.width,h=ctx.canvas.height,duration='+d.duration+';\n'+
    'const media=new Map(); async function image(src){if(!media.has(src)){const i=new Image();i.src=src;await i.decode();media.set(src,i)}return media.get(src)}\n'+
    'async function video(src,t){if(!media.has(src)){const v=document.createElement("video");v.muted=true;await new Promise((ok,no)=>{v.onloadeddata=ok;v.onerror=()=>no(Error("无法读取 "+src));v.src=src});media.set(src,v)}const v=media.get(src),pos=Math.max(0,Math.min(t,v.duration-0.001));if(v.currentTime!==pos)await new Promise((ok,no)=>{v.onseeked=ok;v.onerror=no;v.currentTime=pos});return v}\n'+
    'window.renderFrame=async t=>{ctx.reset();\n'+d.draw.replace(/<\/script/gi,'<\\/script')+'\n};window.__ready=true;<\/script>';
}
