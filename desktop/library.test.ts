import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test, type TestContext } from 'node:test';
import { exists } from '../server/storage.ts';
import type { ProjectPatch, Track, VersionReviewStatus } from '../shared/desktop.ts';
import { MAX_LYRICS_BYTES } from '../shared/lyrics.ts';
import { Library, readLyricsFile, sanitizeFolderName } from './library.ts';
import { ffmpeg } from './media.ts';

// 所有写回、撤销与断链验证都只针对测试中创建的临时副本。
async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'videocut-library-'));
  t.after(() => rm(root, {recursive:true, force:true, maxRetries:3}));
  const file = join(root,'假作品 🐇');
  await cp(resolve(import.meta.dirname,'../fixtures/demo-project'),file,{recursive:true});
  const lib = new Library(join(root,'作品库'));
  const link = {title:'小样', kind:'linked' as const, file};
  return {root, file, link, lib};
}

async function exampleVideo(file: string) {
  await ffmpeg(['-f','lavfi','-i','color=c=navy:s=64x48:r=10:d=1','-f','lavfi','-i','anullsrc=d=1',
    '-c:v','libx264','-c:a','aac',file]);
}

async function candidate(lib: Library, id: string, jobId: string) {
  const work = await lib.prepare(id,jobId);
  await writeFile(join(work,'result.mp4'),'test-only');
  await lib.update(id, p => {
    p.versions.push({id:jobId, jobId, created:Date.now(), label:jobId, path:'jobs/' + jobId + '/work/result.mp4'});
  });
  return work;
}

test('草稿、授权和进度按作品持久化；并发保存不会丢失任务，窗口不能替换内部字段', async t => {
  const {lib} = await fixture(t);
  const a = await lib.create({title:'同名',kind:'idea',brief:'暴雨之后'});
  const b = await lib.create({title:'同名',kind:'article',brief:'随笔'});
  assert.notEqual(a.id,b.id);
  await Promise.all([
    lib.patch(a.id,{position:1.5,team:[{agent:'agy',role:'分镜'}],autonomy:'ask'}),
    lib.update(a.id,p => { p.jobs.push({id:'A',type:'chat',prompt:'讨论',status:'done',created:1}); }),
    lib.patch(a.id,{grants:[{service:'图片工具',category:'图片'}],brief:'暴雨中的一朵花',stage:'sample'}),
  ]);
  const restart = new Library(lib.root);
  const [first,second] = await restart.list();
  assert.equal(first.id,a.id);
  assert.equal(first.brief,'暴雨中的一朵花');
  assert.equal(first.autonomy,'ask');
  assert.equal(first.jobs[0].id,'A');
  assert.equal(first.position,1.5);
  assert.equal(first.grants[0].service,'图片工具');
  assert.deepEqual(second.grants,[]);
  for (const field of ['source','location','external','id','jobs','versions','assets','lyrics','live','updated','approvedSnapshot','__proto__']) {
    await assert.rejects(lib.patch(a.id,{[field]:'x'} as ProjectPatch), /保留字段/);
  }
  await assert.rejects(lib.patch(a.id,{selected:'abc'}),/版本/);
  await assert.rejects(lib.patch(a.id,{position:NaN}),/无效/);
  assert.deepEqual(await restart.get(a.id),first);
});

test('置顶与取消置顶只改变排列和磁盘标记，保留最后编辑时间', async t => {
  const { lib } = await fixture(t);
  const a = await lib.create({ kind: 'idea', title: '旧作' });
  const b = await lib.create({ kind: 'idea', title: '新作' });
  await lib.patch(b.id, { brief: '刚刚编辑' });
  const readMeta = async () => JSON.parse(await readFile(join(a.location!, 'project.json'), 'utf8'));
  const ids = async () => (await new Library(lib.root).list()).map(p => p.id);
  assert.deepEqual(await ids(), [b.id, a.id]);

  const pinned = await lib.patch(a.id, { pinned: true });
  for (const saved of [pinned, await readMeta()]) {
    assert.equal(saved.pinned, true);
    assert.equal(saved.updated, a.updated);
  }
  assert.deepEqual(await ids(), [a.id, b.id]);
  await lib.patch(b.id, { pinned: true });
  assert.deepEqual(await ids(), [b.id, a.id]);
  await lib.patch(b.id, { pinned: false });

  const unpinned = await lib.patch(a.id, { pinned: false });
  for (const saved of [unpinned, await readMeta()]) {
    assert.equal('pinned' in saved, false);
    assert.equal(saved.updated, a.updated);
  }
  assert.deepEqual(await ids(), [b.id, a.id]);
});

test('拒绝非布尔置顶值，同时修改标题与置顶时正常记录编辑时间', async t => {
  const { lib } = await fixture(t);
  const p = await lib.create({ kind: 'idea', title: '旧名' });
  const meta = join(p.location!, 'project.json');
  const before = await readFile(meta, 'utf8');
  for (const pinned of ['true', 1, null, undefined]) {
    await assert.rejects(lib.patch(p.id, { pinned } as ProjectPatch), /作品置顶设置无效/);
  }
  assert.equal(await readFile(meta, 'utf8'), before);
  const edited = await lib.patch(p.id, { title: '新名', pinned: true });
  assert.ok(edited.updated > p.updated);
  assert.equal(edited.title, '新名');
  assert.equal(edited.pinned, true);
  assert.deepEqual(await lib.get(p.id), edited);
});

test('置顶与编辑共用作品锁，保留并发保存的内容和时间', async t => {
  const { lib } = await fixture(t);
  const p = await lib.create({ kind: 'idea', title: '夜航' });
  const [edited, pinned] = await Promise.all([
    lib.patch(p.id, { brief: '月下的港口' }),
    lib.patch(p.id, { pinned: true }),
  ]);
  assert.deepEqual(pinned, { ...edited, pinned: true });
  assert.deepEqual(await lib.get(p.id), pinned);
});

