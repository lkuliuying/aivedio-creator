import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { MCP_TOOLS, type McpToolName, type StudioConfig } from '../shared/index.ts';
import { direction, effective, type Focus, type Take, type Trial } from '../shared/rehearsal.ts';
import { callTool } from './mcp-tools.ts';
import { base, project, setup } from './p2-test-utils.ts';
import type { RecordFile } from './rehearsal.ts';
import { digest } from './take.ts';

// 每个用例都有独立的临时项目和服务端。缓存的只是合成媒体字节，不共享创作记录。
const clips = new Map<string, Buffer>();
const endpoint = base + '/rehearsal';
const focus: Focus = { take: 'b', frame: 9, range: [.4, 1.6], region: { kind: 'point', x: .25, y: .6 } };

async function fixture(t: TestContext) {
  const { dir, root, config, origin, post } = await setup(t);
  const incoming = join(dir, 'incoming');
  await mkdir(incoming);
  await mkdir(join(dir, 'media'));
  const record = join(dir, 'studio/rehearsal.json');
  async function clip(name: string, src: string, extra: string[] = []) {
    const file = join(incoming, name + '.mp4');
    if (!clips.has(name)) {
      execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', src, ...extra,
        '-c:v', 'libx264', '-pix_fmt', 'yuv420p', file], { windowsHide: true });
      clips.set(name, await readFile(file));
    } else await writeFile(file, clips.get(name)!);
    return clips.get(name)!;
  }
  const takes: Take[] = [];
  for (const [id, src] of [
    ['a', 'color=blue:s=160x90:r=10:d=2'],
    ['b', "color=black:s=160x90:r=10:d=2,geq=lum='20+10*N':cb=128:cr=128"],
  ]) {
    const bytes = await clip(id, src);
    const path = 'media/' + id + '.mp4';
    await writeFile(join(dir, path), bytes);
    takes.push({ id, path, sha256: digest(bytes), note: '合成画面 ' + id, label: id, poster: '', strip: '' });
  }
  await clip('new', 'color=yellow:s=160x90:r=10:d=2');
  const audio = { path: 'media/track.wav', sha256: '' };
  const sound = join(dir, audio.path);
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=320:duration=2', sound],
    { windowsHide: true });
  audio.sha256 = digest(await readFile(sound));
  const cfg: StudioConfig = {
    schemaVersion: 1, kind: 'mv', title: '测试', duration: 2, fps: 10, frame: { width: 160, height: 90 },
    rehearsal: true, timeline: {}, audio: { path: audio.path },
    previews: takes.map(({ id, path, label }) => ({ id, type: 'video', path, label })),
  };
  const session: RecordFile = {
    rev: 0, takes, history: [], focus,
    brief: {
      work: '测试作品', shot: '第二镜', intent: '看见颜色的变化', constraints: ['保留结尾'], analysis: '合成信号',
      offset: 12.25, source: { ...audio, path: sound }, audio,
      cuts: [{ start: 0, label: '前' }, { start: .5, label: '中' }, { start: 1.5, label: '后' }],
      review: { frame: 9, fact: '亮度增加', interpretation: '试减慢' },
    },
    timeline: {
      fps: 10, duration: 2, audioSpan: { start: 0, end: 2 }, beats: [.25, .75, 1.25, 1.75], warnings: [],
      envelope: { rate: 1, values: [.1, .1] }, sections: [{ id: 's', label: '测试段落', start: 0, end: 2 }],
      cues: [{ id: 'l', kind: 'lyric', text: '测试句', start: .4, end: 1.2 }],
    },
  };
  await writeFile(config, JSON.stringify(cfg));
  await writeFile(record, JSON.stringify(session));
  async function read(id = project) {
    const res = await fetch(origin + '/api/projects/' + id + '/rehearsal');
    assert.equal(res.status, 200);
    return await res.json() as Trial;
  }
  const action = (rev: number, kind: string, extra = {}) => ({
    rev, kind, focus, sha256: takes[1].sha256, ...extra,
  });
  const decide = (rev: number, kind: string, extra = {}) => post(endpoint + '/decide', action(rev, kind, extra));
  const delivery = (request: number, extra = {}) => ({
    request, parent: takes[1].sha256, file: 'new.mp4', label: '第三版', note: '改为黄色', ...extra,
  });
  const deliver = (request: number, extra = {}) => post(endpoint + '/deliver', delivery(request, extra), 'ai:test');
  async function mcp(name: McpToolName, args = {}) {
    const tool = MCP_TOOLS.find(x => x.name === name)!;
    const result = await callTool(tool, { project, ...args }, {
      baseUrl: origin, actor: 'ai:test', fetch, signal: new AbortController().signal,
    });
    const first = result.content[0];
    assert.equal(first.type, 'text');
    assert.ok(!result.isError, first.text);
    return { data: JSON.parse(first.text), picture: result.content[1] };
  }
  return { read, clip, decide, action, deliver, delivery, post, mcp, origin, dir, root, record, takes, sound };
}

