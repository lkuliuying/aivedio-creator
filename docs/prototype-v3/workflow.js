// One shot, one draft per direction, one historical return per source.
// A submission owns its target and wording. Later edits never mutate these snapshots.
'use strict';
const Work = {
  draft(){return {note:'',keep:'',mark:null,undo:[]}},
  latest(state,id){return state.jobs.find(job=>job.plan===id)},
  delivered(state,id){return state.jobs.find(job=>job.plan===id&&job.candidate)},
  record(state,point){
    const plan=state.selected, d=state.drafts[plan];
    if(!d.note.trim()||point.source!==plan)return;
    const last=this.latest(state,plan);
    if(last&&!['returned','cancelled'].includes(last.status))return;
    const job={id:state.jobs.length+1,plan,shot:13,status:'waiting',candidate:null,
      note:d.note.trim(),keep:d.keep.trim(),mark:structuredClone(point),events:['waiting']};
    state.jobs.unshift(job);
    state.drafts[plan]=this.draft();
    return job;
  },
  move(state,job,status){
    const routes={waiting:['review','cancelled'],review:['accepted','returned'],accepted:['review']};
    if(!job||this.latest(state,state.selected)!==job||!routes[job.status]?.includes(status))return false;
    if(job.status==='waiting'&&status==='review'){
      if(this.delivered(state,job.plan))return false;
      job.candidate=job.plan+'r';
    }
    if(status==='returned'||status==='cancelled'){
      state.drafts[job.plan]={...this.draft(),mark:structuredClone(job.mark),note:job.note,keep:job.keep};
    }
    job.status=status;
    job.events.push(status);
    return true;
  }
};

const labels={waiting:'等待接手',review:'待验收',accepted:'已通过',returned:'已退回',cancelled:'已撤回提交'};
const codeOf=id=>id[0].toUpperCase()+(id.endsWith('r')?'02':'01');
const num=n=>String(n).padStart(2,'0');
const momentLabel=m=>m.x==null?'时间点':m.w?'框选区域':'标记点';
const pointNow=()=>({t:valid(Math.round(s.t*frames)/frames),source:s.selected,range:[s.start,s.end],loop:s.loop});
let inspection=null, marking=false, held='', run=null;
const latest=()=>Work.latest(s,s.selected);
const jobNow=()=>inspection?.job||latest();
const hasReturn=job=>job?.status==='review'||job?.status==='accepted';
const editing=()=>s.step===2&&!inspection&&(!latest()||['cancelled','returned'].includes(latest().status));
const target=()=>s.step===1?null:editing()?draft().mark:jobNow()?.mark;
function restoreTarget(m){
  [s.start,s.end]=m.range;
  s.loop=m.loop;
  s.view='single';s.take='before';s.t=m.t;
}
function fixPoint(){
  if(!draft().mark)draft().mark=pointNow();
}
function rememberMark(){
  const d=draft();
  d.undo.push(d.mark);
  if(d.undo.length>30)d.undo.shift();
}
function changeMark(action){
  if(!editing())return;
  const d=draft();
  pause();
  if(action==='marker'){
    marking=!marking;
    if(marking)seek(pointNow().t);
  }else{
    marking=false;
    if(action==='unmark'){
      rememberMark();
      const m=d.mark;
      d.mark=m&&(d.note||d.keep)?{source:m.source,t:m.t,range:m.range,loop:m.loop}:null;
    }else if(action==='undoMark'){
      if(!d.undo.length)return;
      d.mark=d.undo.pop();
      if(d.mark)restoreTarget(d.mark);
      else if(d.note||d.keep)fixPoint();
    }else if(action==='bind'){
      rememberMark();
      d.mark={...d.mark,...pointNow()};
    }
  }
  render();
}
function jump(){
  const m=target();
  if(!m)return;
  pause();marking=false;restoreTarget(m);render();
}
function choose(){
  pause();
  const changed=s.selected!==s.active;
  s.selected=s.active;
  if(changed)log('采用 '+title(s.selected),s.idea);
  openBranch();
}
function openBranch(){
  const job=latest();
  if(hasReturn(job)){go(3);return}
  const m=job?.status==='waiting'?job.mark:draft().mark;
  if(m)restoreTarget(m);
  go(2);
}
function submit(){
  if(!editing())return;
  if(!draft().note.trim()){$('#note').focus();notify('写一句希望修改的地方，或填入示例。');return}
  pause();fixPoint();
  const job=Work.record(s,draft().mark);
  if(!job)return;
  marking=false;restoreTarget(job.mark);
  go(2);
}
function changeJob(status){
  if(inspection)return;
  const job=latest();
  if(status==='review'||status==='accepted'){
    const video=videos[job.plan+'r'];
    if(video.error||!video.readyState){notify('返修片还未载入，请检查本机样片。');return}
  }
  if(status==='accepted'&&shouldShowAfter()){
    s.view='single';preview('after');return;
  }
  pause();
  if(!Work.move(s,job,status))return;
  if(status==='review'||status==='accepted'){
    s.take='after';s.view='single';
    go(3);
    if(status==='review'&&job.events.length===2)seek(valid(proposals[job.plan].key));
  }else{
    restoreTarget(job.mark);go(2);
    if(status==='returned')notify('已退回 '+codeOf(job.candidate)+'，在原标记上继续修改。');
  }
}
function go(step){
  pause();
  marking=false;
  s.step=step;s.view='single';
  if(step===3)s.take='after';
  document.body.classList.remove('collapsed');
  $('#body').scrollTop=0;
  render();
}
function gotoStep(n){
  if(inspection){leaveRecord();return}
  if(!n){selectSong();return}
  if(n===s.step)return;
  if(n===1){go(1);return}
  if(!s.selected){notify('先采用一个方案，再修改这一镜。');return}
  if(s.step===1&&s.selected!==s.active){notify('当前采用的是 '+s.selected.toUpperCase()+' 案，请切回该案或采用新方案。');return}
  if(n===3){
    if(hasReturn(latest()))go(3);
    else notify(latest()?.status==='waiting'?'仍在等待交回，暂时没有可验收的版本。':'提交意见并收到候选后，才能验收。');
  }else if(hasReturn(latest()))readRecord(latest());
  else openBranch();
}