test('创建与编辑作品时规范化分类，空值清除分类，非法输入不落盘', async t => {
  const { lib } = await fixture(t);
  const input = { kind: 'idea' as const, title: '旅行' };
  const p = await lib.create({ ...input, category: '  城市   随拍  ' });
  assert.equal(p.category, '城市 随拍');
  assert.equal((await new Library(lib.root).get(p.id)).category, '城市 随拍');
  for (const category of ['全部', '未分类', 'aLL', 'a\nb', 'x'.repeat(33), 42 as unknown as string]) {
    await assert.rejects(lib.create({ ...input, category }), /分类/);
    await assert.rejects(lib.patch(p.id, { category }), /分类/);
  }
  assert.deepEqual(await readdir(lib.root), [input.title]);
  assert.equal((await lib.get(p.id)).category, p.category);
  for (const category of ['', ' 　', undefined]) {
    const edited = await lib.patch(p.id, { category: '  夜景   MV ' });
    assert.equal(edited.category, '夜景 MV');
    assert.equal('category' in await lib.patch(p.id, { category }), false);
    assert.equal('category' in await lib.get(p.id), false);
  }
  assert.equal('category' in await lib.create({ ...input, category: '  ' }), false);
});

test('批量改名和清除分类覆盖历史库与外部作品，保留每个作品原有的更新时间', async t => {
  const { lib, root } = await fixture(t);
  const legacy = join(root, '旧库');
  const a = await lib.create({ kind: 'idea', title: '甲', category: 'MV' });
  const b = await lib.create({ kind: 'idea', title: '乙', category: 'mv', saveDir: legacy });
  const c = await lib.create({ kind: 'idea', title: '丙', category: 'Mv', saveDir: join(root, '另存') });
  const other = await lib.create({ kind: 'idea', title: '丁', category: '短片' });
  const library = new Library(lib.root, { legacyRoots: [legacy], externalWorks: [c.location!] });
  await assert.rejects(library.renameCategory('MV', '未分类'), /分类/);
  assert.equal(await library.renameCategory('mV', '  音乐   Video '), 3);
  for (const p of [a, b, c]) {
    const renamed = await library.get(p.id);
    assert.equal(renamed.category, '音乐 Video');
    assert.equal(renamed.updated, p.updated);
  }
  assert.equal(await library.clearCategory('音乐 video'), 3);
  assert.equal(await library.clearCategory('音乐 Video'), 0);
  for (const p of [a, b, c]) {
    const cleared = await library.get(p.id);
    assert.equal('category' in cleared, false);
    assert.equal(cleared.updated, p.updated);
  }
  assert.equal((await library.get(other.id)).category, other.category);
  assert.equal((await library.get(other.id)).updated, other.updated);
});

test('只有已登记且位于扫描根之外的作品可以仅取消登记，外部标志不写入草稿', async t => {
  const { lib, root } = await fixture(t);
  const legacy = join(root, '旧库');
  const local = await lib.create({ kind: 'idea', title: '默认' });
  const old = await lib.create({ kind: 'idea', title: '旧作', saveDir: legacy });
  const custom = await lib.create({ kind: 'idea', title: '外部', saveDir: join(root, '作品库备份') });
  assert.equal(custom.external, undefined);
  await assert.rejects(lib.remove(custom.id, 'unlink'), /无法仅取消登记/);
  lib.setLegacyRoots([legacy]);
  lib.setExternalWorks([local.location!, old.location!, custom.location!]);
  for (const p of [local, old]) {
    assert.equal((await lib.get(p.id)).external, undefined);
    await assert.rejects(lib.remove(p.id, 'unlink'), /无法仅取消登记/);
  }
  assert.equal((await lib.list()).find(p => p.id === custom.id)?.external, true);
  const saved = await lib.update(custom.id, p => { p.external = true; });
  assert.equal(saved.external, true);
  const meta = join(custom.location!, 'project.json');
  const before = await readFile(meta, 'utf8');
  assert.equal('external' in JSON.parse(before), false);
  const result = await lib.remove(custom.id, 'unlink', async () => assert.fail('取消登记不能调用回收站'));
  assert.deepEqual(result, { dir: custom.location, wasExternal: true });
  lib.setExternalWorks([]);
  assert.deepEqual(await readFile(meta, 'utf8'), before);
  await assert.rejects(lib.get(custom.id));
  assert.deepEqual(new Set((await lib.list()).map(p => p.id)), new Set([local.id, old.id]));
});

test('关联和复制的作品只回收各自工作区，原工程目录与全部文件逐字节不变', async t => {
  const { lib, root, file, link } = await fixture(t);
  async function snapshot() {
    const entries = await readdir(file, { recursive: true, withFileTypes: true });
    const tree = new Map<string, Buffer | null>();
    for (const entry of entries) {
      const path = join(entry.parentPath, entry.name);
      tree.set(path, entry.isDirectory() ? null : await readFile(path));
    }
    return tree;
  }
  const original = await snapshot();
  for (const copy of [false, true]) {
    const p = await lib.create({ ...link, copy });
    const workspace = await lib.get(p.id);
    const trash = join(root, '回收站-' + p.id);
    const result = await lib.remove(p.id, 'trash', async dir => {
      assert.equal(dir, workspace.location);
      assert.notEqual(await realpath(dir), await realpath(file));
      await rename(dir, trash);
    });
    assert.deepEqual(result, { dir: workspace.location, wasExternal: false });
    assert.equal(await exists(p.location!), false);
    assert.ok(await exists(join(trash, 'project.json')));
    assert.equal(await exists(join(trash, 'source')), copy);
    assert.deepEqual(await snapshot(), original);
    await assert.rejects(lib.get(p.id));
  }
});

