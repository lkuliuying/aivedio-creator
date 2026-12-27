// Run from Software: node tools/round-a/forest/render.mjs base [a b c mix pause stride] [--poses]
// Use the artist's working tree (including its uncommitted changes) only as a source.
import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { cpSync, readFileSync, mkdirSync, writeFileSync, renameSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { createServer as netServer } from 'node:net';
import { resolve, relative, extname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const here = import.meta.dirname;
const source = resolve(here, '../../../../nerverforget');
const out = resolve(here, '../../../tmp/round-a/forest');
const poses = process.argv.includes('--poses');
const takes = process.argv.slice(2).filter(x => x !== '--poses');
const W = 960, H = 540, fps = 30, start = 159, count = 420;
const hash = data => createHash('sha256').update(data).digest('hex');
if (!takes.length || takes.some(t => !['base','a','b','c','mix','pause','stride'].includes(t))) throw Error('Specify base, a, b, c, mix, pause or stride');
mkdirSync(join(out, 'media'), { recursive: true });

function prepare(take) {
  const root = join(out, 'work', take);
  const parent = {pause:'a', stride:'r2'}[take];
  const input = parent ? resolve(here, '../../../local/works/forest/snapshots', parent) : source;
  mkdirSync(root, { recursive: true });
  for (const file of ['src', 'data/timeline.json', 'data/lyrics.json', 'render/cdp.mjs']) {
    cpSync(join(input, file), join(root, file), { recursive: true });
  }
  const scene = join(root, 'src/scenes/forest.js');
  const original = readFileSync(scene, 'utf8');
  if (parent) {
    const capture = JSON.parse(readFileSync(join(input, 'capture.json'), 'utf8'));
    if (take === 'pause' && capture.sha256 !== 'cca37cdf881f61670c1d6e189782315ad97ed86a72f29ecc1cbe88c3ed0e9344')
      throw Error('Expected the selected A take');
    if (take === 'stride') {
      const edit = JSON.parse(readFileSync(join(input, 'edit.json'), 'utf8'));
      if (edit.edit !== capture.sha256 || edit.result !== '0c20c914bb24c36d81491cfea6e55cf03b699d18e4a1f189344c84a596efcc62')
        throw Error('Expected the selected R2 take');
    }
    for (const [path, digest] of Object.entries(capture.inputs)) {
      if (hash(readFileSync(join(root, path))) !== digest) throw Error('Snapshot changed: ' + path);
    }
  }
  if (take === 'stride') {
    const acting = readFileSync(join(here, 'stride.js'), 'utf8');
    const begin = original.indexOf('  if (book) {\n    const [, wrist] = storyGirl', original.indexOf('function runners('));
    if (begin < 0) throw Error('Recheck runners() in R2');
    const call = '  if (book && t >= 169.13 && t < 171.45) return runTogether(g, eyes, W, H, gx, gy, gh, pose, beat, dawn, shadow);\n';
    writeFileSync(scene, original.slice(0, begin) + call + original.slice(begin) + '\n' + acting);
    const draw = join(root, 'src/engine/draw.js');
    const rig = readFileSync(draw, 'utf8');
    const patched = rig.replace('-0.27, -0.28, 0.03, 0.025', '...(pose.backHand ?? [-0.27, -0.28]), 0.03, 0.025');
    if (patched === rig) throw Error('Recheck spiritParts() in R2');
    writeFileSync(draw, patched);
  } else if (take === 'pause') {
    const acting = readFileSync(join(here, 'pause.js'), 'utf8');
    writeFileSync(scene, original.replace("const roof = playDuo(F, g, gl, 'a',",
      "const roof = (t < 166.22 ? playDuo : playQuiet)(F, g, gl, 'a',") + '\n' + acting);
    const draw = join(root, 'src/engine/draw.js');
    // Only this pose uses the planted feet, gaze and moving brim.
    const rig = readFileSync(draw, 'utf8')
      .replace('eyeX = front ? 0 : 0.06;', 'eyeX = front ? 0 : 0.06 + (pose.look ?? 0);')
      .replace('-0.1 + sw * 0.05, -0.01, 0.035', '...(pose.feet?.[0] ?? [-0.1 + sw * 0.05, -0.01]), 0.035')
      .replace('0.1 - sw * 0.05, -0.01, 0.035', '...(pose.feet?.[1] ?? [0.1 - sw * 0.05, -0.01]), 0.035')
      .replace('  // leaf hat: broad leaf', `  s.save();
  if (pose.brim) {
    s.translate(0, -.56); s.rotate(pose.brim); s.translate(0, .56);
  }
  // leaf hat: broad leaf`)
      .replace('    s.fillStyle = pal.body; s.beginPath(); capsule(s, 0.18, -0.37, pose.wave',
        '  }\n  s.restore();\n  if (pal) {\n    s.fillStyle = pal.body; s.beginPath(); capsule(s, 0.18, -0.37, pose.wave')
      .replace('      oval(s, pal.vein, ex, -0.42, 0.039, 0.039);',
        `      if (pose.resting) {
        s.strokeStyle = '#617f48'; s.lineWidth = .022; s.lineCap = 'round';
        s.beginPath(); s.moveTo(ex - .038, -.413);
        s.quadraticCurveTo(ex, -.374, ex + .038, -.414); s.stroke();
        continue;
      }
      oval(s, pal.vein, ex, -0.42, 0.039, 0.039);`)
      .replace('    for (const [ex, ey] of eyes) softCircle', '    if (!pose.resting) for (const [ex, ey] of eyes) softCircle');
    writeFileSync(draw, rig);
  } else if (take !== 'base') {
    const begin = original.indexOf('  const h = H * (alone ?', original.indexOf('function shelter('));
    const end = original.indexOf('  shower(F, t, 1 - dry, roof);', begin);
    if (begin < 0 || end < 0) throw Error('Recheck shelter() in this source revision');
    const acting = readFileSync(join(here, 'shelter.js'), 'utf8') +
      (take === 'mix' ? '\n' + readFileSync(join(here, 'mix.js'), 'utf8') : '');
    const player = take === 'mix' ? 'playMix' : 'playDuo';
    const call = "  const roof = " + player + "(F, g, gl, '" + take + "', { t, alone, dry, walk, reach, sx, gx, gy, gh, shadow });\n";
    // The stem is anchored to the near wrist, the brim tilts away from her face as she bends.
    const updated = (original.slice(0, begin) + call + original.slice(end) + '\n' + acting)
      .replace('hand, open, dry) {', 'hand, open, dry, tipBack) {')
      .replace('x = hx - r * .67;', 'x = hx - r * (.67 + tipBack);');
    writeFileSync(scene, updated);
    // Let the short arm unfold out from beneath the brim, preserving the original palette and outline.
    const draw = join(root, 'src/engine/draw.js');
    const rig = readFileSync(draw, 'utf8');
    const patched = rig.replace('0.3, -0.48 - (pose.armUp ?? 0) * 0.2, 0.042, 0.033',
      'pose.wave?.[0] ?? 0.3, pose.wave?.[1] ?? (-0.48 - (pose.armUp ?? 0) * 0.2), 0.042, 0.033')
      .replace('side > 0 ? pose.palm : 0', 'side > 0 ? pose.palm : pose.offerPalm');
    if (patched === rig) throw Error('Sprite arm changed');
    writeFileSync(draw, patched);
  }
  return root;
}

async function render(take) {
  const root = prepare(take);
  const { launch } = await import(pathToFileURL(join(root, 'render/cdp.mjs')));
  // Serve only the isolated JS, HTML and timeline files on a temporary loopback port.
  const files = new Map();
  for (const folder of ['src','data']) {
    for (const f of readdirSync(join(root, folder), { recursive: true })) {
      const file = join(root, folder, f);
      if (['.js','.html','.json'].includes(extname(file))) {
        files.set('/' + relative(root, file).replaceAll('\\','/'), readFileSync(file));
      }
    }
  }
  const server = createServer((req, res) => {
    const key = req.url.split('?')[0];
    if (!files.has(key)) return res.writeHead(404).end();
    const type = { '.js':'text/javascript', '.html':'text/html', '.json':'application/json' }[extname(key)];
    res.writeHead(200, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(files.get(key));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const probe = netServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = probe.address().port;
  probe.close();
  await once(probe, 'close');
  let page;
  try {
    page = await launch({ port, width: W, height: H });
    await page.open('http://127.0.0.1:' + server.address().port + '/src/index.html?w=960&h=540&look=storybook&t=159');
    if (poses) {
      const folder = join(out, 'poses', take);
      mkdirSync(folder, { recursive: true });
      const frames = take === 'stride'
        ? [303,304,305,309,313,316,318,320,323,325,326,327,328,329,330,331,332,333,334,335,336,338,340,342,344,346,349,353,357,361,365,368,371,373,374]
        : take === 'pause'
        ? [216,218,220,222,224,225,227,230,233,236,240,244,246,248,250,252,253,255,259,264,270,275,276,278,280,284,288,291,294,297,300,303,304]
        : [100, 114, 125, 150, 169, 182, 192, 198, 205, 210, 215, 220, 228, 234, 240, 246, 252, 255, 258, 262, 264, 265, 266, 267, 268, 269, 270, 271, 272, 273, 282, 288, 295, 302, 304];
      for (const frame of frames) {
        writeFileSync(join(folder, frame + '.png'), await page.frame(start + frame / fps));
      }
    } else {
      const path = join(out, 'media', take + '.mp4');
      const temp = join(root, 'rendering.mp4');
      const ff = spawn('ffmpeg', [
        '-y', '-v', 'error', '-f', 'image2pipe', '-framerate', String(fps), '-c:v', 'png', '-i', '-',
        '-an', '-vf', 'scale=out_color_matrix=bt709:out_range=tv', '-c:v', 'libx264',
        '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
        '-g', '10', '-pix_fmt', 'yuv420p', '-preset', 'fast', '-crf', '15', '-movflags', '+faststart', temp,
      ], { stdio: ['pipe', 'ignore', 'inherit'], windowsHide: true });
      const closed = once(ff, 'close');
      const frames = [];
      try {
        for (let i = 0; i < count; ++i) {
          const image = await page.frame(start + i / fps);
          frames.push(hash(image));
          if (!ff.stdin.write(image)) await once(ff.stdin, 'drain');
          if ((i + 1) % 60 === 0) console.log(take, i + 1, '/', count);
        }
      } finally {
        ff.stdin.end();
      }
      if ((await closed)[0] !== 0) throw Error('FFmpeg failed');
      const { streams } = JSON.parse(execFileSync('ffprobe', ['-v','error','-show_streams','-of','json',temp]));
      const [v] = streams;
      if (streams.length !== 1 || v.width !== W || v.height !== H || v.codec_name !== 'h264' ||
          v.pix_fmt !== 'yuv420p' || v.r_frame_rate !== '30/1' || +v.nb_frames !== count || +v.duration !== 14) {
        throw Error('Unexpected media format or duration');
      }
      if (page.logs.length) throw Error(page.logs.join('\n'));
      const inputs = Object.fromEntries([...files].map(([name, contents]) => [name, hash(contents)]));
      const record = { take, start, fps, sha256: hash(readFileSync(temp)), inputs, frames };
      renameSync(temp, path);
      writeFileSync(join(root, 'capture.json'), JSON.stringify(record, null, 2));
    }
    console.log(take, page.logs);
  } finally {
    if (page) await page.close();
    server.close();
  }
}
for (const take of takes) await render(take);
