import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_IEND = Buffer.from([0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);
const EXPECTED_ICO_SIZES = [16, 24, 32, 48, 64, 128, 256];

type IconDesignModule = {
  buildAppIconSvg: (opts?: { detail?: 'full' | 'small'; idPrefix?: string }) => string;
  roundedPlayPath: (cx: number, cy: number, w: number, h: number, cr?: number) => string;
  SQ_FULL: string;
  SQ_FULL_IN: string;
};
type GenerateIconsModule = {
  packIco: (frames: Array<{ size: number; png: Buffer }>) => Buffer;
};

async function loadIconModules() {
  const design = (await import(pathToFileURL(join(ROOT, 'tools', 'icon-design.mjs')).href)) as IconDesignModule;
  const generator = (await import(pathToFileURL(join(ROOT, 'tools', 'generate-icons.mjs')).href)) as GenerateIconsModule;
  return { design, generator };
}

/** Walks every PNG chunk from signature to IEND to reject truncated or malformed files. */
function assertCompleteRgbaPng(buf: Buffer, expectedSize: number, label: string) {
  assert.ok(buf.length >= 45, `${label}: PNG too short (${buf.length} bytes)`);
  assert.deepEqual(buf.subarray(0, 8), PNG_SIG, `${label}: invalid PNG signature`);
  assert.equal(buf.subarray(12, 16).toString('ascii'), 'IHDR', `${label}: first chunk must be IHDR`);
  assert.equal(buf.readUInt32BE(16), expectedSize, `${label}: width mismatch`);
  assert.equal(buf.readUInt32BE(20), expectedSize, `${label}: height mismatch`);
  assert.equal(buf[24], 8, `${label}: expected 8-bit depth`);
  assert.equal(buf[25], 6, `${label}: expected RGBA color type (6)`);

  let pos = 8;
  let sawIdat = false;
  let sawIend = false;
  while (pos < buf.length) {
    assert.ok(pos + 12 <= buf.length, `${label}: truncated chunk header at ${pos}`);
    const chunkLen = buf.readUInt32BE(pos);
    const chunkType = buf.subarray(pos + 4, pos + 8).toString('ascii');
    const chunkEnd = pos + 12 + chunkLen;
    assert.ok(chunkEnd <= buf.length, `${label}: truncated ${chunkType} chunk at ${pos}`);
    if (chunkType === 'IDAT') sawIdat = true;
    if (chunkType === 'IEND') {
      assert.equal(chunkLen, 0, `${label}: IEND length must be 0`);
      assert.deepEqual(buf.subarray(pos, chunkEnd), PNG_IEND, `${label}: invalid IEND CRC`);
      assert.equal(chunkEnd, buf.length, `${label}: trailing garbage after IEND`);
      sawIend = true;
      break;
    }
    pos = chunkEnd;
  }
  assert.ok(sawIdat, `${label}: missing IDAT chunk`);
  assert.ok(sawIend, `${label}: missing IEND terminator`);
}

test('desktop/icon.png is a complete, non-truncated 512x512 RGBA PNG', () => {
  const buf = readFileSync(join(ROOT, 'desktop', 'icon.png'));
  assert.ok(buf.length > 4096, `Expected non-trivial PNG size, got ${buf.length} bytes`);
  assertCompleteRgbaPng(buf, 512, 'desktop/icon.png');
});

test('desktop/icon.ico contains all 7 complete PNG-in-ICO frames without corruption', () => {
  const buf = readFileSync(join(ROOT, 'desktop', 'icon.ico'));
  assert.ok(buf.length > 6 + 16 * EXPECTED_ICO_SIZES.length);
  assert.equal(buf.readUInt16LE(0), 0, 'ICO reserved word must be 0');
  assert.equal(buf.readUInt16LE(2), 1, 'ICO resource type must be 1');
  const count = buf.readUInt16LE(4);
  assert.equal(count, EXPECTED_ICO_SIZES.length, `Expected ${EXPECTED_ICO_SIZES.length} ICO frames`);

  const foundSizes: number[] = [];
  let prevEnd = 6 + count * 16;

  for (let i = 0; i < count; i++) {
    const off = 6 + i * 16;
    const width = buf[off] === 0 ? 256 : buf[off];
    const height = buf[off + 1] === 0 ? 256 : buf[off + 1];
    const bpp = buf.readUInt16LE(off + 6);
    const byteSize = buf.readUInt32LE(off + 8);
    const dataOffset = buf.readUInt32LE(off + 12);

    assert.equal(width, height, `ICO frame ${i} must be square`);
    assert.equal(bpp, 32, `ICO frame ${i} must be 32bpp`);
    assert.ok(dataOffset >= prevEnd, `ICO frame ${i} overlaps previous payload`);
    assert.ok(dataOffset + byteSize <= buf.length, `ICO frame ${i} exceeds file length`);

    const payload = buf.subarray(dataOffset, dataOffset + byteSize);
    assertCompleteRgbaPng(payload, width, `icon.ico[${width}px]`);

    foundSizes.push(width);
    prevEnd = dataOffset + byteSize;
  }

  assert.deepEqual(foundSizes, EXPECTED_ICO_SIZES);
  assert.equal(prevEnd, buf.length, 'ICO should have no unreferenced trailing bytes');
});

test('packIco round-trips valid frames and rejects invalid inputs', async () => {
  const { generator: { packIco } } = await loadIconModules();
  const icoBuf = readFileSync(join(ROOT, 'desktop', 'icon.ico'));
  const count = icoBuf.readUInt16LE(4);
  const frames: Array<{ size: number; png: Buffer }> = [];
  for (let i = 0; i < count; i++) {
    const off = 6 + i * 16;
    const size = icoBuf[off] === 0 ? 256 : icoBuf[off];
    const byteSize = icoBuf.readUInt32LE(off + 8);
    const dataOffset = icoBuf.readUInt32LE(off + 12);
    frames.push({ size, png: icoBuf.subarray(dataOffset, dataOffset + byteSize) });
  }
  assert.deepEqual(packIco(frames), icoBuf, 'packIco should reproduce checked-in icon.ico byte-for-byte');
  assert.throws(() => packIco([]), RangeError);
  assert.throws(() => packIco([{ size: 16, png: Buffer.alloc(0) }]), TypeError);
  assert.throws(() => packIco([{ size: 32, png: frames[0].png }]), RangeError);
});

test('web/public/favicon.svg and BrandMark.tsx stay in parity with tools/icon-design.mjs', async () => {
  const { design: { buildAppIconSvg, roundedPlayPath, SQ_FULL, SQ_FULL_IN } } = await loadIconModules();
  const svg = readFileSync(join(ROOT, 'web', 'public', 'favicon.svg'), 'utf8');
  assert.equal(svg, buildAppIconSvg({ detail: 'full', idPrefix: 'fc' }));
  assert.doesNotMatch(svg, /href="https?:/i, 'Favicon SVG must not reference external URLs');

  const brandMarkSrc = readFileSync(join(ROOT, 'web', 'src', 'components', 'BrandMark.tsx'), 'utf8');
  const expectedPlay = roundedPlayPath(234, 256, 94, 104, 12);
  assert.ok(brandMarkSrc.includes(SQ_FULL), 'BrandMark.tsx SQ_OUTER drifted from icon-design.mjs');
  assert.ok(brandMarkSrc.includes(SQ_FULL_IN), 'BrandMark.tsx SQ_INNER drifted from icon-design.mjs');
  assert.ok(brandMarkSrc.includes(expectedPlay), 'BrandMark.tsx PLAY_PRISM drifted from icon-design.mjs');
});