test('回收外部工作区遇到临时文件锁时重试同一个目录', async t => {
  const { lib, root } = await fixture(t);
  const p = await lib.create({ kind: 'idea', title: '拍摄', saveDir: join(root, '另存') });
  lib.setExternalWorks([p.location!]);
  let attempts = 0;
  const result = await lib.remove(p.id, 'trash', async dir => {
    assert.equal(dir, p.location);
    if (++attempts === 1) throw Object.assign(Error('busy'), { code: 'EBUSY' });
    await rename(dir, join(root, '回收站'));
  });
  assert.equal(attempts, 2);
  assert.equal(await exists(p.location!), false);
  assert.deepEqual(result, { dir: p.location, wasExternal: true });
});

test('回收重试不触碰同名替换目录，持续占用时保留作品并提示关闭窗口', async t => {
  const { lib, root } = await fixture(t);
  const p = await lib.create({ kind: 'idea', title: '保留' });
  let calls = 0;
  await assert.rejects(lib.remove(p.id, 'trash', async () => {
    calls++;
    throw Object.assign(Error('locked'), { code: calls % 2 ? 'EPERM' : 'EACCES' });
  }), /占用.*重试/);
  assert.equal(calls, 4);
  assert.equal((await lib.get(p.id)).title, p.title);
  await assert.rejects(lib.remove(p.id, 'trash', async dir => {
    assert.equal(++calls, 5);
    await rename(dir, join(root, '原工作区'));
    await mkdir(dir);
    throw Object.assign(Error('busy'), { code: 'EBUSY' });
  }), /目录已更改/);
  assert.equal(calls, 5);
  assert.ok(await exists(join(root, '原工作区', 'project.json')));
});

test('回收前拒绝非法参数、扫描根、目录联接和与原工程重合的工作区', async t => {
  const { lib, root } = await fixture(t);
  const p = await lib.create({ kind: 'idea', title: '保留' });
  const dir = p.location!;
  const targets: string[] = [];
  const trash = async (target: string) => { targets.push(target); };
  await assert.rejects(lib.remove('../bad', 'trash', trash));
  await assert.rejects(lib.remove(p.id, 'invalid' as 'trash', trash));
  await assert.rejects(lib.remove(p.id));
  const asRoot = new Library(dir, { externalWorks: [dir] });
  const asLegacy = new Library(join(root, '新库'), { legacyRoots: [dir], externalWorks: [dir] });
  await assert.rejects(asRoot.remove(p.id, 'trash', trash));
  await assert.rejects(asLegacy.remove(p.id, 'trash', trash));
  await lib.update(p.id, project => { project.source = dir; });
  await assert.rejects(lib.remove(p.id, 'trash', trash));
  await lib.update(p.id, project => { delete project.source; });
  const moved = join(root, '已移动');
  await rename(dir, moved);
  await symlink(moved, dir, 'junction');
  await assert.rejects(lib.remove(p.id, 'trash', trash));
  assert.deepEqual(targets, []);
  assert.ok(await exists(join(moved, 'project.json')));
});

test('关联与复制彼此独立，导入旧作时间轴；隔离审片不改原作，重定位后保留草稿', async t => {
  const {root, file, link, lib} = await fixture(t);
  const p = await lib.create(link);
  assert.equal(p.source,await realpath(file));
  assert.equal(p.legacy,true);
  assert.equal(p.live,'src/index.html');
  assert.ok(p.shots.length);
  assert.equal(p.tracks[0].kind,'original');
  assert.equal(p.assets[0].path,'source/song.mp3');
  await lib.patch(p.id,{brief:'保留这版',grants:[{service:'工具甲',category:'语音'}]});
  const copy = await lib.create({...link,copy:true});
  assert.notEqual(copy.source,p.source);
  assert.deepEqual(copy.grants,[]);
  const legacy = await lib.legacyDir(p.id);
  await writeFile(join(legacy,'studio','my-note.txt'),'审片记录');
  assert.equal(await lib.legacyDir(p.id),legacy);
  assert.equal(await exists(join(file,'studio','my-note.txt')),false);
  const moved = join(root,'移动后');
  await rename(file,moved);
  assert.deepEqual((await lib.get(p.id)).missing,[p.source]);
  assert.equal((await lib.get(copy.id)).missing,undefined);
  assert.equal(await exists(await lib.resolve(copy.id,copy.assets[0].path)),true);
  const relinked = await lib.relink(p.id,moved);
  assert.equal(relinked.missing,undefined);
  assert.equal(relinked.brief,'保留这版');
  assert.equal(relinked.grants[0].service,'工具甲');
  assert.equal(await lib.resolve(p.id,p.assets[0].path),join(await realpath(moved),'song.mp3'));
  await assert.rejects(lib.relink(copy.id,moved),/关联/);
});