// Historical inspection never switches the adopted branch or overwrites an editable draft.
function readRecord(job){
  if(!job)return;
  if(modal.open)modal.close();
  pause();marking=false;
  if(!inspection)inspection={workspace:s,collapsed:document.body.classList.contains('collapsed'),top:$('#body').scrollTop};
  inspection.job=job;
  s={...inspection.workspace,selected:job.plan,active:job.plan,step:job.candidate?3:2};
  restoreTarget(job.mark);
  document.body.classList.remove('collapsed');
  $('#body').scrollTop=0;
  render();
}
function leaveRecord(){
  if(!inspection)return;
  pause();s=inspection.workspace;
  document.body.classList.toggle('collapsed',inspection.collapsed);
  const top=inspection.top;
  inspection=null;render();$('#body').scrollTop=top;
}
function resumeJob(){
  const job=inspection.job;
  leaveRecord();
  s.active=job.plan;
  if(job.plan!==s.selected){go(1);return}
  openBranch();jump();
}
function openDraft(id){
  modal.close();pause();
  if(s.selected===id){openBranch();return}
  if(s.drafts[id].mark)restoreTarget(s.drafts[id].mark);
  s.active=id;go(1);
  notify('已定位到 '+id.toUpperCase()+' 案。采用后可继续原草稿。');
}

// Replay has an independent out point. The timeline selection and loop flag stay untouched.
function excerpt(){
  const b=s.selected==='b';
  const [start,end]=b?[14,22]:[9,15];
  const cues=b?[[14.2,'折返'],[17.5,'撑叶'],[626/30,'再起跑']]:[[9.6,'摆臂'],[323/30,'藤蔓'],[13.5,'开花']];
  return {start:Math.max(start,song.lo),end:Math.min(end,song.hi),
    cues:cues.filter(([t])=>t>=song.lo&&t<song.hi)};
}
function playExcerpt(){
  if(run){finishExcerpt();return}
  if(s.step!==3)return;
  const {start,end}=excerpt();
  if(end-start<.1)return;
  pause();
  run={start,end,resume:s.t};
  showRun();
  play(start);
}
function finishExcerpt(){
  if(!run)return;
  const t=run.resume;
  pause();seek(t);
}
function showRun(){
  const track=$('#runSpan'), b=$('[data-do=context]');
  track.hidden=!run;
  if(run){track.style.left=pct(fraction(run.start));track.style.width=pct(fraction(run.end)-fraction(run.start))}
  $('#tracks').classList.toggle('running',!!run);
  if(b){
    b.classList.toggle('on',!!run);
    b.innerHTML=icon(run?'stop':'play')+(run?'停止并返回':'连看动作');
  }
}
function goCue(t){
  if(s.step!==3)return;
  pause();seek(t);
}
function holdCompare(on){
  if(on){
    if(held||dragging||s.view!=='single'||pair.length!==2||modal.open)return;
    held=pair.find(id=>id!==source());
  }else{
    if(!held)return;
    held='';
  }
  document.body.classList.toggle('holding',!!held);
  const hint=$('#holdBadge');
  hint.hidden=!held;
  if(held)hint.textContent='对照  '+codeOf(held)+' · '+(s.step===1?proposals[held].name:held.endsWith('r')?'改后':'改前');
  paintScreen();
}

