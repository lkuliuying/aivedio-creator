// VideoCut · 设计原型。所有修改请求只写入当前浏览器。
'use strict';
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const esc = s => String(s ?? '').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const icons = {
  timeline:'M3 4h18v6H3zM3 14h18v6H3zM8 4v6m6-6v6',
  folded:'M3 17h18M7 11l5-5 5 5',
  down:'M6 9l6 6 6-6', close:'M6 6l12 12M18 6 6 18', check:'M5 12l4 4L19 6',
  history:'M3 11a9 9 0 119 10 9 9 0 01-7-3.4M3 4.5V11h6M12 7v5l3 2',
  keys:'M4 5h16a2 2 0 012 2v10a2 2 0 01-2 2H4a2 2 0 01-2-2V7a2 2 0 012-2ZM6 9h.1M10 9h.1M14 9h.1M18 9h.1M6 12h.1M10 12h.1M14 12h.1M18 12h.1M8 15.3h8',
  panel:'M4 4h16a1.5 1.5 0 011.5 1.5v13A1.5 1.5 0 0120 20H4a1.5 1.5 0 01-1.5-1.5v-13A1.5 1.5 0 014 4ZM15 4v16',
  replay:'M3 5v6h6M3 11a9 9 0 119 10 9 9 0 01-7-3.5',
  prev:'M5 5v14M19 6 9.5 12 19 18Z', next:'M19 5v14M5 6l9.5 6L5 18Z',
  play:'M6 3.8 20 12 6 20.2Z', pause:'M6.5 4.5h3v15h-3zM14.5 4.5h3v15h-3z',
  repeat:'M17 2.5 21 6l-4 3.5M21 6H7a4 4 0 00-4 4v1M7 21.5 3 18l4-3.5M3 18h14a4 4 0 004-4v-1',
  volume:'M3 9h4l5-4v14l-5-4H3ZM15.5 8a6 6 0 010 8M18.5 5a10 10 0 010 14',
  muted:'M3 9h4l5-4v14l-5-4H3ZM16 9l6 6M22 9l-6 6',
  expand:'M3 9V4h6M15 4h6v5M21 15v5h-6M9 20H3v-5',
  shrink:'M9 4v5H3M21 9h-6V4M15 20v-5h6M3 15h6v5',
  range:'M8 4H5v16h3M16 4h3v16h-3M9 12h6',
  film:'M3 4h18v16H3ZM7 4v16M17 4v16M3 9h4M17 9h4M3 15h4M17 15h4',
  music:'M9 17V5l11-2v12M9 9l11-2M9 17a3 2.6 0 11-6 0 3 2.6 0 116 0M20 15a3 2.6 0 11-6 0 3 2.6 0 116 0',
  clap:'M3 9h18v10a1 1 0 01-1 1H4a1 1 0 01-1-1zM3 9 2 5l17-3 1 4zM7 4.2l3 3.5M13 3.1l3 3.6',
  single:'M4 5h16a1 1 0 011 1v12a1 1 0 01-1 1H4a1 1 0 01-1-1V6a1 1 0 011-1Z',
  pair:'M2 5h8v14H2zM14 5h8v14h-8z', split:'M9 5H3v14h6M15 5h6v14h-6M12 2v20',
  slide:'M8 7l-5 5 5 5M16 7l5 5-5 5',
  arrow:'M4 12h16m-6-6 6 6-6 6',
  eye:'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12ZM15 12a3 3 0 11-6 0 3 3 0 116 0',
  box:'M8 3H4a1 1 0 00-1 1v4M16 3h4a1 1 0 011 1v4M3 16v4a1 1 0 001 1h4M21 16v4a1 1 0 01-1 1h-4M8 12h8M12 8v8',
  back:'M20 12H4m6-6-6 6 6 6',
  folder:'M2.5 6V4h7l2.5 3h9.5v12h-19zM3 10h18',
  pin:'M18 10c0 4-6 11-6 11S6 14 6 10a6 6 0 1112 0ZM14 10a2 2 0 11-4 0 2 2 0 114 0',
};
function icon(name){
  return `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true" fill="${['play','pause'].includes(name)?'currentColor':'none'}" stroke="currentColor" stroke-width="1.75" stroke-linejoin="round" stroke-linecap="round"><path d="${icons[name]}"/></svg>`;
}
$$('[data-icon]').forEach(n=>n.outerHTML=icon(n.dataset.icon));
const btn=(doWhat, label, cls='', attrs='')=>`<button data-do="${doWhat}" class="${cls}" ${attrs}>${label}</button>`;
const control=name=>$('.controls [data-do="'+name+'"]');
const time = (sec, exact=true)=>{
  const cs=Math.round(sec*100);
  return [Math.floor(cs/6000),Math.floor(cs/100)%60].map(v=>String(v).padStart(2,'0')).join(':')+(exact?'.'+String(cs%100).padStart(2,'0'):'');
};
const pct=n=>100*n+'%';
let noticeTimer;
function notify(msg){
  const toast=$('#toast');
  toast.textContent=msg;
  toast.hidden=false;
  clearTimeout(noticeTimer);
  noticeTimer=setTimeout(()=>toast.hidden=true,2900);
}