test('音频与视频导入独立副本；保留内置声音，新增音轨可调整增益与起点', async t => {
  const {file, root, lib} = await fixture(t);
  const mp4 = join(root,'全片.mp4');
  await exampleVideo(mp4);
  const p = await lib.create({kind:'video',title:'短片',file:mp4});
  await rm(mp4);
  assert.equal(p.selected,p.versions[0].id);
  assert.equal(p.versions[0].width,64);
  assert.equal(p.versions[0].path,p.assets[0].path);
  assert.equal(p.assets[0].hasAudio,true);
  assert.equal(p.tracks.length,0);
  assert.ok(await exists(await lib.resolve(p.id,p.versions[0].path)));
  for (const kind of ['music','narration'] as const) {
    const input = await lib.create({kind,title:'原声',file:join(file,'song.mp3')});
    const a = input.assets[0];
    assert.equal(input.tracks[0].assetId,a.id);
    assert.ok(a.duration! > 0);
    const work = await lib.prepare(input.id,'first');
    assert.deepEqual(await readFile(join(work,a.path)),await readFile(join(file,'song.mp3')));
  }
  const extra = await lib.addAsset(p.id,join(file,'song.mp3'));
  const [original,track] = (await lib.get(p.id)).tracks;
  assert.equal(original.assetId,p.assets[0].id);
  assert.equal(original.kind,'original');
  assert.equal(track.assetId,extra.id);
  await lib.patch(p.id,{tracks:[{...track,gain:.5,start:.45}]});
  await lib.update(p.id, state => {
    state.versions.push({...state.versions[0], id:'alternative', label:'原始声音', tracks:[]});
  });
  const alternative = await lib.patch(p.id,{selected:'alternative'});
  assert.deepEqual(alternative.tracks,[]);
  const previous = await lib.patch(p.id,{selected:p.selected});
  assert.equal(previous.tracks[0].gain,.5);
  assert.equal(previous.tracks[0].start,.45);
  await lib.patch(p.id,{tracks:[{...track,gain:2}]});
  await assert.rejects(lib.patch(p.id,{tracks:[{...track,gain:2.1}]}),/音轨/);
  await assert.rejects(lib.patch(p.id,{tracks:[{...track,start:-1}]}),/音轨/);
});

test('歌曲 MV 保留歌词原件和时间轴，更换或移除后已交办任务仍使用交办时的副本', async t => {
  const { root, file, lib } = await fixture(t);
  const lyricsFile = join(root, '双语.LRC');
  const original = Buffer.from('\uFEFF[ti:片头]\n[00:02.50]Morning\n[00:02.50]清晨', 'utf16le');
  await writeFile(lyricsFile, original);
  const p = await lib.create({ kind: 'music', title: '', file: join(file, 'song.mp3'), lyricsFile });
  assert.equal(p.assets.length, 1);
  assert.equal(p.lyrics?.name, '双语.LRC');
  assert.equal(p.lyrics.format, 'lrc');
  assert.equal(p.lyrics.meta?.title, '片头');
  assert.equal(p.lyrics.timed, true);
  assert.deepEqual(p.lyrics.lines, [{ start: 2.5, text: 'Morning', sub: '清晨' }]);
  const ref = p.lyrics.path;
  assert.match(ref, /^media\/[0-9a-f-]{36}\.lrc$/);
  await rm(lyricsFile);
  assert.deepEqual(await readFile(join(p.location!, ref)), original);
  const restart = new Library(lib.root);
  assert.deepEqual((await restart.get(p.id)).lyrics, p.lyrics);
  const work = await restart.prepare(p.id, 'first');
  assert.deepEqual(await readFile(join(work, ref)), original);
  await writeFile(join(work, ref), '任务内的改动');

  const plain = join(root, '新版.txt');
  await writeFile(plain, '新版\n第二句');
  const next = await restart.setLyrics(p.id, plain);
  assert.equal(next.lyrics?.timed, false);
  assert.equal(next.lyrics.lines.length, 2);
  assert.notEqual(next.lyrics.path, ref);
  const queued = await restart.prepare(p.id, 'queued', { jobId: 'first' }, p);
  assert.deepEqual(await readFile(join(queued, ref)), original);
  assert.equal(await exists(join(queued, next.lyrics.path)), false);
  const current = await restart.prepare(p.id, 'current');
  assert.equal(await readFile(join(current, next.lyrics.path), 'utf8'), '新版\n第二句');

  await rm(join(p.location!, next.lyrics.path));
  assert.deepEqual((await lib.get(p.id)).missing, [next.lyrics.path]);
  const cleared = await lib.clearLyrics(p.id);
  assert.equal(cleared.missing, undefined);
  assert.equal('lyrics' in await restart.get(p.id), false);
  assert.equal(await readFile(plain, 'utf8'), '新版\n第二句');
  await lib.setLyrics(p.id, plain);
  const without = await lib.prepare(p.id, 'before-import', undefined, cleared);
  assert.equal((await readdir(join(without, 'media'))).length, 1);
});

test('歌词选择与落盘都校验路径、格式、大小和内容，导入失败不污染工程', async t => {
  const { root, file, lib } = await fixture(t);
  const lyricsFile = join(root, '歌词.txt');
  const input = { kind: 'music' as const, title: '歌曲', file: join(file, 'song.mp3'), lyricsFile };
  await writeFile(lyricsFile, '词');
  await assert.rejects(lib.create({ ...input, kind: 'narration' }), /仅歌曲 MV/);
  assert.equal((await readLyricsFile(lyricsFile)).parsed.lines[0].text, '词');
  await writeFile(lyricsFile, ' \n ');
  await assert.rejects(lib.create(input), /没有可识别/);
  assert.deepEqual(await readdir(lib.root), []);

  await writeFile(lyricsFile, '第一版');
  const p = await lib.create(input);
  const media = join(p.location!, 'media');
  const before = await readdir(media);
  const project = join(p.location!, 'project.json');
  const saved = await readFile(project);
  const junction = join(root, '联接.lrc');
  await symlink(file, junction, 'junction');
  await assert.rejects(lib.setLyrics(p.id, 'relative.lrc'), /本机歌词文件/);
  await assert.rejects(lib.setLyrics(p.id, junction), /符号链接/);
  await assert.rejects(lib.setLyrics(p.id, file), /普通文件/);
  await assert.rejects(lib.setLyrics(p.id, input.file), /不支持的歌词格式/);
  await writeFile(lyricsFile, '');
  await assert.rejects(lib.setLyrics(p.id, lyricsFile), /没有可识别/);
  await writeFile(lyricsFile, Buffer.alloc(MAX_LYRICS_BYTES + 1, 'a'));
  await assert.rejects(lib.setLyrics(p.id, lyricsFile), /2 MB/);
  assert.deepEqual(await readFile(project), saved);
  assert.deepEqual(await readdir(media), before);

  await writeFile(lyricsFile, Buffer.alloc(MAX_LYRICS_BYTES, 'a'));
  assert.equal((await readLyricsFile(lyricsFile)).bytes.length, MAX_LYRICS_BYTES);
  const outside = join(root, '工作区之外');
  await mkdir(outside);
  await rename(media, join(p.location!, '原媒体'));
  await symlink(outside, media, 'junction');
  await assert.rejects(lib.setLyrics(p.id, lyricsFile), /联接/);
  assert.deepEqual(await readdir(outside), []);
});