async function ok(response: Promise<Response>) {
  const res = await response;
  const body = await res.text();
  assert.equal(res.status, 200, body);
  return JSON.parse(body) as { rev: number; take?: Take };
}

test('试演 · MCP 在用户切回 A 后仍按 B 的标注交接原片、实际帧、原曲时间和相邻镜头', async t => {
  const { decide, post, takes, mcp, sound } = await fixture(t);
  await ok(decide(0, 'mix', { main: 'a', keep: '留住这个动作' }));
  const view = { take: 'a', frame: 19, range: [0, 2] };
  await ok(post(endpoint + '/focus', { rev: 1, focus: view, sha256: takes[0].sha256 }));
  const { data, picture } = await mcp('studio_get_rehearsal');
  assert.equal(data.viewing.take, 'a');
  assert.equal(data.viewing.frame, 19);
  assert.equal(data.target.take, 'b');
  assert.equal(data.related[0].focus.take,'a');
  assert.equal(data.related[0].focus.frame,9);
  assert.equal(data.related[1].focus.frame,19);
  assert.deepEqual(data.target.region, focus.region);
  assert.equal(data.target.localSeconds, .9);
  assert.equal(data.target.songSeconds, 13.15);
  assert.deepEqual(data.target.songRange, [12.65, 13.85]);
  assert.deepEqual([data.target.previous.label, data.target.shot.label, data.target.next.label], ['前', '中', '后']);
  assert.equal(data.active.selected, 'a');
  assert.equal(data.active.request.keep, '留住这个动作');
  assert.equal(data.active.phase, '等待接手');
  assert.equal(data.timeline.cues[0].text, '测试句');
  assert.deepEqual(data.timeline.beats, [.25, .75, 1.25, 1.75]);
  assert.equal(data.parent, takes[1].sha256);
  assert.equal(digest(await readFile(data.motion)), data.parent);
  assert.deepEqual(await readFile(data.audio), await readFile(sound));
  assert.deepEqual(data.frames, [1, 3, 5, 7, 9, 11, 13, 15, 17]);
  assert.equal(picture.type, 'image');
  assert.equal(picture.mimeType, 'image/jpeg');
  // 解码九宫格本身，逐格核对所报的帧号，不只检查返回字段。
  const gray = execFileSync('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-vf', 'scale=3:3',
    '-pix_fmt', 'gray', '-f', 'rawvideo', 'pipe:1'], { windowsHide: true, input: Buffer.from(picture.data, 'base64') });
  assert.equal(gray.length, 9);
  gray.forEach((v, i) => assert.ok(Math.abs(v - (4 + 10 * data.frames[i]) * 255 / 219) < 8, String(gray.toJSON().data)));
});

test('试演 · 交出 B 的标记时正在看 A，保留这两个位置，组合只取局部', async t => {
  const { decide, read } = await fixture(t);
  const viewing = {take:'a',frame:7,range:[.1,.8]};
  await ok(decide(0,'mix',{main:'a',viewing}));
  const trial = await read();
  assert.deepEqual(trial.focus,viewing);
  assert.deepEqual(direction(trial).request?.focus,focus);
  assert.match(trial.references[0].description,/局部/);
  await ok(decide(1,'local',{target:1}));
  assert.deepEqual((await read()).focus,viewing);
  assert.equal((await read()).references[0].localOnly,true);
});