const proposals = {
  a:{name:'夜色剪影',line:'萤火映出树影，金色藤蔓在前方引路。',note:'让女孩跑起来有摆臂，缩小藤蔓前端的光球，沿途开出小金花。',keep:'保留夜色里发光的树和横向跟拍。',change:'女孩的手臂随步子前后摆动，藤蔓绕过树根，沿途开出金色小花。',key:10.766667},
  b:{name:'水彩绘本',line:'柔光穿过树冠，女孩带着精灵奔跑。',note:'别让她一直往前跑。让她折回来，为掉队的小精灵撑起一片叶子。',keep:'保留精灵跟跑的起势和林子尽头的暖光。',change:'下雨后女孩折返，用叶子给精灵挡雨，再带它一起跑向亮处。',key:17.5}
};
const demoName='我不曾忘记';
const storageKey='videocut.director.prototype.2';
const duration=27.5, frames=30, firstFrame=323/30;
const emptyDraft=()=>({mark:null,note:'',keep:''});
const fresh=()=>({
  step:1, selected:'', active:'a', take:'after', view:'single', wipe:.5,
  t:firstFrame, loop:true, start:10, end:22, initial:[10,22],
  idea:'想让这场奔跑，有一种快到家的感觉。', drafts:{a:emptyDraft(),b:emptyDraft()},
  history:[], approved:false, reviewed:false
});
let s=fresh(), persistent=true;
try {const saved=JSON.parse(localStorage.getItem(storageKey));if(saved)s=saved}
catch {persistent=false}
let song={demo:true,name:demoName,src:'media/track.mp3',offset:149,lo:0,hi:duration,peaks:samplePeaks};
let savedDemo=s;
function save(){
  if(!song.demo||!persistent)return;
  try {localStorage.setItem(storageKey,JSON.stringify(s))} catch {persistent=false}
}
function log(title,detail='',position=s.t){
  const mark=s.step===2&&draft().mark;
  s.history.unshift({title,detail,position,version:source(),range:[s.start,s.end],mark:mark?{...mark}:null});
  save();
}
function source(){
  if(s.step===1)return s.active;
  return s.selected+(s.step===3 && s.take==='after'?'r':'');
}
const draft=()=>s.drafts[s.selected];
const stamp=v=>time(v+song.offset);
// Demo audio is already trimmed. Only its displayed timecode starts at 02:29.
const mediaOffset=()=>song.demo?0:song.offset;
const fraction=v=>(v-song.lo)/(song.hi-song.lo);
const valid=v=>clamp(v,song.lo,song.hi-1/frames);
const title=v=>v[0].toUpperCase()+' · '+proposals[v[0]].name+(v.endsWith('r')?' · 返修版':'');
const audio=$('#sound');
const videos={};
let playing=false, speed=1, raf=0, pair=[], scrub=false;
for(const id of ['a','b','ar','br']){
  const v=document.createElement('video');
  v.muted=true;v.playsInline=true;v.preload='auto';
  v.poster='media/'+id+'.webp';
  v.src='media/'+id+'.webm';
  v.onloadedmetadata=()=>{v.currentTime=s.t};
  v.onerror=()=>notify('样片读取失败，请用 Chrome 或 Edge 打开完整原型目录。');
  videos[id]=v;
  $('#media').append(v);
}
audio.volume=.68;
audio.onerror=()=>notify('声音读取失败，请检查音频文件。');
function syncVideos(force=false){
  for(const id of pair){
    const v=videos[id];
    if(v.readyState && (force||Math.abs(v.currentTime-s.t)>.085&&!v.seeking))v.currentTime=s.t;
    if(playing&&v.paused){
      v.playbackRate=speed;
      v.play().catch(e=>{if(e.name!=='AbortError')notify('无法播放样片，请再次点击播放。')});
    }
  }
}
function tick(){
  if(!playing)return;
  const t=audio.currentTime-mediaOffset();
  // Scrubbing outside the range is intentional. Loop only when we actually cross its end.
  const crossedOut=s.loop&&s.t<s.end&&t>=s.end;
  if(crossedOut||t>=song.hi-.012||audio.ended){
    if(s.loop){
      seek(s.start);
      if(audio.paused)audio.play().catch(()=>pause());
    }
    else {pause();seek(song.hi);return}
  } else {
    s.t=valid(t);syncVideos();position();
  }
  raf=requestAnimationFrame(tick);
}
function seek(t){
  s.t=valid(t);
  audio.currentTime=s.t+mediaOffset();
  syncVideos(true);position();
  if(!playing&&!scrub)save();
}
function play(at){
  if(typeof at==='number')seek(at);
  else if(s.t>=song.hi-1/frames-.001)seek(s.loop?s.start:song.lo);
  if(playing)return;
  playing=true;
  audio.playbackRate=speed;audio.currentTime=s.t+mediaOffset();
  audio.play().catch(e=>{if(e.name!=='AbortError'){pause();notify('暂时无法播放，请检查音频。')}});
  syncVideos(true);
  playState();
  position();raf=requestAnimationFrame(tick);
}
function pause(){
  cancelAnimationFrame(raf);playing=false;audio.pause();
  Object.values(videos).forEach(v=>v.pause());
  syncVideos(true);playState();position();save();
}
function playState(){
  const playButton=control('play');
  playButton.innerHTML=icon(playing?'pause':'play');
  playButton.title=(playing?'暂停':'播放')+'  空格';
  playButton.setAttribute('aria-pressed',playing);
}
function togglePlay(){if(playing)pause();else play()}
function position(){
  $('#now').textContent=stamp(s.t);
  const progress=pct(fraction(s.t));
  $('#needle').style.left=progress;
  $('#progressTime').style.width=progress;
  const mark=s.selected&&draft().mark;
  const show=mark&&s.step>=2&&source()===s.selected&&s.view==='single'&&!playing&&Math.abs(mark.t-s.t)<.017;
  $('#mark').hidden=!show;
  if(show)paintMark(mark);
  $('#frameTip').hidden=!(s.step===2&&!playing&&!mark);
}
function paintMark(m){
  const box=$('#mark');
  box.classList.toggle('point',m.w===0);
  Object.assign(box.style,{left:pct(m.x),top:pct(m.y),width:pct(m.w),height:pct(m.h)});
}
function wipe(){
  $('#wipe').style.left=pct(s.wipe);
  if(s.view==='split')videos[pair[1]].style.clipPath='inset(0 0 0 '+pct(s.wipe)+')';
}
function paintScreen(){
  const changed=s.step===1?['a','b']:s.step===2?[s.selected]:[s.selected,s.selected+'r'];
  const single=s.view==='single';
  const current=source();
  for(const [id,v] of Object.entries(videos)){
    if(!changed.includes(id))v.pause();
    v.style.clipPath='';
    v.className=(single?id===current:changed.includes(id))?'on':'';
    if(changed[1]===id)v.classList.add('right');
    v.style.zIndex=id===changed[1]?'1':'0';
  }
  $('#media').style.zIndex='-1';
  const needSync=changed.join()!==pair.join();
  pair=changed;
  if(needSync)syncVideos(true);
  $('#screen').className=s.view+(s.step===2?' marking':'');
  const stage=id=>s.step===3?(id.endsWith('r')?'改后':'改前'):proposals[id].name;
  const shortcut=id=>s.step===3?(id.endsWith('r')?'2':'1'):id.toUpperCase();
  const badge=id=>'<b>'+shortcut(id)+'</b>'+stage(id);
  $('#sourceLabel').innerHTML='<b>'+current[0].toUpperCase()+'</b><span>'+stage(current)+'</span>';
  $('#sourceLabel').classList.toggle('review',s.step===3);
  $('#versions').innerHTML=pair.map(id=>{
    if(s.step===2)return '<span>'+badge(id)+'</span>';
    const value=s.step===1?id:(id.endsWith('r')?'after':'before');
    return btn(s.step===1?'option':'take',badge(id),id===current?'active':'',
      'data-id="'+value+'" aria-pressed="'+(id===current)+'"');
  }).join('');
  $('#versions').classList.toggle('dual',!single);
  $('#tags').innerHTML=(single?[]:pair).map(id=>
    `<span class="tag ${id!==current?'off':''}"><b>${id[0].toUpperCase()}</b>${proposals[id[0]].name}${s.step===3?(id.endsWith('r')?' · 改后':' · 改前'):''}</span>`
  ).join('');
  $('#frameTip').textContent='点一下标位置，拖动画框';
  wipe();
  $('#strip').style.setProperty('--strip','url("media/'+current+'-strip.webp")');
  position();
}

