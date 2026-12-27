import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { probe } from './media.ts';
import { synthesize } from './voice.ts';

const signal = new AbortController().signal;

async function temp(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), '试片室 离线声音 '));
  t.after(async () => {
    for (const file of await readdir(dir)) await unlink(join(dir, file));
    await rmdir(dir);
  });
  return dir;
}

async function checkWave(file: string) {
  const { duration, audio } = await probe(file);
  assert.ok(audio && duration > 0, 'WAV 应包含可读取的音轨');
  const bytes = await readFile(file);
  assert.equal(bytes.toString('ascii', 0, 4), 'RIFF');
  assert.equal(bytes.toString('ascii', 8, 12), 'WAVE');
  const start = bytes.indexOf('data') + 8;
  assert.ok(start > 8);
  let peak = 0;
  for (let i = start; i + 1 < bytes.length; i += 2) peak = Math.max(peak, Math.abs(bytes.readInt16LE(i)));
  assert.ok(peak > 100, '音轨不应为静音');
  return duration;
}

test('风、雨、脚步和敲击可在本机合成为指定长度的 WAV', async t => {
  const dir = await temp(t);
  for (const text of ['风声', '雨声', '脚步', '敲击']) {
    const file = join(dir, text + '.wav');
    const kind = text.endsWith('声') ? 'ambience' : 'effect';
    await synthesize(file, { kind, text, duration: 0.43 }, signal);
    assert.ok(Math.abs(await checkWave(file) - 0.43) < 0.002);
  }
});

for (const [language, text] of [['中文', '你好，夜晚。'], ['英文', 'Good morning.']]) {
  test('使用 Windows ' + language + '语音，按原始语速保留台词', { skip: process.platform !== 'win32' }, async t => {
    const file = join(await temp(t), "台词 $a ' &.wav");
    try {
      await synthesize(file, { kind: 'voice', text, duration: 0.05 }, signal);
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('未找到' + language + '离线语音')) {
        t.skip(error.message);
        return;
      }
      throw error;
    }
    assert.ok(await checkWave(file) > 0.1);
  });
}

test('拒绝支持范围外的声音、无效时长与已取消任务，不产生无效文件', async t => {
  const dir = await temp(t);
  const file = join(dir, '无效.wav');
  await assert.rejects(synthesize(file, { kind: 'ambience', text: '海浪' }, signal), /环境声/);
  await assert.rejects(synthesize(file, { kind: 'effect', text: '爆炸' }, signal), /动作音效/);
  await assert.rejects(synthesize(file, { kind: 'effect', text: '脚步', duration: NaN }, signal), /时长/);
  await assert.rejects(synthesize(file, { kind: 'voice', text: '正在制作' }, AbortSignal.abort()), { name: 'AbortError' });
  assert.deepEqual(await readdir(dir), []);
});

test('取消正在合成的旁白，不覆盖已有音轨', async t => {
  const dir = await temp(t);
  const file = join(dir, '保留.wav');
  await writeFile(file, 'existing');
  await assert.rejects(synthesize(file, { kind: 'effect', text: '敲击' }, signal));
  if (process.platform === 'win32') {
    const controller = new AbortController();
    const pending = synthesize(file, { kind: 'voice', text: '取消这段台词' }, controller.signal);
    controller.abort();
    await assert.rejects(pending, { name: 'AbortError' });
  }
  assert.equal(await readFile(file, 'utf8'), 'existing');
});