async function reviewFixture(t: TestContext) {
  const {lib,link} = await fixture(t);
  const {id,tracks} = await lib.create(link);
  await candidate(lib,id,'A');
  await candidate(lib,id,'B');
  const shots = [{id:'1',title:'雨前',start:0,end:3}];
  return {lib,id,tracks,shots};
}

test('批量审阅去重并原子落盘，采用只更新目标版本，不能退回主版', async t => {
  const {lib,id} = await reviewFixture(t);
  const rejected = await lib.reviewVersions(id,['A','B','A'],'rejected');
  assert.deepEqual(rejected.versions.map(v => v.reviewStatus), ['rejected','rejected']);
  const at = rejected.versions[0].reviewedAt;
  assert.ok(at && at === rejected.versions[1].reviewedAt);
  const adopted = await lib.patch(id,{selected:'A'});
  assert.equal(adopted.versions[0].reviewStatus,'reviewed');
  assert.ok(adopted.versions[0].reviewedAt! >= at);
  assert.deepEqual(adopted.versions[1], rejected.versions[1]);
  for (const status of ['reviewed','pending'] as const) {
    const result = await lib.reviewVersions(id,['B'],status);
    assert.equal(result.versions[1].reviewStatus,status);
    assert.ok(result.versions[1].reviewedAt);
  }
  const before = await lib.get(id);
  await assert.rejects(lib.reviewVersions(id,['B','A'],'rejected'), /不能直接退回当前已采用的主版，请先采用其他版本/);
  await assert.rejects(lib.reviewVersions(id,['B'],'other' as VersionReviewStatus), /状态/);
  for (const ids of [null, 'A', [], [''], [' '], ['B',1], ['B','missing']]) {
    await assert.rejects(lib.reviewVersions(id,ids as string[],'reviewed'), /版本/);
  }
  assert.deepEqual(await new Library(lib.root).get(id),before);
});

test('定稿冻结最终采用内容，自动保存不降级，变更主版、混音或分镜后可跨重启恢复', async t => {
  const {lib,id,tracks,shots} = await reviewFixture(t);
  await assert.rejects(lib.patch(id,{stage:'approved'}), /请先采用一个版本再定稿/);
  await assert.rejects(lib.patch(id,{selected:'missing',stage:'approved'}), /请先采用一个版本再定稿/);
  const approved = await lib.patch(id,{selected:'A',tracks,shots,stage:'approved'});
  const snap = approved.approvedSnapshot!;
  assert.ok(snap.approvedAt > 0);
  assert.deepEqual(snap,{versionId:'A',versionLabel:'A',tracks,shots,approvedAt:snap.approvedAt});
  assert.notEqual(snap.tracks[0],approved.tracks[0]);
  assert.notEqual(snap.shots[0],approved.shots[0]);
  const same = await lib.patch(id,{position:1,selected:'A',tracks:structuredClone(tracks),
    shots:[{end:3,start:0,title:'雨前',id:'1'}]});
  assert.equal(same.stage,'approved');
  assert.deepEqual(same.approvedSnapshot,snap);
  for (const patch of [{tracks:[]}, {shots:[]}, {selected:'B'}]) {
    const changed = await lib.patch(id,patch);
    assert.equal(changed.stage,'film');
    assert.deepEqual(changed.approvedSnapshot,snap);
    if (changed.selected === 'B') {
      await lib.reviewVersions(id,['A'],'rejected');
      await lib.updateVersionTracks(id,'A',[]);
    }
    const restored = await new Library(lib.root).restoreApproved(id);
    assert.equal(restored.selected,'A');
    assert.equal(restored.stage,'approved');
    assert.deepEqual(restored.approvedSnapshot,snap);
    assert.deepEqual(restored.tracks,tracks);
    assert.deepEqual(restored.shots,shots);
    assert.deepEqual(restored.versions[0].tracks,tracks);
    assert.deepEqual(restored.versions[0].shots,shots);
    assert.equal(restored.versions[0].reviewStatus,'reviewed');
    assert.notEqual(restored.tracks[0],restored.approvedSnapshot!.tracks[0]);
    assert.notEqual(restored.shots[0],restored.approvedSnapshot!.shots[0]);
  }
  const replaced = await lib.patch(id,{selected:'B',stage:'approved',shots:[],tracks:[]});
  assert.equal(replaced.approvedSnapshot?.versionId,'B');
  assert.deepEqual(replaced.approvedSnapshot?.shots,[]);
  assert.deepEqual(replaced.approvedSnapshot?.tracks,[]);
});

test('没有快照的旧定稿仍可读取，快照缺少版本或素材时恢复失败且不写盘', async t => {
  const {lib,id,tracks} = await reviewFixture(t);
  await lib.update(id,p => { p.selected='A'; p.stage='approved'; });
  assert.equal((await lib.get(id)).stage,'approved');
  await assert.rejects(lib.restoreApproved(id), /当前作品尚未保存定稿快照/);
  await lib.patch(id,{stage:'approved',tracks});
  await lib.patch(id,{selected:'B',tracks:[]});
  const {assets} = await lib.get(id);
  for (const missing of ['asset','version']) {
    const before = await lib.update(id,p => {
      if (missing === 'asset') p.assets = [];
      else { p.assets=assets; p.versions=p.versions.filter(v => v.id !== 'A'); }
    });
    await assert.rejects(lib.restoreApproved(id), /定稿快照对应的版本或音频素材已不存在，无法恢复/);
    assert.deepEqual(await lib.get(id),before);
  }
  // 恢复完整元数据后，删除物理音频文件同样必须阻止定稿恢复且不改变当前状态
  await lib.update(id, p => { p.assets = assets; p.versions.unshift({ id: 'A', label: 'A', path: 'media/a.mp4', created: 1 }); });
  const beforeMissingFile = await lib.get(id);
  await assert.rejects(lib.restoreApproved(id), /定稿快照对应的视频或音频文件已缺失，无法恢复/);
  assert.deepEqual(await lib.get(id), beforeMissingFile);
});

