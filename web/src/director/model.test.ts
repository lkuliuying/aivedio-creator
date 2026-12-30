import assert from 'node:assert/strict';
import test from 'node:test';
import type { AgentId, Job, Project, Version } from '../../../shared/desktop.ts';
import {
  adopt, balanceTracks, currentShot, exportTransformNotices, linked, lyricsSummary,
  mergeProjects, reconcileProjects, removeProject, sessionFor, versionStatusInfo,
} from './model.ts';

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

test('全量同步按库中 ID 和顺序保留作品，不恢复已移除作品，也不回退较新的本地内容', () => {
  const newer = project('A', 8);
  const previous = [newer, project('B', 3), project('C', 9)];
  const incoming = [project('D'), { ...project('B', 3), external: true }, project('A', 6)];
  assert.deepEqual(reconcileProjects(undefined, incoming), incoming);
  assert.deepEqual(reconcileProjects(previous, incoming), [incoming[0], incoming[1], newer]);
  assert.deepEqual(reconcileProjects(previous, []), []);
  assert.deepEqual(reconcileProjects(previous, [project('A', 10)]), [project('A', 10)]);
});

test('移除只按 ID 过滤，同名作品、原列表和重复移除均安全', () => {
  const previous = [project('A'), project('B')];
  const next = removeProject(previous, 'A');
  assert.deepEqual(next, [previous[1]]);
  assert.deepEqual(removeProject(next, 'A'), next);
  assert.deepEqual(removeProject(undefined, 'A'), []);
  assert.equal(previous.length, 2);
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

test('以片名命名的工作区以实际路径区分副本和原工程，兼容斜杠和大小写', () => {
  const p = { ...project('id'), location: 'C:\\Works\\沿岸的风\\' };
  assert.equal(linked({ ...p, source: 'c:/works/沿岸的风/Source/' }), false);
  assert.equal(linked({ ...p, source: 'D:/其它/id/source' }), true);
  assert.equal(linked({ ...p, source: 'C:\\Works\\沿岸的风\\source2' }), true);
});

test('导出尺寸提示按等比适配口径区分实际放大与补黑边', () => {
  const hd: Version = { id: 'v', label: 'v', path: 'v.mp4', created: 1, width: 1280, height: 720 };
  assert.deepEqual(exportTransformNotices(hd, ''), []);
  assert.deepEqual(exportTransformNotices(hd, '1280x720'), []);

  // 720p -> 4K：等比放大 3 倍，无黑边
  const uhd = exportTransformNotices(hd, '3840x2160');
  assert.equal(uhd.length, 1);
  assert.equal(uhd[0].tone, 'info');
  assert.match(uhd[0].text, /放大转码/);

  // 720p / 1080p 横屏 -> 1080x1920 竖屏：实际是缩小后补黑边，不应误报放大
  for (const src of [hd, { ...hd, width: 1920, height: 1080 }]) {
    const portrait = exportTransformNotices(src, '1080x1920');
    assert.equal(portrait.length, 1);
    assert.equal(portrait[0].tone, 'warn');
    assert.match(portrait[0].text, /补黑边/);
  }

  // 小画幅横屏 640x360 -> 1080x1920 竖屏：既放大（1.6875x）又补黑边
  const smallToPortrait = exportTransformNotices({ ...hd, width: 640, height: 360 }, '1080x1920');
  assert.deepEqual(smallToPortrait.map(n => n.tone), ['info', 'warn']);

  // 轻微比例差异与 FFmpeg 偶数取整临界点严格对齐
  assert.deepEqual(exportTransformNotices({ ...hd, width: 3840, height: 2159 }, '1280x720'), []);
  assert.deepEqual(exportTransformNotices({ ...hd, width: 3840, height: 2158 }, '1280x720'), []);
  assert.deepEqual(exportTransformNotices({ ...hd, width: 3840, height: 2157 }, '1280x720'), []);
  assert.deepEqual(exportTransformNotices({ ...hd, width: 3840, height: 2156 }, '1280x720').map(n => n.tone), ['warn']);
  const slightPad = exportTransformNotices({ ...hd, width: 1920, height: 1080 }, '1920x1120');
  assert.deepEqual(slightPad.map(n => n.tone), ['warn']);
});

test('版本展示状态在顶栏与版本卡间统一解析', () => {
  const v1: Version = { id: 'v1', label: 'v1', path: '1.mp4', created: 10 };
  const v2: Version = { id: 'v2', label: 'v2', path: '2.mp4', jobId: 'j', created: 20, reviewStatus: 'pending' };
  const v3: Version = { id: 'v3', label: 'v3', path: '3.mp4', jobId: 'j2', created: 30, reviewStatus: 'rejected' };
  const v4: Version = { id: 'v4', label: 'v4', path: '4.mp4', jobId: 'j3', created: 40, reviewStatus: 'reviewed' };
  const p = { ...project(), selected: 'v1', stage: 'approved' as const, versions: [v1, v2, v3, v4] };
  assert.deepEqual(versionStatusInfo(p, v1), { kind: 'approved', label: '已定稿', tone: 'master' });
  assert.deepEqual(versionStatusInfo({ ...p, stage: 'film' }, v1), { kind: 'adopted', label: '已采用', tone: 'master' });
  assert.deepEqual(versionStatusInfo(p, v2), { kind: 'pending', label: '待审', tone: 'preview' });
  assert.deepEqual(versionStatusInfo(p, v3), { kind: 'rejected', label: '已退回', tone: 'rejected' });
  assert.deepEqual(versionStatusInfo(p, v4), { kind: 'reviewed', label: '已阅' });
});