// The playhead and both candidates share the same sample time. Only the audio element is audible.
function waveform(canvas,peaks,from=0,to=1){
  const w=canvas.clientWidth,h=canvas.clientHeight;
  if(!w||!h)return;
  const d=window.devicePixelRatio||1;
  canvas.width=w*d;canvas.height=h*d;
  const ctx=canvas.getContext('2d');
  ctx.scale(d,d);ctx.fillStyle='#92c4cd';
  const bars=Math.floor(w/3);
  for(let i=0;i<bars;i++){
    const pos=n=>Math.floor((from+n/bars*(to-from))*peaks.length);
    let sum=0,stop=Math.max(pos(i)+1,pos(i+1));
    for(let j=pos(i);j<stop;j++)sum+=peaks[j]||0;
    const size=Math.min(h-3,Math.max(2,Math.round(Math.pow(sum/(stop-pos(i))/100,2)*h*.95)));
    ctx.fillRect(Math.round(i*w/bars),(h-size)/2,2,size);
  }
}
function ruler(){
  const w=$('#tracks').clientWidth, len=song.hi-song.lo;
  if(!w)return;
  const step=[.5,1,2,3,4,5,10].find(v=>v*w/len>67)||10;
  let html='';
  const start=song.lo+song.offset;
  for(let at=Math.ceil(4*start/step);at*step/4<start+len;at++){
    const f=(at*step/4-start)/len;
    const big=at%4===0&&f*w>19&&(1-f)*w>19;
    html+=`<span class="tick ${big?'big':''}" style="left:${pct(f)}">${big?'<time>'+time(at*step/4,false)+'</time>':''}</span>`;
  }
  $('#ruler').innerHTML=html;
  const height=$('#strip').clientHeight;
  const count=height?Math.max(1,Math.round(w/(height*1.78))):0;
  $('#strip').innerHTML=Array.from({length:count},(_,i)=>{
    const index=Math.floor((song.lo+(i+.5)/count*len)/duration*32);
    return '<span style="background-position:'+pct(index/31)+' center"></span>';
  }).join('');
  const a=song.demo?0:start/song.length,b=song.demo?1:(start+len)/song.length;
  waveform($('#wave canvas'),song.peaks,a,b);
}
function paintRange(){
  $('#range').style.left=pct(fraction(s.start));
  $('#range').style.right=pct(1-fraction(s.end));
  $('#range').classList.toggle('free',!s.loop);
  control('loop').classList.toggle('active',s.loop);
  control('loop').setAttribute('aria-pressed',s.loop);
  $('#range').title='循环区间 '+stamp(s.start)+' – '+stamp(s.end);
  $('#bounds').textContent=stamp(s.start)+' – '+stamp(s.end)+'   '+(s.end-s.start).toFixed(1)+' s';
  $('#progressRange').style.left=pct(fraction(s.start));
  $('#progressRange').style.right=pct(1-fraction(s.end));
  $('#progressRange').hidden=!s.loop;
  if($('#len'))$('#len').textContent=(s.end-s.start).toFixed(1)+' s';
  const mark=s.selected&&draft().mark;
  $('#pin').hidden=!(s.step>1&&mark);
  if(mark)$('#pin').style.left=pct(fraction(mark.t));
}
let dragging=false;
function gesture(el,start,move,end){
  let down=false;
  el.addEventListener('pointerdown',e=>{
    if(e.button!==0||dragging||start(e)===false)return;
    dragging=down=true;el.setPointerCapture(e.pointerId);
  });
  el.addEventListener('pointermove',e=>{if(down)move(e)});
  el.addEventListener('lostpointercapture',e=>{if(down){dragging=down=false;end(e);wake()}});
}
function point(el,e){
  const b=el.getBoundingClientRect();
  return {x:clamp((e.clientX-b.left)/b.width,0,1),y:clamp((e.clientY-b.top)/b.height,0,1)};
}
const trackTime=e=>song.lo+point($('#tracks'),e).x*(song.hi-song.lo);
const tracks=$('#tracks'),hoverTime=$('#hoverTime');
function readTrack(e){
  if(scrub&&(drag.edge||drag.range)){
    tracks.classList.add('adjusting');
    hoverTime.hidden=true;
    return;
  }
  hoverTime.hidden=false;
  hoverTime.textContent=stamp(valid(trackTime(e)));
  hoverTime.style.left='clamp(26px,'+pct(point(tracks,e).x)+',100% - 26px)';
}
tracks.addEventListener('pointermove',readTrack);
tracks.addEventListener('pointerleave',()=>hoverTime.hidden=true);
let drag;
gesture($('#tracks'),e=>{
  if(e.target.id==='pin'){jump();return false}
  pause();scrub=true;
  drag={edge:e.target.dataset.edge,select:!!e.target.closest('#wave'),from:trackTime(e)};
  if(!drag.edge)seek(drag.from);
},e=>{
  const t=trackTime(e);
  if(drag.edge==='in')s.start=Math.min(t,s.end-.5);
  else if(drag.edge==='out')s.end=Math.max(t,s.start+.5);
  else if(drag.select&&Math.abs(t-drag.from)>.5){
    [s.start,s.end]=[Math.min(t,drag.from),Math.max(t,drag.from)];
    drag.range=true;
  }
  if(drag.edge||drag.range){s.loop=true;paintRange();readTrack(e)}
  seek(t);
},()=>{
  scrub=false;
  tracks.classList.remove('adjusting');
  hoverTime.hidden=true;
  if(drag.range||drag.edge)seek(s.start);
  save();
});
const editWipe=e=>{s.wipe=clamp(point($('#screen'),e).x,.02,.98);wipe()};
gesture($('#wipe'),editWipe,editWipe,save);
let anchor;
function drawBox(e){
  const p=point($('#draw'),e);
  const box={t:s.t,source:s.selected,range:[s.start,s.end],x:Math.min(anchor.x,p.x),y:Math.min(anchor.y,p.y),w:Math.abs(anchor.x-p.x),h:Math.abs(anchor.y-p.y)};
  if(box.w<.012||box.h<.02)Object.assign(box,{x:anchor.x,y:anchor.y,w:0,h:0});
  draft().mark=box;
  $('#mark').hidden=false;paintMark(box);
}
gesture($('#draw'),e=>{
  if(s.step!==2||immersed()){
    if(s.view==='split'){editWipe(e);return}
    return false;
  }
  pause();
  seek(Math.floor(s.t*frames+.0001)/frames);
  anchor=point($('#draw'),e);drawBox(e);
  $('#frameTip').hidden=true;
},e=>{if(s.view==='split')editWipe(e);else if(anchor)drawBox(e)},()=>{
  if(anchor){anchor=null;showSide();paintRange();position()}
  save();
});
function jump(){
  const m=draft()?.mark;if(!m)return;
  pause();s.take='before';s.view='single';
  [s.start,s.end]=m.range;
  if(m.t<s.start||m.t>=s.end)s.loop=false;
  seek(m.t);render();
}
const primary=(name,label)=>btn(name,label+' '+icon('arrow'),'primary');
function steps(){
  $('#steps').innerHTML=['选歌','选方案','改一镜','验收'].map((label,index)=>{
    const passed=index<s.step||index===3&&s.approved;
    return btn('step',`<span class="stepno">${passed?icon('check'):'0'+(index+1)}</span>${label}`,
      s.step===index?'current':passed?'passed':'',`data-index="${index}" ${s.step===index?'aria-current="step"':''}`);
  }).join('<span class="join"></span>');
}
function viewSwitch(){
  return '<div class="switcher" aria-label="预览方式">'+[['single','单画面'],['pair','并排'],['split','划像']].map(([id,text])=>
    btn('view',icon(id)+text,s.view===id?'active':'',`data-id="${id}" aria-pressed="${s.view===id}"`)).join('')+'</div>';
}
function poster(id,key){
  return `<span class="poster"><img src="media/${id}${s.step===3&&id[0]==='b'?'-key':''}.webp" alt=""><b>${key}</b></span>`;
}
const shot=()=>`<div class="eyebrow">${icon('clap')} 镜头 13 <span>/</span> ${song.demo?'副歌 2':'样片试配'} <time title="当前选区长度" id="len">${(s.end-s.start).toFixed(1)} s</time></div>`;
function showSide(){
  const body=$('#body'), footer=$('#actions');
  const option=proposals[s.selected];
  const letter=s.selected.toUpperCase();
  if(s.step===1){
    body.innerHTML=shot()+'<h1>森林追光</h1><p class="brief">'+esc(s.idea||'女孩跟着一束光，跑向森林的尽头。')+'</p>'+
      viewSwitch()+'<div class="candidates">'+Object.entries(proposals).map(([id,plan])=>{
        const active=s.active===id;
        return btn('option',poster(id,id.toUpperCase())+
          `<span class="choice">${plan.name}<span class="states">${s.selected===id?'<em class="adopted">'+icon('check')+'已采用</em>':''}${active?'<em class="watching">'+icon('eye')+'<span>'+(s.view==='single'?'预览中':'当前')+'</span></em>':''}</span></span><span class="caption">${plan.line}</span>`,
          'candidate'+(active?' active':''),`data-id="${id}" aria-pressed="${active}"`);
      }).join('')+'</div>'+
      '<div class="shortcut"><kbd>A</kbd><kbd>B</kbd> 切换方案 <i></i> <kbd>F</kbd> 沉浸观看</div>';
    footer.innerHTML=primary('choose','采用方案 '+s.active.toUpperCase())+btn('reject','两案都不选','tertiary');
  }else if(s.step===2){
    const d=draft();
    body.innerHTML=`<div class="decision"><b>${letter}</b>${option.name}<em class="adopted">${icon('check')}已采用</em>${btn('compare','重选方案','text')}</div>
      <div class="hair"></div>
      <h1>修改这一镜</h1>
      <p class="brief">在画面上点击或框选，标出你想改的地方。</p>
      <div class="pinbar">${d.mark?icon('pin')+btn('jump','<time>'+stamp(d.mark.t)+'</time> · '+(d.mark.w?'框选区域':'标记点'),'text')+btn('clear','清除','text'):icon('box')+'未标位置，默认指向当前选区'}</div>
      <div class="fields">
        <div><div class="hrow"><label for="note">希望怎么改</label>${btn('sample','填入示例','text')}</div>
        <textarea rows="3" id="note" maxlength="360" placeholder="说说这处动作、构图或节奏哪里不对…">${esc(d.note)}</textarea></div>
        <div><label for="keep">要保留的部分 <span class="small">· 可选</span></label>
        <textarea id="keep" maxlength="240" rows="2" placeholder="比如，保留林子尽头的那束光">${esc(d.keep)}</textarea></div>
      </div>`;
    for(const id of ['note','keep'])$('#'+id).oninput=e=>{d[id]=e.target.value;save()};
    footer.innerHTML='<p class="hint">原型会记录你的意见，并展示已有返修样片。不会调用 AI 生成新画面。</p>'+primary('submit','记录并查看返修');
  }else{
    const d=draft();
    body.innerHTML=shot()+`<h1 class="${s.approved?'good':''}">${s.approved?'这一镜已通过':'验收返修'}</h1>
      <p class="brief">${letter} · ${option.name}　/　历史样片</p>${viewSwitch()}
      <div class="reviewtabs">${['before','after'].map((v,i)=>btn('take',poster(s.selected+(i?'r':''),i+1)+(i?'改后':'改前'),s.take===v?'active':'',`data-id="${v}" aria-pressed="${s.take===v}"`)).join('')}</div>
      <div class="previewNote"><strong>样片实际变化</strong>${option.change}</div>
      <div class="hrow">${btn('key',icon('eye')+'看关键动作','text')}${btn('context',icon('replay')+'带前后段播放','text')}</div>
      <div class="hair"></div>
      <div class="hrow"><h3>我的意见</h3>${d.mark?btn('jump',icon('pin')+stamp(d.mark.t),'text'):''}</div>
      <p class="previewNote">${esc(d.note)}</p>
      ${d.keep?'<p class="previewNote"><strong>要保留</strong>'+esc(d.keep)+'</p>':''}`;
    if(s.approved)footer.innerHTML=btn('history',icon('history')+' 查看本轮记录','secondary')+btn('undo','撤回验收','tertiary');
    else footer.innerHTML=btn('accept',icon('check')+' 通过这一镜','primary')+btn('return','退回再改','tertiary');
  }
}
function render(){
  $('#songName').textContent=song.name;
  document.title=song.name+' · VideoCut 试片室 02';
  steps();showSide();paintScreen();paintRange();ruler();save();
}
function go(step){
  pause();s.step=step;s.view='single';
  if(step===2)s.reviewed=false;
  if(step===3)s.take='after';
  document.body.classList.remove('collapsed');
  $('#body').scrollTop=0;
  render();
}
function preview(id){
  if(s.step===1)s.active=id;
  else if(s.step===3)s.take=id;
  else return;
  const prev=document.activeElement;
  const zone=prev.closest('#versions,aside');
  showSide();paintScreen();save();
  if(zone&&prev.dataset.do){
    zone.querySelector('[data-do="'+prev.dataset.do+'"][data-id="'+prev.dataset.id+'"]')?.focus({preventScroll:true});
  }
  if(immersed())flashVersion();
}
function choose(){
  pause();
  const changed=s.selected!==s.active;
  s.selected=s.active;
  if(changed){s.reviewed=false;s.approved=false}
  log('采用 '+title(s.selected),s.idea);
  go(changed||!s.approved?2:3);
}
function submit(){
  const d=draft();
  if(!d.note.trim()){$('#note').focus();notify('写一句修改意见，或点「填入示例」体验。');return}
  pause();
  if(d.mark){[s.start,s.end]=d.mark.range;seek(d.mark.t)}
  s.reviewed=true;s.approved=false;
  log(title(s.selected)+' · 修改意见',d.note+(d.keep?'\n保留 · '+d.keep:''),d.mark?.t??s.t);
  go(3);
  const key=proposals[s.selected].key;
  if(!d.mark)seek(key>=s.start&&key<s.end?key:s.start);
  if(d.mark&&(s.t<s.start||s.t>=s.end)){s.loop=false;paintRange();save()}
  notify('正在查看预制返修片，可按 1 / 2 切换改前和改后。');
}