// Right-hand inspector
function bindLabel(m){return m?stamp(m.t):'未定位'}
function binding(m){
  if(!m)return `<div class="noPin">${icon('pin')}<span>落笔时自动记住这一帧</span>${btn('bind','绑定当前帧','text')}</div>`;
  const box=m.x==null?'':`<span class="miniMark ${m.w?'':'dot'}" style="left:${pct(m.x)};top:${pct(m.y)};width:${pct(m.w)};height:${pct(m.h)}"></span>`;
  return btn('jump',`<span class="miniFrame"><video muted playsinline preload="metadata" src="media/${m.source}.webm#t=${m.t.toFixed(4)}"></video>${box}</span>
    <span class="pinData"><strong>${codeOf(m.source)} · ${stamp(m.t)}</strong><small>${momentLabel(m)} · 回到原帧</small></span>${icon('locate')}`,
    'binding',`title="回到原帧，恢复选区 ${stamp(m.range[0])} – ${stamp(m.range[1])}"`);
}
function brief(job){
  return `<div class="request">
    <div class="hrow"><h3>修改单 <span>${num(job.id)}</span></h3><time title="落笔时的选区">${job.mark.range.map(stamp).join(' – ')}</time></div>
    ${binding(job.mark)}
    <div class="opinion"><strong>改</strong><p>${esc(job.note)}</p></div>
    ${job.keep?`<div class="opinion keep"><strong>留</strong><p>${esc(job.keep)}</p></div>`:''}
  </div>`;
}
function peekButton(){
  if(s.view!=='single')return `<div class="compareHint">${icon(s.view)}${s.view==='pair'?'左右顺序固定，点击一侧单看':'拖动分界，比较同一位置'}</div>`;
  const other=s.step===1?(s.active==='a'?'B':'A'):(s.take==='after'?'改前':'改后');
  return btn('hold',icon('swap')+'按住看 '+other+' <kbd>Q</kbd>','hold','title="暂看另一版，松开回到当前画面"');
}
function comparePanel(body,footer){
  const letter=s.active.toUpperCase(),same=s.active===s.selected;
  const job=Work.latest(s,s.active);
  const next=hasReturn(job)?(job.status==='accepted'?'查看验收':'继续验收'):job?.status==='waiting'?'查看进度':'继续改镜';
  body.innerHTML=shot()+`<h1>森林追光</h1><p class="brief">${esc(s.idea||'女孩跟着一束光，跑向森林的尽头。')}</p>`+
    viewSwitch()+'<div class="candidates">'+Object.entries(proposals).map(([id,plan])=>{
      const active=s.active===id;
      const saved=Work.latest(s,id);
      const flag=hasReturn(saved)||saved?.status==='waiting'?labels[saved.status]:s.drafts[id].mark?'有草稿':'';
      return btn('option',poster(id,id.toUpperCase())+
        `<span class="choice">${plan.name}<span class="states">${s.selected===id?'<em class="adopted">'+icon('check')+'已采用</em>':''}${active?'<em class="watching">'+icon('eye')+'<span>'+(s.view==='single'?'预览中':'当前')+'</span></em>':''}</span></span>
        <span class="caption">${plan.line}</span>${flag?'<span class="planFlag">'+flag+'</span>':''}`,
        'candidate'+(active?' active':''),`data-id="${id}" aria-pressed="${active}"`);
    }).join('')+`</div><div class="compareTools"><span><kbd>A</kbd> <kbd>B</kbd> 切换</span>${peekButton()}</div>`;
  footer.innerHTML=primary('choose',same?next+' · '+letter:'采用方案 '+letter)+btn('reject','两案都不选','tertiary');
}
function editBinding(m){
  if(!m)return binding(null);
  return binding(m)+`<div class="linkedRange"><time>${m.range.map(stamp).join(' – ')}</time>
    ${btn('bind','更新时刻与选区','text','title="保留原框，改用此刻的时间和选区"')}</div>`;
}
function editingPanel(body,footer){
  const d=draft();
  const previous=Work.delivered(s,s.selected);
  body.innerHTML=`<div class="decision"><b>${codeOf(s.selected)}</b>${proposals[s.selected].name}<em class="adopted">${icon('check')}已采用</em>${btn('compare','重选方案','text')}</div>
    <h1>修改这一镜</h1>
    <div class="markButtons">
      ${btn('marker',icon('box')+(marking?'取消标记':d.mark?.x!=null?'重新标记':'在画面标记')+'<kbd>D</kbd>',marking?'lit':'',`aria-pressed="${marking}"`)}
      ${btn('undoMark',icon('undo')+'撤销','',`title="撤销最近一次标记  Ctrl Z" ${d.undo.length?'':'disabled'}`)}
      ${btn('unmark',icon('trash'),'','aria-label="清除标记" title="清除标记" '+(d.mark?.x!=null||d.mark&&!d.note&&!d.keep?'':'disabled'))}
    </div>
    <div id="binding">${editBinding(d.mark)}</div>
    <div class="fields">
      <div><div class="hrow"><label for="note">希望怎么改</label>${btn('sample','填入示例','text')}</div>
      <textarea rows="3" id="note" maxlength="360" placeholder="描述这处动作、构图或节奏…">${esc(d.note)}</textarea></div>
      <div><label for="keep">要保留的部分 <span class="small">· 可选</span></label>
      <textarea id="keep" maxlength="240" rows="2" placeholder="比如，保留林子尽头的那束光">${esc(d.keep)}</textarea></div>
    </div>
    ${previous?btn('recall',icon('history')+'回看已退回的 '+codeOf(previous.candidate),'text backRecord','data-job="'+previous.id+'"'):''}`;
  for(const id of ['note','keep'])$('#'+id).oninput=e=>{
    d[id]=e.target.value;
    if(!d.mark&&(d.note.trim()||d.keep.trim())){
      fixPoint();$('#binding').innerHTML=editBinding(d.mark);paintRange();
    }
    $('[data-do=unmark]').disabled=d.mark?.x==null&&!!(d.note||d.keep);
    save();
  };
  footer.innerHTML='<p class="hint">'+(previous?'上次交回已归档。本次提交会等待新版本。':'提交后在本机等待接手，可用历史返修演练。')+'</p>'+primary('submit','提交这一镜的意见');
}
function waitingPanel(body,footer,job){
  const used=Work.delivered(s,job.plan);
  body.innerHTML=`<div class="decision"><b>${codeOf(job.plan)}</b>${proposals[job.plan].name}${!inspection?btn('compare','回看两案','text'):''}</div>
    <h1>${inspection?'回看修改单':'等待接手'}</h1>
    <p class="brief">${inspection?labels[job.status]:'意见已留在本机，尚未交给 Agent。'}</p>
    <div class="hair"></div>${brief(job)}`;
  if(inspection)return;
  body.innerHTML+=`<div class="hair"></div><div class="archive">
    <h3>${icon('history')}${used?'暂无新的交回':'历史样片演练'}</h3>
    ${used?`<p>${codeOf(used.candidate)} 已退回，仅供回看。下一份候选还未交回。</p>${btn('recall','查看上次的修改单','text','data-job="'+used.id+'"')}`:
      `<p>可载入本机已有的 ${codeOf(job.plan+'r')} 检查差异。这段样片早于你的意见。</p>`}
  </div>`;
  footer.innerHTML=(used?'':primary('receive','载入历史返修 '+codeOf(job.plan+'r')))+btn('cancelJob','撤回提交，继续编辑',used?'secondary':'tertiary');
}
const shouldShowAfter=()=>s.take==='before'||s.view==='split';
function reviewPanel(body,footer,job){
  const data=excerpt(), approved=job.status==='accepted',id=codeOf(job.candidate);
  body.innerHTML=`<div class="eyebrow">${icon('clap')} 镜头 13 <span>/</span> ${proposals[job.plan].name}<em class="${approved?'adopted':''}">${labels[job.status]}</em></div>
    <div class="hrow headLine"><h1>${inspection?'回看返修':approved?'这一镜已通过':'验收返修'}</h1><span>历史样片</span></div>
    ${viewSwitch()}
    <div class="reviewtabs">${['before','after'].map((v,i)=>{
      const source=i?job.candidate:job.plan;
      return btn('take',poster(source,i+1)+`<span>${i?'改后':'改前'} <small>${codeOf(source)}</small></span>`,s.take===v?'active':'',`data-id="${v}" aria-pressed="${s.take===v}"`);
    }).join('')}</div>
    <div class="playScene">
      ${data.end-data.start>.1?`<div class="hrow">${btn('context','','runButton')}<time>${time(data.start+song.offset,false)} – ${time(data.end+song.offset,false)}</time></div>
      <div class="cues">${data.cues.map(([t,name])=>btn('cue',name,'','data-t="'+t+'" title="'+stamp(t)+'"')).join('')}</div>`:'<p class="hint">自选音频没有覆盖这段动作。</p>'}
      ${peekButton()}
    </div>
    ${brief(job)}`;
  if(inspection)return;
  footer.innerHTML=approved?btn('history',icon('history')+' 查看记录','secondary')+btn('undo','撤回验收','tertiary'):
    btn('accept',shouldShowAfter()?icon('eye')+' 看改后 '+id:icon('check')+' 通过 '+id,'primary')+btn('return','退回再改','tertiary');
}
function showSide(){
  const body=$('#body'), footer=$('#actions');
  const top=body.scrollTop;
  body.dataset.mode=s.step===1?'compare':editing()?'edit':s.step===2?'waiting':'review';
  if(s.step===1)comparePanel(body,footer);
  else if(editing())editingPanel(body,footer);
  else if(s.step===2)waitingPanel(body,footer,jobNow());
  else reviewPanel(body,footer,jobNow());
  if(inspection){
    const current=inspection.job===latest()&&s.selected===inspection.workspace.selected&&
      ['waiting','review','accepted'].includes(inspection.job.status);
    footer.innerHTML=current?
      primary('resumeJob',inspection.job.status==='waiting'?'继续处理修改单':'回到验收')+btn('leave','返回工作台','tertiary'):
      btn('leave',icon('back')+' 返回工作台','primary');
  }
  body.scrollTop=top;
  control('marker').hidden=!editing();
  control('marker').classList.toggle('active',marking);
  showRun();
}