test('候选混音隔离，主版混音仅实质变动时回退，两个入口使用相同音轨校验', async t => {
  const {lib,id,tracks} = await reviewFixture(t);
  const {approvedSnapshot} = await lib.patch(id,{selected:'A',stage:'approved'});
  const mix = [{...tracks[0], gain:2, start:.5}];
  const candidateMix = await lib.updateVersionTracks(id,'B',mix);
  assert.deepEqual(candidateMix.versions[1].tracks,mix);
  assert.notEqual(candidateMix.versions[1].tracks![0],mix[0]);
  assert.deepEqual(candidateMix.tracks,tracks);
  assert.equal(candidateMix.stage,'approved');
  assert.equal((await lib.updateVersionTracks(id,'A',tracks)).stage,'approved');
  const main = await lib.updateVersionTracks(id,'A',[]);
  assert.equal(main.stage,'film');
  assert.deepEqual(main.tracks,[]);
  assert.deepEqual(main.versions[0].tracks,[]);
  assert.deepEqual(main.approvedSnapshot,approvedSnapshot);
  await assert.rejects(lib.updateVersionTracks(id,'missing',[]),/版本/);
  const invalid = [{id:''},{id:'   '},{gain:-.1},{gain:2.1},{gain:NaN},{start:-1},{start:Infinity},{kind:'unknown'},{muted:0},{assetId:'missing'}];
  for (const bad of [null, [null], [tracks[0], { ...tracks[0] }], ...invalid.map(change => [{...tracks[0],...change}])]) {
    await assert.rejects(lib.updateVersionTracks(id,'B',bad as Track[]), /音轨设置无效/);
    await assert.rejects(lib.patch(id,{tracks:bad as Track[]}), /音轨设置无效/);
  }
  assert.deepEqual(await lib.get(id),main);
  assert.deepEqual((await lib.patch(id,{selected:'B'})).tracks,mix);
  await lib.restoreApproved(id);
  const candidateImport = await lib.addAsset(id, join(import.meta.dirname, 'demo/wind.wav'), 'B');
  const afterCandidateImport = await lib.get(id);
  assert.equal(afterCandidateImport.stage, 'approved');
  assert.deepEqual(afterCandidateImport.tracks, tracks);
  assert.equal(afterCandidateImport.versions[1].tracks?.some(t => t.assetId === candidateImport.id), true);
  assert.deepEqual(afterCandidateImport.approvedSnapshot, approvedSnapshot);
  await assert.rejects(lib.addAsset(id, join(import.meta.dirname, 'demo/wind.wav'), 'missing'), /找不到所选版本/);

  // 模拟候选导入期间候选已被采纳为已定稿主版，锁内复核应拒绝过期候选导入而非静默改主版
  const racedImport = lib.addAsset(id, join(import.meta.dirname, 'demo/wind.wav'), 'B', 'candidate');
  await lib.patch(id, { selected: 'B', stage: 'approved' });
  await assert.rejects(racedImport, /已切换为当前主版/);
  // 模拟文件选择返回前 B 已成为已定稿主版，携带点击时捕获的 candidate 角色同样应拒绝
  await assert.rejects(lib.addAsset(id, join(import.meta.dirname, 'demo/wind.wav'), 'B', 'candidate'), /已切换为当前主版/);
  await assert.rejects(lib.addAsset(id, join(import.meta.dirname, 'demo/wind.wav'), 'A', 'master'), /主版已切换/);
  const afterRace = await lib.get(id);
  assert.equal(afterRace.stage, 'approved');
  assert.equal(afterRace.selected, 'B');

  await lib.addAsset(id,join(import.meta.dirname,'demo/wind.wav'));
  const appended = await lib.get(id);
  assert.equal(appended.stage,'film');
  assert.deepEqual(appended.approvedSnapshot,afterRace.approvedSnapshot);
});

test('各版分镜单独保存，切换时尊重显式提交的分镜和混音，包括空数组', async t => {
  const {lib, link} = await fixture(t);
  const p = await lib.create(link);
  const shotA = {id:'1',title:'雨前',start:0,end:3};
  const shotB = {...shotA,title:'雨后'};
  const edit = {...shotA,title:'修改后的雨前'};
  await candidate(lib,p.id,'A');
  await candidate(lib,p.id,'B');
  await lib.update(p.id, state => {
    for (const version of state.versions) {
      version.shots = [version.id === 'A' ? shotA : shotB];
      version.tracks = p.tracks;
    }
  });
  await lib.patch(p.id,{selected:'A'});
  await lib.patch(p.id,{shots:[edit]});
  const restart = new Library(lib.root);
  const b = await restart.patch(p.id,{selected:'B'});
  assert.deepEqual(b.shots,[shotB]);
  assert.deepEqual(b.versions[0].shots,[edit]);
  assert.deepEqual((await restart.patch(p.id,{selected:'A'})).shots,[edit]);
  const cleared = await restart.patch(p.id,{selected:'B',shots:[],tracks:[]});
  assert.deepEqual(cleared.shots,[]);
  assert.deepEqual(cleared.tracks,[]);
  const a = await restart.patch(p.id,{selected:'A',shots:[shotA]});
  assert.deepEqual(a.shots,[shotA]);
  assert.deepEqual(a.tracks,p.tracks);
  assert.deepEqual((await restart.patch(p.id,{selected:'B'})).shots,[]);
});