const modal=$('#modal');
function openDialog(heading,html){
  pause();$('#toast').hidden=true;
  $('#dialogTitle').textContent=heading;$('#content').innerHTML=html;
  if(!modal.open)modal.showModal();
}
function help(){
  const keys=[['播放 / 暂停','Space'],['切换方案','A','B'],['改前 / 改后','1','2'],['逐帧查看','←','→'],['从选区起点播放','R'],['循环 / 静音','L','M'],['沉浸观看 / 退出','F','Esc'],['显示或隐藏侧栏','P'],['展开或收起画面轨','T']];
  openDialog('快捷键与原型说明',keys.map(([label,...ks])=>`<div class="hrow hotkey">${label}<span>${ks.map(k=>'<kbd>'+k+'</kbd>').join(' ')}</span></div>`).join('')+
    '<div class="hair"></div><p>双击普通预览进出沉浸。改镜时画面用于标记，划像时用于拖动分界，请用 F。拖动画面轨定位，拖动波形选一段循环。双击时间轴恢复初始选区。开启循环时，从选区外也能起播，经过出点或播到片尾会回到入点。画面来自《我不曾忘记》四段历史视频，预览统一为 30 fps。</p><p class="return">原型不派发 AI 任务，不修改原作。示例进度保存在此浏览器，自选音频和相关记录只在当前页面有效。</p>');
}
function history(){
  openDialog('本轮记录',`<p>${esc(song.name)}　·　${song.demo&&persistent?'本机浏览器保存':'仅本次打开有效'}</p><div class="hair"></div>`+
    (s.history.map(item=>`<div class="record"><h3>${esc(item.title)}</h3><time class="small">${stamp(item.position)}</time><p>${esc(item.detail)}</p></div>`).join('')||'<p>采用方案、提出修改或通过验收后，决定会留在这里。</p>')+
    btn('reset','重新体验这一轮','secondary'));
}
function reject(){
  openDialog('两案都不选','<p>把下一轮要试的方向记下来。保留两份样片，随时可以回来比较。</p><label for="why">还想看怎样的演法？</label><textarea id="why" rows="3" maxlength="360" placeholder="比如，改成精灵的视角，从草叶间一路追上女孩。"></textarea>'+primary('defer','记下新方向'));
}
function confirmReset(){
  openDialog('重新体验？','<p>清空本轮的选择、批注和验收记录，回到两套方案。原作不受影响。</p>'+primary('again','清空本轮记录')+btn('close','取消','secondary'));
}