function history(){
  const drafts=Object.entries(s.drafts).filter(([,d])=>d.mark);
  const views=drafts.map(([id,d])=>`<div class="record">
      <div class="hrow"><h3>${codeOf(id)} · 未提交草稿</h3>${btn('openDraft','回到草稿','text','data-id="'+id+'"')}</div>
      <time>${bindLabel(d.mark)}</time><p>${esc(d.note||'已标记画面')}</p></div>`).join('');
  const jobs=s.jobs.map(job=>{
    const m=job.mark;
    const events=job.events.map((state,i)=>i&&state==='review'?
      (job.events[i-1]==='accepted'?'撤回通过':'载入历史片'):labels[state]);
    if(job.status==='review')events.push(labels.review);
    return `<div class="record">
      <div class="hrow"><h3>修改单 ${num(job.id)} · ${codeOf(job.plan)}${job.candidate?' → '+codeOf(job.candidate):''}</h3>${btn('recall',icon('locate')+'回到原帧','text','data-job="'+job.id+'"')}</div>
      <time>${stamp(m.t)} · ${momentLabel(m)}　${m.range.map(stamp).join(' – ')}</time>
      <p>${esc(job.note)}${job.keep?'\n'+esc(job.keep):''}</p>
      <div class="progressLog">${events.join(' → ')}</div>
    </div>`;
  }).join('');
  const log=s.history.map(item=>`<div class="record"><h3>${esc(item.title)}</h3><time class="small">${stamp(item.position)}</time><p>${esc(item.detail)}</p></div>`).join('');
  openDialog('本轮记录',`<p>${esc(song.name)}　·　${song.demo&&persistent?'本机浏览器保存':'仅本次打开有效'}</p><div class="hair"></div>`+
    (views+jobs+log||'<p>采用方案、标记与修改意见会保存在这里。</p>')+btn('reset','重新体验这一轮','secondary'));
}

// A read-only, storage-isolated fixture used only by compare.html.
function loadScene(scene){
  if(!['edit','review'].includes(scene))return;
  s.step=2;s.selected=s.active='b';s.t=398/30;
  Object.assign(draft(),{note:'让女孩折回来，给掉队的小精灵撑起一片叶子。',keep:'保留林子尽头的暖光。',
    mark:{...pointNow(),x:.012,y:.622,w:.060,h:.136}});
  if(scene==='review'){
    const job=Work.record(s,draft().mark);
    Work.move(s,job,'review');
    s.step=3;s.t=17.5;
  }
}