test('试演 · MCP 回交真实候选，不能自动通过，撤回通过后仍能退回同一版', async t => {
  const { decide, action, read, deliver, delivery, post, mcp, dir } = await fixture(t);
  await ok(decide(0, 'change'));
  assert.equal((await post(endpoint + '/deliver', delivery(1))).status, 403);
  assert.equal((await deliver(1, { parent: '错误版本' })).status, 400);
  const { data } = await mcp('studio_deliver_take', delivery(1));
  const candidate: Take = data.take;
  assert.equal(candidate.parent, 'b');
  assert.equal(candidate.sha256, digest(await readFile(join(dir, 'incoming/new.mp4'))));
  assert.equal(digest(await readFile(join(dir, candidate.path))), candidate.sha256);
  for (const file of [candidate.poster, candidate.strip]) {
    assert.equal((await readFile(join(dir, file))).toString('ascii', 8, 12), 'WEBP');
  }
  assert.equal(direction(await read()).phase, '待验收');
  assert.equal((await deliver(1)).status, 400);
  const target = { focus: { ...focus, take: candidate.id }, sha256: candidate.sha256 };
  assert.equal((await post(endpoint + '/decide', action(2, 'accept', target), 'ai:test')).status, 403);
  assert.equal((await decide(2, 'accept')).status, 403);
  await ok(decide(2, 'accept', target));
  assert.equal(direction(await read()).accepted, candidate.id);
  await ok(decide(3, 'undo', { target: 3 }));
  assert.equal(direction(await read()).candidate?.id, candidate.id);
  await ok(decide(4, 'return', { ...target, text: '晚一点' }));
  const active = direction(await read());
  assert.equal(active.phase, '等待接手');
  assert.equal(active.request?.focus.take, candidate.id);
  assert.equal(active.request?.text, '晚一点');
});

test('试演 · 返修通过后空白保留标记仍定位原帧，交接核对拼接版源码且不改变验收状态', async t => {
  const { decide, deliver, record, dir, takes, mcp } = await fixture(t);
  const session:RecordFile = JSON.parse(await readFile(record,'utf8'));
  session.brief.production = { snapshots:'snapshots/{base,a,b}',entry:'scene.js',renderer:'render.mjs' };
  await writeFile(record,JSON.stringify(session));
  await ok(decide(0,'change'));
  const take = (await ok(deliver(1))).take!;
  const target = {focus:{...focus,take:take.id},sha256:take.sha256};
  await ok(decide(2,'accept',target));
  const mark = {take:take.id,frame:6,range:[.4,1.6]};
  await ok(decide(3,'keep',{...target,focus:mark}));

  const folder = join(dir,'snapshots',take.id);
  await mkdir(folder,{recursive:true});
  const code = Buffer.from('draw()');
  const raw = digest(Buffer.from('raw'));
  await writeFile(join(folder,'scene.js'),code);
  await writeFile(join(folder,'capture.json'),JSON.stringify({take:'run',sha256:raw,inputs:{'/scene.js':digest(code)}}));
  const edit = {before:takes[1].sha256,edit:raw,result:take.sha256};
  await writeFile(join(folder,'edit.json'),JSON.stringify(edit));
  const handoff = async () => (await mcp('studio_get_rehearsal')).data;
  const data = await handoff();
  assert.equal(data.active.accepted,take.id);
  assert.equal(data.active.request,undefined);
  assert.deepEqual(data.active.preserve[0].focus,mark);
  assert.equal(data.active.preserve[0].text,'');
  assert.equal(data.target.songSeconds,12.85);
  assert.match(data.handoff,/已通过 r1/);
  assert.equal(data.brief.production.snapshots,'snapshots/{take}');
  assert.deepEqual(data.takes.at(-1).snapshot,{status:'已核对',dir:'snapshots/r1',entry:'snapshots/r1/scene.js',
    renderTake:'run',capture:'snapshots/r1/capture.json',edit:'snapshots/r1/edit.json',inputs:1});
  assert.equal(data.takes[0].snapshot.status,'源码或记录不完整');
  await writeFile(join(folder,'edit.json'),JSON.stringify({...edit,before:takes[0].sha256}));
  assert.deepEqual((await handoff()).takes.at(-1).snapshot,{status:'源码与回片不符'});
  await writeFile(join(folder,'edit.json'),JSON.stringify(edit));
  await writeFile(join(folder,'scene.js'),'different()');
  const changed = await handoff();
  assert.deepEqual(changed.takes.at(-1).snapshot,{status:'源码与回片不符'});
  assert.equal(changed.active.accepted,take.id);
  assert.equal(changed.rev,4);
});