// Local audio can temporarily replace the sample. It is never uploaded or saved.
let pickSong=null, audition=null, cursorFrame, loadId=0;
const demoTrack={demo:true,src:'media/track.mp3',name:demoName,peaks:samplePeaks,length:duration};
function closeSong(){
  ++loadId;
  cancelAnimationFrame(cursorFrame);
  if(audition)audition.pause();
  if(pickSong&&!pickSong.demo&&pickSong.src!==song.src)URL.revokeObjectURL(pickSong.src);
  pickSong=null;audition=null;
}
modal.addEventListener('close',closeSong);
function selectSong(track=song){
  const same=track.src===song.src;
  closeSong();
  const start=track.demo?savedDemo.initial[0]:same?s.initial[0]+song.offset:0;
  const loaded=track.demo?savedDemo:s;
  const length=track.demo?duration:track.length;
  const len=Math.min(12,length);
  pickSong={...track,length,len,start:clamp(start,0,length-len)};
  openDialog('选歌与试片段落',`
    <div class="song">
      <div class="hrow"><div class="line">${icon('music')}<h3 class="truncate">${esc(track.name)}</h3></div>${btn('file',icon('folder')+'换一首','text')}</div>
      <div id="samplebar"><canvas></canvas><div id="selection"></div><div id="cursor" hidden></div></div>
      <div class="hrow"><div class="line listen">${btn('listen',icon('play'),'','title="试听选区" aria-label="试听选区"')}<time id="songTime"></time></div><span class="small">${len.toFixed(1)} s</span></div>
    </div>
    <div id="fileHint" class="hint">拖入音频或点「换一首」。拖动波形选择试片起点。</div>
    <label for="idea">关于这段音乐，你想到什么？</label>
    <textarea id="idea" rows="2" maxlength="90" placeholder="一句感受就够了，也可以先留空。">${esc(track.demo||same?loaded.idea:'')}</textarea>
    <p class="return">${track.demo?'示例取自原曲 02:29 至 02:56.50。':'音频只在此页试听，刷新后恢复示例。'} 两个方案均使用《我不曾忘记》已有画面，不会按新歌自动生成。</p>
    ${primary('use','看两个方案')}
    ${track.demo?'':btn('restore','回到示例歌曲','secondary')}
  `);
  audition=new Audio(track.src);audition.volume=.68;audition.muted=audio.muted;
  waveform($('#samplebar canvas'),track.peaks);
  const select=e=>{
    stopListening();
    pickSong.start=clamp(point($('#samplebar'),e).x*length-len/2,0,length-len);
    sampleRange();
  };
  gesture($('#samplebar'),select,select,()=>{});
  sampleRange();
}
function sampleRange(){
  const {start,len,length,demo}=pickSong;
  $('#selection').style.left=pct(start/length);
  $('#selection').style.width=pct(len/length);
  const offset=demo?149:0;
  $('#songTime').textContent=time(start+offset)+' – '+time(start+len+offset);
}
function stopListening(){
  cancelAnimationFrame(cursorFrame);
  audition.pause();
  $('#cursor').hidden=true;
  $('[data-do=listen]').innerHTML=icon('play');
}
function listen(){
  if(!audition.paused){stopListening();return}
  const {start,len,length}=pickSong;
  audition.currentTime=start;
  audition.play().catch(()=>{if(pickSong){stopListening();$('#fileHint').textContent='无法试听，请重新选择音频。'}});
  $('[data-do=listen]').innerHTML=icon('pause');
  $('#cursor').hidden=false;
  function update(){
    $('#cursor').style.left=pct(audition.currentTime/length);
    if(audition.ended||audition.currentTime>=start+len){stopListening();return}
    cursorFrame=requestAnimationFrame(update);
  }
  update();
}
async function readFile(file){
  if(!file)return;
  if(!pickSong)selectSong();
  stopListening();
  const id=++loadId;
  $('#fileHint').textContent='正在读取本地波形…';
  $('[data-do=use]').disabled=true;
  try{
    const buffer=await new OfflineAudioContext(1,1,12000).decodeAudioData(await file.arrayBuffer());
    if(id!==loadId)return;
    if(buffer.duration<1)throw new Error();
    const data=buffer.getChannelData(0);
    const count=Math.min(60000,Math.max(1600,Math.floor(buffer.duration*65)));
    const peaks=Array.from({length:count},(_,i)=>{
      let peak=0;
      for(let j=Math.floor(i*data.length/count);j<(i+1)*data.length/count;j+=3)peak=Math.max(peak,Math.abs(data[j]));
      return Math.min(100,Math.round(100*peak));
    });
    const idea=$('#idea').value;
    selectSong({demo:false,src:URL.createObjectURL(file),name:file.name.replace(/\.[^.]+$/,''),peaks,length:buffer.duration});
    if(idea!==s.idea)$('#idea').value=idea;
  }catch{
    if(id!==loadId)return;
    $('#fileHint').textContent='音频无法读取，请选至少一秒的 MP3、WAV 或其他浏览器支持的音频。';
    $('#fileHint').classList.add('error');$('[data-do=use]').disabled=false;
  }
}
function useSong(){
  const chosen=pickSong;
  const same=song.src===chosen.src;
  const start=chosen.demo?chosen.start:10;
  const end=start+chosen.len;
  const offset=chosen.demo?149:chosen.start-start;
  const changed=(!same||Math.abs(offset-song.offset)>.0001||Math.abs(s.initial[0]-start)>.0001);
  const idea=$('#idea').value.trim();
  const restore=chosen.demo&&!same&&Math.abs(savedDemo.initial[0]-start)<.0001;
  const replaces=(chosen.demo&&!restore&&savedDemo.history.length)||(!song.demo&&s.history.length);
  if(changed&&replaces&&!confirm('离开当前试片段落将清空对应的临时决定。确定继续吗？'))return;
  if(!song.demo&&!same)URL.revokeObjectURL(song.src);
  if(song.demo&&!chosen.demo)savedDemo=s;
  song={...chosen,offset,lo:Math.max(0,-offset),hi:chosen.demo?duration:Math.min(duration,chosen.length-offset)};
  if(changed){
    s=restore?savedDemo:fresh();
    if(!restore){s.initial=[start,end];s.start=start;s.end=end;s.t=start+Math.min(23/30,chosen.len/2)}
    audio.src=song.src;
  }
  if(song.demo)savedDemo=s;
  s.idea=idea;modal.close();
  if(restore)render();else go(1);
  seek(s.t);
}
$('#pick').onchange=e=>{readFile(e.target.files[0]);e.target.value=''};
document.addEventListener('dragover',e=>e.preventDefault());
document.addEventListener('drop',e=>{e.preventDefault();if(!immersed())readFile(e.dataTransfer.files[0])});