test('旧作视频含原声时不叠加独立音源；缺少某份预览仍可播放其余预览', async t => {
  const {file, link, lib} = await fixture(t);
  const config = join(file,'studio','studio.json');
  const json = JSON.parse(await readFile(config,'utf8'));
  json.previews.push(
    {type:'video',id:'missing',label:'丢失',path:'missing.mp4'},
    {type:'video',id:'available',label:'可用',path:'sample.mp4'});
  await writeFile(config,JSON.stringify(json));
  await exampleVideo(join(file,'sample.mp4'));
  const p = await lib.create(link);
  assert.equal(p.versions.find(v => v.id === p.selected)?.label,'可用');
  assert.equal(p.tracks.length,0);
  assert.ok(p.assets.some(a => a.type === 'audio'));
  assert.deepEqual(p.missing,['source/missing.mp4']);
});

test('制作目录隔离；只允许写回采用版，发生冲突时整批不变，备份可跨重启撤销', async t => {
  const {file, link, lib} = await fixture(t);
  const {id} = await lib.create(link);
  const original = join(file,'src/index.html');
  const before = await readFile(original,'utf8');
  const a = await candidate(lib,id,'A');
  const b = await candidate(lib,id,'B');
  await writeFile(join(a,'src/index.html'),'方案甲');
  await writeFile(join(a,'src/scene.js'),'新镜头');
  await writeFile(join(a,'storyboard.json'),'{}');
  await writeFile(join(a,'director-scene.html'),'候选版内部使用的绘制入口');
  await writeFile(join(a,'studio/studio.json'),'覆盖测试');
  assert.equal(await readFile(join(b,'src/index.html'),'utf8'),before);
  await assert.rejects(lib.sync(id,'A',true),/已采用/);
  await lib.patch(id,{selected:'A'});
  const plan = await lib.sync(id,'A',false);
  assert.deepEqual(plan.files.sort(),['src/index.html','src/scene.js']);
  assert.equal(await readFile(original,'utf8'),before);
  await writeFile(original,'另一个编辑器修改');
  const conflict = await lib.sync(id,'A',true);
  assert.deepEqual(conflict.conflicts,['src/index.html']);
  assert.equal(await exists(join(file,'src/scene.js')),false);
  await writeFile(original,before);
  const applied = await lib.sync(id,'A',true);
  assert.equal(await readFile(join(applied.backup!,'src/index.html'),'utf8'),before);
  assert.equal(await readFile(original,'utf8'),'方案甲');
  assert.equal(await exists(join(file,'result.mp4')),false);
  assert.equal(await exists(join(file,'storyboard.json')),false);
  assert.equal((await lib.sync(id,'A',true)).files.length,0);
  const restart = new Library(lib.root);
  await writeFile(original,'手动编辑');
  await assert.rejects(restart.restore(id),/又有修改/);
  assert.equal(await readFile(original,'utf8'),'手动编辑');
  await writeFile(original,'方案甲');
  await restart.restore(id);
  assert.equal(await readFile(original,'utf8'),before);
  assert.equal(await exists(join(file,'src/scene.js')),false);
  await assert.rejects(restart.restore(id),/没有/);
});

test('下一版继承采用版源码，未同步修改不会丢失，连续写回以上次成功写入为基准', async t => {
  const {file, link, lib} = await fixture(t);
  const {id} = await lib.create(link);
  const src = 'src/index.html';
  const a = await candidate(lib,id,'A');
  await writeFile(join(a,src),'甲');
  await lib.update(id, p => {
    p.jobs.push({id:'未选版时交办',type:'make',prompt:'原作修改',status:'queued',created:1});
  });
  await lib.patch(id,{selected:'A'});
  const queued = await lib.prepare(id,'未选版时交办');
  assert.equal(await readFile(join(queued,src),'utf8'),await readFile(join(file,src),'utf8'));
  const b = await candidate(lib,id,'B');
  assert.equal(await readFile(join(b,src),'utf8'),'甲');
  await lib.patch(id,{selected:'B'});
  assert.deepEqual((await lib.sync(id,'B',true)).files,[src]);
  assert.equal(await readFile(join(file,src),'utf8'),'甲');
  const c = await candidate(lib,id,'C');
  await writeFile(join(c,src),'乙');
  await lib.patch(id,{selected:'C'});
  assert.deepEqual((await lib.sync(id,'C',true)).conflicts,[]);
  assert.equal(await readFile(join(file,src),'utf8'),'乙');
  await lib.restore(id);
  assert.equal(await readFile(join(file,src),'utf8'),'甲');
});

test('拒绝越界路径和 Windows 目录联接；工作副本排除凭据、依赖和审片私有数据', async t => {
  const {root, file, link, lib} = await fixture(t);
  const {id} = await lib.create(link);
  const privateFiles = ['.env','.mcp.json','.npmrc','AGENTS.md','src/private.pem','src/credentials.json',
    'src/client_secret_local.json','studio/private.json'];
  const assets = ['src/type.woff2','src/模型.glb','src/动画.lottie','src/丛林材质.ktx2'];
  for (const name of [...privateFiles,...assets]) await writeFile(join(file,name),'test');
  await mkdir(join(file,'node_modules'));
  await writeFile(join(file,'node_modules','a.js'),'test');
  const work = await candidate(lib,id,'A');
  assert.ok(await exists(join(work,'studio/studio.json')));
  for (const name of [...privateFiles,'node_modules']) assert.ok(!await exists(join(work,name)),name);
  for (const name of assets) assert.ok(await exists(join(work,name)),name);
  await writeFile(join(work,'src/credentials.json'),'generated config');
  await lib.patch(id,{selected:'A'});
  assert.deepEqual((await lib.sync(id,'A',false)).files,[]);
  for (const ref of ['../video.mp4','media/../../video.mp4','media/a.mp4:b','media/NUL','source/studio/studio.json','project.json']) {
    await assert.rejects(lib.resolve(id,ref));
  }
  await assert.rejects(lib.get('../x'));
  await assert.rejects(lib.prepare(id,'..'));
  await assert.rejects(lib.prepare(id,'A'));
  const outside = join(root,'其他目录');
  await mkdir(outside);
  await writeFile(join(outside,'a.mp4'),'test');
  await symlink(outside,join(work,'link'),'junction');
  await assert.rejects(lib.resolve(id,'jobs/A/work/link/a.mp4'),/联接/);
  await mkdir(join(work,'unsafe'));
  await writeFile(join(work,'unsafe/a.js'),'test');
  await symlink(outside,join(file,'unsafe'),'junction');
  await assert.rejects(lib.sync(id,'A',true),/联接/);
  assert.equal(await exists(join(outside,'a.js')),false);
});

