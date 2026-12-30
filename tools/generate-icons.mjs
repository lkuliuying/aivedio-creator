/**
 * Generates all FrameCraft 帧匠 brand icon deliverables from tools/icon-design.mjs:
 *  - web/public/favicon.svg (standalone vector favicon)
 *  - desktop/icon.png (512x512 RGBA PNG for tray, notifications & desktop resources)
 *  - desktop/icon.ico (7-size PNG-in-ICO: 16, 24, 32, 48, 64, 128, 256)
 *
 * Browser discovery checks `STUDIO_CHROME` first, then standard Chrome/Edge/Chromium
 * paths on Windows/macOS/Linux, and falls back to Playwright's installed Chromium.
 *
 * Usage:
 *   node tools/generate-icons.mjs
 *   node tools/generate-icons.mjs --preview tmp/icon-preview
 */
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildAppIconSvg, ICO_SIZES, PNG_SIZE, SMALL_OPTICAL_MAX } from './icon-design.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const CHROME_CANDIDATES = [
  process.env.STUDIO_CHROME,
  // Windows
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  // macOS
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  // Linux
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter(Boolean);

function findBrowserExecutable() {
  for (const candidate of CHROME_CANDIDATES) {
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}

/**
 * Packs an array of { size: number, png: Buffer } frames into a standards-compliant
 * Windows Vista+ PNG-in-ICO binary buffer.
 */
export function packIco(frames) {
  if (!Array.isArray(frames) || frames.length === 0) {
    throw new RangeError('packIco requires a non-empty array of PNG frames');
  }
  const count = frames.length;
  const headerSize = 6;
  const dirEntrySize = 16;
  let offset = headerSize + count * dirEntrySize;

  const header = Buffer.alloc(headerSize);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type 1 = ICO
  header.writeUInt16LE(count, 4);

  const entries = [];
  const payloads = [];

  for (const { size, png } of frames) {
    if (!Number.isInteger(size) || size < 1 || size > 256) {
      throw new RangeError(`ICO frame size must be an integer in 1..256, got ${size}`);
    }
    if (!Buffer.isBuffer(png) || png.length < 33 || !png.subarray(0, 8).equals(PNG_SIG)) {
      throw new TypeError(`ICO frame ${size}px payload must be a valid PNG Buffer`);
    }
    const pngW = png.readUInt32BE(16);
    const pngH = png.readUInt32BE(20);
    if (pngW !== size || pngH !== size) {
      throw new RangeError(`ICO frame ${size}px PNG IHDR dimensions mismatch: ${pngW}x${pngH}`);
    }
    const entry = Buffer.alloc(dirEntrySize);
    entry[0] = size === 256 ? 0 : size; // width (0 encodes 256)
    entry[1] = size === 256 ? 0 : size; // height (0 encodes 256)
    entry[2] = 0; // palette colors
    entry[3] = 0; // reserved
    entry.writeUInt16LE(1, 4); // color planes
    entry.writeUInt16LE(32, 6); // bits per pixel
    entry.writeUInt32LE(png.length, 8); // byte length
    entry.writeUInt32LE(offset, 12); // image offset
    entries.push(entry);
    payloads.push(png);
    offset += png.length;
  }

  return Buffer.concat([header, ...entries, ...payloads]);
}

async function renderSvgToPng(browser, svg, size) {
  const page = await browser.newPage({
    viewport: { width: size, height: size },
    deviceScaleFactor: 1,
  });
  try {
    const sizedSvg = svg.replace(
      '<svg ',
      `<svg style="width:${size}px;height:${size}px;display:block;" `,
    );
    await page.setContent(
      `<!doctype html><html><body style="margin:0;padding:0;background:transparent;overflow:hidden;width:${size}px;height:${size}px;">${sizedSvg}</body></html>`,
      { waitUntil: 'load' },
    );
    const png = await page.screenshot({ type: 'png', omitBackground: true });
    const width = png.readUInt32BE(16);
    const height = png.readUInt32BE(20);
    if (width !== size || height !== size) {
      throw new Error(`Expected ${size}x${size} PNG, rendered ${width}x${height}`);
    }
    return png;
  } finally {
    await page.close();
  }
}

export async function generateIcons({ previewDir } = {}) {
  const fullSvg = buildAppIconSvg({ detail: 'full', idPrefix: 'fc' });
  const smallSvg = buildAppIconSvg({ detail: 'small', idPrefix: 'fcs' });

  const faviconPath = join(ROOT, 'web', 'public', 'favicon.svg');
  const iconPngPath = join(ROOT, 'desktop', 'icon.png');
  const iconIcoPath = join(ROOT, 'desktop', 'icon.ico');

  const executablePath = findBrowserExecutable();
  const launchArgs = process.platform === 'win32'
    ? ['--use-angle=d3d11', '--enable-gpu-rasterization', '--force-color-profile=srgb']
    : ['--force-color-profile=srgb'];

  const browser = await chromium.launch({
    ...(executablePath ? { executablePath } : {}),
    headless: true,
    args: launchArgs,
  });

  // Render and pack all outputs in memory before writing to disk so partial failures never leave mixed assets.
  let png512;
  let icoFrames;
  let icoBuf;
  try {
    png512 = await renderSvgToPng(browser, fullSvg, PNG_SIZE);
    icoFrames = [];
    for (const size of ICO_SIZES) {
      const svg = size <= SMALL_OPTICAL_MAX ? smallSvg : fullSvg;
      const png = await renderSvgToPng(browser, svg, size);
      icoFrames.push({ size, png });
    }
    icoBuf = packIco(icoFrames);
  } finally {
    await browser.close();
  }

  writeFileSync(faviconPath, fullSvg, 'utf8');
  writeFileSync(iconPngPath, png512);
  writeFileSync(iconIcoPath, icoBuf);

  if (previewDir) {
    const absPreview = resolve(ROOT, previewDir);
    mkdirSync(absPreview, { recursive: true });
    writeFileSync(join(absPreview, 'icon-512.png'), png512);
    for (const { size, png } of icoFrames) {
      writeFileSync(join(absPreview, `ico-${size}.png`), png);
    }
  }

  return {
    faviconPath,
    iconPngPath,
    iconIcoPath,
    pngBytes: png512.length,
    icoBytes: icoBuf.length,
    icoSizes: ICO_SIZES,
  };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const previewIdx = process.argv.indexOf('--preview');
  const previewDir = previewIdx >= 0 ? process.argv[previewIdx + 1] : undefined;
  const result = await generateIcons({ previewDir });
  console.log(`Generated ${result.faviconPath}`);
  console.log(`Generated ${result.iconPngPath} (${PNG_SIZE}x${PNG_SIZE}, ${result.pngBytes} bytes)`);
  console.log(`Generated ${result.iconIcoPath} (${result.icoSizes.join('/')}px, ${result.icoBytes} bytes)`);
}