function gotoStep(n){
  if(!n){selectSong();return}
  if(n===s.step)return;
  if(n>1&&!s.selected){notify('先采用一个方案，再修改这一镜。');return}
  if(n===3&&!s.reviewed){notify('先记下这镜的修改意见，再查看返修。');return}
  if(s.step===1&&s.selected&&s.selected!==s.active){notify('目前采用的是 '+s.selected.toUpperCase()+' 案。如需切换，请先采用当前方案。');return}
  if(n===2&&s.approved){notify('如需再改，请先在验收页撤回通过。');return}
  go(n);
}
// Only the layout changes in immersion. Audio, video elements, drafts and time stay live.
const immersed=()=>document.body.classList.contains('focus');
let idleTimer,flashTimer,clickTimer,scrollBefore=0,sideBefore=0;
function wake(){
  if(!immersed())return;
  document.body.classList.remove('idle','peek');
  clearTimeout(idleTimer);
  idleTimer=setTimeout(()=>{
    if(!dragging&&!modal.open)document.body.classList.add('idle');
  },2100);
}
function flashVersion(){
  if(!document.body.classList.contains('idle')){wake();return}
  document.body.classList.add('peek');
  clearTimeout(flashTimer);
  flashTimer=setTimeout(()=>document.body.classList.remove('peek'),1250);
}
function setImmersion(on){
  if(dragging)return;
  if(on){scrollBefore=window.scrollY;sideBefore=$('#body').scrollTop}
  clearTimeout(clickTimer);
  clearTimeout(flashTimer);
  clearTimeout(idleTimer);
  $('#toast').hidden=true;
  hoverTime.hidden=true;
  document.body.classList.remove('idle','peek');
  document.body.classList.toggle('focus',on);
  const button=control('focus'),label=on?'退出沉浸':'沉浸观看';
  button.innerHTML=icon(on?'shrink':'expand')+'<span>'+(on?'退出':'沉浸')+'</span>';
  button.title=label+'  F';
  button.setAttribute('aria-label',label);
  if(document.activeElement.matches(':focus-visible'))button.focus({preventScroll:true});
  if(on)wake();
  else {
    $('#body').scrollTop=sideBefore;
    window.scrollTo(0,scrollBefore);
  }
}
const monitor=$('.monitor');
monitor.addEventListener('pointermove',e=>{if(e.pointerType!=='touch')wake()});
// The cinema scrubber shares the timebase but never changes the working range.
const progressBar=$('#progress');
function scrubCinema(e){
  seek(song.lo+point(progressBar,e).x*(song.hi-song.lo));
}
gesture(progressBar,e=>{
  pause();
  scrub=true;
  scrubCinema(e);
},scrubCinema,()=>{scrub=false;save()});
let touchWake=false;
monitor.addEventListener('pointerdown',e=>{
  touchWake=e.pointerType==='touch'&&document.body.classList.contains('idle');
  wake();
});
document.addEventListener('pointerdown',()=>clearTimeout(clickTimer),true);
modal.addEventListener('close',wake);
// A double click has priority over a delayed single click. Marking and wipe own their gestures.
$('#draw').addEventListener('click',e=>{
  if((s.step===2&&!immersed())||s.view==='split'||touchWake)return;
  clearTimeout(clickTimer);
  if(e.detail===2){setImmersion(!immersed());return}
  if(e.detail===1)clickTimer=setTimeout(togglePlay,450);
});
function toggleTimeline(){
  const compact=document.body.classList.toggle('compact');
  const b=control('timeline');
  b.innerHTML=icon(compact?'folded':'timeline');
  b.setAttribute('aria-expanded',!compact);
  b.setAttribute('aria-label',compact?'展开画面轨':'收起画面轨');
  b.title=b.getAttribute('aria-label')+'  T';
}
function act(name,el){
  clearTimeout(clickTimer);
  if(dragging)return;
  if(immersed()){
    if(['panel','timeline'].includes(name))return;
    if(!['take','option'].includes(name))wake();
  }
  switch(name){
    case 'song':selectSong();break;
    case 'step':gotoStep(+el.dataset.index);break;
    case 'help':help();break;
    case 'history':history();break;
    case 'panel':
      if(!matchMedia('(max-width:760px)').matches)document.body.classList.toggle('collapsed');
      break;
    case 'focus':setImmersion(!immersed());break;
    case 'timeline':toggleTimeline();break;
    case 'view':s.view=el.dataset.id;paintScreen();showSide();save();break;
    case 'option':case 'take':preview(el.dataset.id);break;
    case 'play':togglePlay();break;
    case 'prev':case 'next':
      pause();seek((Math.round(s.t*frames)+(name==='next'?1:-1))/frames);break;
    case 'start':play(s.start);break;
    case 'loop':s.loop=!s.loop;paintRange();save();break;
    case 'range':[s.start,s.end]=s.initial;s.loop=true;paintRange();seek(s.start);break;
    case 'mute':audio.muted=!audio.muted;control('mute').innerHTML=icon(audio.muted?'muted':'volume');break;
    case 'speed':
      speed=({1:1.5,1.5:2,2:.5,.5:.75,.75:1})[speed];
      audio.playbackRate=speed;pair.forEach(id=>videos[id].playbackRate=speed);
      control('speed').textContent=speed+'×';break;
    case 'choose':choose();break;
    case 'compare':go(1);break;
    case 'reject':reject();break;
    case 'defer':
      if(!$('#why').value.trim()){$('#why').focus();return}
      log('两案暂不采用',$('#why').value.trim());s.selected='';s.approved=false;s.reviewed=false;
      modal.close();render();notify('新方向已记入本轮记录。原型保留两案供回看。');break;
    case 'jump':jump();break;
    case 'clear':draft().mark=null;render();break;
    case 'sample':{
      const p=proposals[s.selected];
      const d=draft();
      if(d.note&&d.note!==p.note&& !confirm('要用示例替换当前修改意见吗？'))return;
      d.note=p.note;d.keep=d.keep||p.keep;showSide();save();break;
    }
    case 'submit':submit();break;
    case 'key':
      pause();s.take='after';
      const key=proposals[s.selected].key;
      if(key<song.lo||key>=song.hi){render();notify('这段音频太短，没覆盖该动作。');break}
      if(key<s.start||key>=s.end)s.loop=false;
      seek(key);render();break;
    case 'context':s.loop=false;paintRange();play(song.lo);save();break;
    case 'accept':
      if(s.take==='before'&&s.view==='single'){preview('after');notify('已切到改后画面，请确认后再通过。');return}
      pause();s.approved=true;s.take='after';s.view='single';
      log('通过 '+title(source()),'本次只确认这一镜的返修样片。');render();
      notify('这一镜已通过，可以随时撤回。');break;
    case 'return':case 'undo':
      s.approved=false;s.reviewed=false;
      log(name==='undo'?'撤回验收':'退回再改',title(s.selected+'r'));
      go(2);if(draft().mark)jump();break;
    case 'close':modal.close();break;
    case 'reset':confirmReset();break;
    case 'again':{
      modal.close();
      if(song.demo){s=fresh();savedDemo=s}
      else {s={...fresh(),idea:s.idea,initial:s.initial,start:s.initial[0],end:s.initial[1],t:s.initial[0]}}
      go(1);seek(s.t);break;
    }
    case 'file':$('#pick').click();break;
    case 'listen':listen();break;
    case 'use':useSong();break;
    case 'restore':selectSong(demoTrack);break;
  }
}
document.addEventListener('click',e=>{
  const el=e.target.closest('[data-do]');
  if(el)act(el.dataset.do,el);
});
modal.addEventListener('click',e=>{
  const b=modal.getBoundingClientRect();
  if(e.target===modal&&(e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom))modal.close();
});
$('#tracks').ondblclick=()=>act('range');
document.addEventListener('keydown',e=>{
  if(modal.open||e.isComposing||e.ctrlKey||e.metaKey||e.altKey||e.target.closest('input,textarea'))return;
  const key=e.key.toLowerCase();
  if(key==='escape'&&document.body.classList.contains('focus')){act('focus');return}
  if(key==='tab'){wake();return}
  if(dragging)return;
  clearTimeout(clickTimer);
  const name={' ':'play',arrowleft:'prev',arrowright:'next',l:'loop',m:'mute',r:'start',f:'focus',t:'timeline',p:'panel','?':'help'}[key];
  if(name){
    e.preventDefault();
    if(!e.repeat||name==='prev'||name==='next')act(name);
  }else if(s.step===1&&['a','b'].includes(key))preview(key);
  else if(s.step===3&&['1','2'].includes(key))preview(key==='1'?'before':'after');
});
matchMedia('(max-width:760px)').addEventListener('change',e=>{
  if(e.matches)document.body.classList.remove('collapsed');
});
new ResizeObserver(ruler).observe($('#tracks'));
window.addEventListener('pagehide',save);
document.addEventListener('visibilitychange',()=>{if(document.hidden){clearTimeout(clickTimer);pause()}});
render();