test('readable folder names, duplicate suffixes, custom saveDir, and legacy UUID scan', async t => {
  const root = await mkdtemp(join(tmpdir(), 'fc-library-multi-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3 }));
  const worksRoot = join(root, 'works');
  const legacyRoot = join(root, 'legacy-works');
  const customParent = join(root, 'custom-parent');
  const lib = new Library(worksRoot, { legacyRoots: [legacyRoot] });

  assert.equal(sanitizeFolderName('雾海:来信* / ?'), '雾海 来信');
  assert.equal(sanitizeFolderName('CON'), 'work-CON');
  assert.equal(sanitizeFolderName('CON.txt'), 'work-CON.txt');
  assert.equal(sanitizeFolderName('COM¹'), 'work-COM¹');
  assert.equal(sanitizeFolderName('...   '), '未命名作品');

  const first = await lib.create({ title: '雾海来信', kind: 'idea', brief: '第一版' });
  const second = await lib.create({ title: '雾海来信', kind: 'idea', brief: '第二版' });
  assert.ok(first.location?.endsWith('雾海来信'));
  assert.ok(second.location?.endsWith('雾海来信-2'));

  const external = await lib.create({ title: '外部作品', kind: 'idea', brief: '自定义目录', saveDir: customParent });
  assert.ok(external.location?.startsWith(await realpath(customParent)));
  assert.ok(external.location?.endsWith('外部作品'));

  // Simulate legacy UUID project directory from previous app name
  const legacyId = '11111111-2222-4333-8444-555555555555';
  const legacyDir = join(legacyRoot, legacyId);
  await mkdir(legacyDir, { recursive: true });
  await writeFile(join(legacyDir, 'project.json'), JSON.stringify({
    id: legacyId,
    title: '历史旧作',
    kind: 'idea',
    brief: '迁移前保存的作品',
    created: 1,
    updated: 1,
    stage: 'idea',
    assets: [],
    versions: [],
    tracks: [],
    jobs: [],
    marks: [],
    position: 0,
    shots: [],
    team: [{ agent: 'codex', role: '主创' }],
    grants: [],
    autonomy: 'key',
  }));

  const restarted = new Library(worksRoot, {
    legacyRoots: [legacyRoot],
    externalWorks: [external.location!],
  });
  const list = await restarted.list();
  const ids = new Set(list.map(p => p.id));
  assert.ok(ids.has(first.id));
  assert.ok(ids.has(second.id));
  assert.ok(ids.has(external.id));
  assert.ok(ids.has(legacyId));
  assert.equal((await restarted.get(legacyId)).title, '历史旧作');
  await assert.rejects(restarted.patch(external.id, { location: 'C:\\hack' } as ProjectPatch), /保留字段/);
});

test('malformed project metadata, unavailable roots, and symlinked project dirs do not break listing', async t => {
  const root = await mkdtemp(join(tmpdir(), 'videocut-resilience-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3 }));
  const brokenDefaultRoot = join(root, 'not-a-dir');
  await writeFile(brokenDefaultRoot, 'occupying default root path');
  const healthyRoot = join(root, 'healthy');
  const healthyLib = new Library(healthyRoot);
  const healthy = await healthyLib.create({ title: '正常作品', kind: 'idea', brief: '应正常读取' });

  // Malformed project missing required arrays (assets/versions/jobs)
  const malformedId = '22222222-2222-4333-8444-555555555555';
  const malformedDir = join(healthyRoot, '损坏作品');
  await mkdir(malformedDir, { recursive: true });
  await writeFile(join(malformedDir, 'project.json'), JSON.stringify({
    id: malformedId,
    title: '缺少数组',
    updated: 999,
  }));

  // Directory junction pretending to be a project dir
  const realTarget = join(root, 'real-external');
  const linkedId = '33333333-2222-4333-8444-555555555555';
  await mkdir(realTarget, { recursive: true });
  await writeFile(join(realTarget, 'project.json'), JSON.stringify({
    id: linkedId,
    title: '联接作品',
    kind: 'idea',
    brief: '不应读取',
    created: 1,
    updated: 2,
    stage: 'idea',
    assets: [],
    versions: [],
    tracks: [],
    jobs: [],
    marks: [],
    position: 0,
    shots: [],
    team: [{ agent: 'codex', role: '主创' }],
    grants: [],
    autonomy: 'key',
  }));
  const junctionDir = join(healthyRoot, '联接目录');
  await symlink(realTarget, junctionDir, 'junction');

  const resilient = new Library(brokenDefaultRoot, {
    legacyRoots: [healthyRoot, join(root, 'missing-root')],
    externalWorks: [junctionDir, join(root, 'missing-ext')],
  });
  const list = await resilient.list();
  assert.deepEqual(list.map(p => p.id), [healthy.id]);
});
