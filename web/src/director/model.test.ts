import assert from 'node:assert/strict';
import test from 'node:test';
import type { AgentId, Job, Project, Version } from '../../../shared/desktop.ts';
import { adopt, balanceTracks, currentShot, linked, lyricsSummary, mergeProjects, sessionFor } from './model.ts';

test('歌词摘要在新建预览和工程信息中按句数、时间轴与格式一致显示', () => {
  const file = { name: '片段.lrc', path: 'media/test.lrc', format: 'lrc' as const, timed: true };
  const preview = lyricsSummary({ ...file, lineCount: 1 });
  assert.equal(preview, '1 句 · 带时间轴 · LRC');
  assert.equal(lyricsSummary({ ...file, lines: [{ start: 1, text: '原文', sub: '译文' }] }), preview);
  assert.equal(lyricsSummary({ ...file, timed: false, format: 'txt', lineCount: 2 }), '2 句 · 纯文本 · TXT');
});

test('自动混音突出配音，保留静音、零音量和每条音轨的起点', () => {
  const a = {id:'t',assetId:'a',kind:'voice' as const,start:1.25,gain:.8,muted:false};
  const tracks=balanceTracks([a,{...a,kind:'music'},{...a,kind:'effect',muted:true},{...a,gain:0}]);
  assert.deepEqual(tracks.map(t => t.gain),[1,.22,.8,0]);
  assert.ok(tracks.every(t=>t.start===a.start));
  assert.equal(a.gain,.8);
});

function project(id='A', updated=1):Project {
  return {id, updated, title:'同名作品',kind:'idea',created:0,brief:'',position:0,stage:'idea',autonomy:'key',
    assets:[],marks:[],jobs:[],shots:[],tracks:[],versions:[],team:[],grants:[]};
}

test('旧读取不能撤销本地保存或覆盖后到的回片，同名作品各自独立', () => {
  const a = project('A',2), b = project('B',4);
  assert.deepEqual(mergeProjects([a], [project('A',1),b]),[a,b]);
  const received = project('A',3);
  assert.deepEqual(mergeProjects([a,b],[received]),[received,b]);
});

test('主创的讨论、制作副本、团队里另一位成员的会话各自独立', () => {
  const p = project();
  const job = (agent:AgentId,type:Job['type'],session:string):Job =>
    ({id:session,created:0,agent,type,session,prompt:'修改这一镜',status:'done'});
  p.jobs = [job('codex','chat','first'),job('codex','chat','second'),job('codex','make','producer'),job('agy','chat','other')];
  assert.equal(sessionFor(p,'codex'),'second');
  assert.equal(sessionFor(p,'agy'),'other');
  assert.equal(sessionFor(p,'claude'),undefined);
});

test('采用时同步候选混音和分镜，原有对象不变，导演随后编辑的分镜优先', () => {
  const p = project();
  const v:Version = {
    id:'v2', label:'第二版',path:'video.mp4',created:4,duration:5,
    shots:[{id:'1',title:'雨夜',start:0,end:2.5},{id:'2',title:'过桥',start:2.5,end:5}],
    tracks:[{id:'rain',kind:'ambience',assetId:'rain-audio',gain:.7,start:0,muted:false}],
  };
  assert.equal(currentShot(p,v,2.5).shot.title,'过桥');
  const next = adopt(v,8);
  assert.deepEqual(next, {selected:v.id,position:5,tracks:v.tracks,shots:v.shots});
  assert.equal(p.selected,undefined);
  const edited = {...p,selected:next.selected,shots:[{id:'1',title:'桥上听雨',start:0,end:5}]};
  assert.equal(currentShot(edited,v,2.5).shot.title,'桥上听雨');
});

test('只有外部关联工程提供重新定位与写回入口', () => {
  const p = project('id');
  assert.ok(!linked(p));
  assert.ok(!linked({...p,source:'C:\\works\\id\\source'}));
  assert.ok(linked({...p,source:'F:\\作品\\原稿'}));
});