test('试演 · 晚到的旧回片不抢新请求，撤回新请求能找回旧回片，撤回原请求则仅留历史', async t => {
  const { decide, deliver, read } = await fixture(t);
  await ok(decide(0, 'change'));
  await ok(decide(1, 'change', { text: '新想法' }));
  const { take } = await ok(deliver(1));
  assert.ok(take?.archived);
  const current = direction(await read());
  assert.equal(current.request?.id, 2);
  assert.equal(current.candidate, undefined);
  assert.equal((await decide(3, 'accept', { focus: { ...focus, take: take.id }, sha256: take.sha256 })).status, 403);
  await ok(decide(3, 'undo', { target: 2 }));
  assert.equal(direction(await read()).candidate?.id, take.id);
  await ok(decide(4, 'undo', { target: 1 }));
  const trial = await read();
  assert.equal(direction(trial).phase, '试演中');
  assert.ok(trial.takes.some(v => v.id === take.id));
  assert.equal(effective(trial.history).length, 0);
  assert.equal((await decide(5, 'undo', { target: 1 })).status, 400);
});

test('试演 · 两案都退只允许换一次方向，再次落空时停止交片并保留已有要求', async t => {
  const { decide, deliver, read, mcp } = await fixture(t);
  await ok(decide(0, 'keep', { text: '别动末尾' }));
  await ok(decide(1, 'neither'));
  assert.equal((await decide(2, 'neither')).status, 400);
  const candidate = (await ok(deliver(2))).take!;
  await ok(decide(3, 'neither', { focus: { ...focus, take: candidate.id }, sha256: candidate.sha256 }));
  const { data } = await mcp('studio_get_rehearsal');
  assert.equal(data.active.phase, '问清感受');
  assert.deepEqual(data.active.request.rejected, [candidate.id]);
  assert.deepEqual(data.current[1].rejected, ['a','b']);
  assert.match(data.handoff, /停止/);
  assert.equal(data.active.preserve[0].text, '别动末尾');
  assert.equal((await deliver(4, { parent: candidate.sha256 })).status, 403);
  assert.equal((await read()).takes.length, 3);
  await ok(decide(4,'change',{text:'女孩先走回来'}));
  assert.equal(direction(await read()).phase,'等待接手');
  assert.equal((await deliver(4, { parent: candidate.sha256 })).status, 403);
});

test('试演 · 错版、越界、非创作者与并发过期请求不改历史', async t => {
  const { action, post, origin, decide, read } = await fixture(t);
  const target = endpoint + '/decide';
  assert.equal((await fetch(origin + target, { method: 'POST', body: '{}' })).status, 400);
  assert.equal((await post(target, action(0, 'choose'), 'ai:test')).status, 403);
  for (const patch of [
    { frame: -1 }, { frame: 20 }, { frame: 2.1 }, { take: '不存在' }, { range: [0, 3] }, { range: [1, 1] },
    { range: [0] }, { region: { kind: 'box', x: .9, y: .8, w: .2, h: .1 } },
  ]) assert.equal((await decide(0, 'choose', { focus: { ...focus, ...patch } })).status, 400);
  assert.equal((await decide(0, 'mix', { main: 'b' })).status, 400);
  assert.equal((await decide(0, 'intent', { text: ' ' })).status, 400);
  assert.equal((await decide(0, 'like', { scope: 'personal' })).status, 400);
  assert.equal((await decide(0, 'like', { sha256: '另一版' })).status, 400);
  assert.equal((await read()).history.length, 0);
  const pair = await Promise.all([decide(0, 'like'), decide(0, 'choose')]);
  assert.deepEqual(pair.map(r => r.status).sort(), [200, 409]);
  assert.equal((await read()).history.length, 1);
});

test('试演 · 本镜意图、作品和个人范围互不覆盖，跨作品推测可溯源，撤回后失效', async t => {
  const { decide, dir, root, read, takes } = await fixture(t);
  for (const [id, work] of [['same', '测试作品'], ['other', '不同作品']]) {
    const peer = join(root, id);
    await cp(dir, peer, { recursive: true });
    const file = join(peer, 'studio/rehearsal.json');
    const trial: RecordFile = JSON.parse(await readFile(file, 'utf8'));
    trial.brief.work = work;
    trial.brief.shot = '另一镜';
    await writeFile(file, JSON.stringify(trial));
  }
  await ok(decide(0, 'intent', { text: '这镜先留白' }));
  await ok(decide(1, 'intent', { scope: 'work', text: '同一片保持冷色' }));
  await ok(decide(2, 'intent', { scope: 'personal', text: '常用暖色' }));
  await ok(decide(3, 'choose'));
  const active = direction(await read());
  assert.equal(active.intent, '这镜先留白');
  assert.equal(active.workIntent, '同一片保持冷色');
  assert.ok((await read('same')).references.some(r => r.description === '同一片保持冷色'));
  const refs = (await read('other')).references;
  assert.ok(refs.some(r => r.description === '常用暖色'));
  assert.ok(!refs.some(r => r.description === '同一片保持冷色' || r.description === '这镜先留白'));
  const inferred = refs.find(r => r.evidence.id === 4)!;
  assert.match(inferred.description, /推测/);
  assert.equal(inferred.media.sha256, takes[1].sha256);
  assert.equal(inferred.second, 13.15);
  await ok(decide(4,'local',{target:4}));
  assert.equal(direction(await read()).selected,'b');
  assert.equal((await read('other')).references.some(r=>r.evidence.id===4),false);
  assert.equal((await read('same')).references.some(r=>r.evidence.id===4),true);
  await ok(decide(5,'undo',{target:5}));
  assert.equal((await read('other')).references.some(r=>r.evidence.id===4),true);
  await ok(decide(6, 'undo', { target: 4 }));
  await ok(decide(7, 'undo', { target: 3 }));
  assert.deepEqual((await read('other')).references, []);
  assert.equal((await read()).history.length, 8);
});

test('试演 · 路径越界、改名旧片、尺寸错误、非匀速和带音轨的媒体均不入候选', async t => {
  const { clip, decide, deliver, read } = await fixture(t);
  await ok(decide(0, 'change'));
  await clip('size', 'color=red:s=320x180:r=10:d=2');
  await clip('sound', 'color=red:s=160x90:r=10:d=2', ['-f', 'lavfi', '-i', 'anullsrc=d=2', '-c:a', 'aac']);
  await clip('vfr', 'color=red:s=160x90:r=10:d=2', ['-vf', "settb=1/1000,setpts='if(eq(N,5),PTS+40,PTS)'",
    '-enc_time_base', '1:1000', '-fps_mode', 'passthrough', '-bf', '0']);
  for (const file of ['../a.mp4', 'a.mp4', 'size.mp4', 'sound.mp4', 'vfr.mp4']) {
    assert.equal((await deliver(1, { file })).status, 400, file);
  }
  const trial = await read();
  assert.equal(trial.rev, 1);
  assert.equal(trial.takes.length, 2);
});

test('试演 · 局部音轨或已绑定画面在磁盘被覆盖，阻止继续交接与确认', async t => {
  const { origin, decide, deliver, sound, takes, dir } = await fixture(t);
  await ok(decide(0, 'change'));
  for (const path of [sound, join(dir, takes[1].path)]) {
    const bytes = await readFile(path);
    await writeFile(path, '已变更');
    assert.equal((await fetch(origin + endpoint + '/context')).status, 403);
    assert.equal((await deliver(1)).status, 403);
    assert.equal((await decide(1, 'choose')).status, 403);
    await writeFile(path, bytes);
  }
});

test('试演 · 损坏候选返回可纠正的拒绝，不留孤儿媒体，同一张单仍可正常交回', async t => {
  const { dir, decide, deliver, read } = await fixture(t);
  await ok(decide(0, 'change'));
  const before = (await readdir(join(dir, 'media'))).sort();
  await writeFile(join(dir, 'incoming/broken.mp4'), '尚未渲染完成');
  const res = await deliver(1, { file: 'broken.mp4' });
  assert.equal(res.status, 400);
  assert.deepEqual((await readdir(join(dir, 'media'))).sort(), before);
  assert.equal((await read()).rev, 1);
  await ok(deliver(1));
  assert.equal(direction(await read()).phase, '待验收');
});

test('试演 · 跨作品参考的画面被覆盖后，不能再拿它作为原选择的证据', async t => {
  const { dir, root, decide, read, takes } = await fixture(t);
  const peer = join(root, 'peer');
  await cp(dir, peer, { recursive: true });
  const file = join(peer, 'studio/rehearsal.json');
  const trial: RecordFile = JSON.parse(await readFile(file, 'utf8'));
  trial.brief.work = '另一部作品';
  await writeFile(file, JSON.stringify(trial));
  await ok(decide(0, 'like'));
  assert.ok((await read('peer')).references.some(r => r.project === project && r.evidence.id === 1));
  await writeFile(join(dir, takes[1].path), await readFile(join(dir, takes[0].path)));
  assert.ok(!(await read('peer')).references.some(r => r.project === project && r.evidence.id === 1));
});
