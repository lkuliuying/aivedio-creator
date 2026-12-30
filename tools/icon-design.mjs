/**
 * Single source of truth for the FrameCraft 帧匠 "Obsidian Prism Frame" brand icon.
 * Generates both full-detail (48–512px & favicon) and optically tuned small-size (16–32px) SVGs.
 */

export const PNG_SIZE = 512;
export const ICO_SIZES = Object.freeze([16, 24, 32, 48, 64, 128, 256]);
export const SMALL_OPTICAL_MAX = 32;

/**
 * 4-way symmetric Apple-style continuous-curvature squircle path.
 * Straight flanks transition smoothly into 22.5% optical corners via tangent-aligned cubic Beziers.
 */
export function appleSquirclePath(x, y, size) {
  const k = size * 0.30;
  const c = size * 0.076;
  const x0 = x;
  const y0 = y;
  const x1 = x + size;
  const y1 = y + size;
  const f = (v) => v.toFixed(2);
  return [
    `M ${f(x0 + k)} ${f(y0)}`,
    `L ${f(x1 - k)} ${f(y0)}`,
    `C ${f(x1 - c)} ${f(y0)}, ${f(x1)} ${f(y0 + c)}, ${f(x1)} ${f(y0 + k)}`,
    `L ${f(x1)} ${f(y1 - k)}`,
    `C ${f(x1)} ${f(y1 - c)}, ${f(x1 - c)} ${f(y1)}, ${f(x1 - k)} ${f(y1)}`,
    `L ${f(x0 + k)} ${f(y1)}`,
    `C ${f(x0 + c)} ${f(y1)}, ${f(x0)} ${f(y1 - c)}, ${f(x0)} ${f(y1 - k)}`,
    `L ${f(x0)} ${f(y0 + k)}`,
    `C ${f(x0)} ${f(y0 + c)}, ${f(x0 + c)} ${f(y0)}, ${f(x0 + k)} ${f(y0)}`,
    'Z',
  ].join(' ');
}

/**
 * Rounded optical play prism contour centered around (cx, cy).
 */
export function roundedPlayPath(cx, cy, w, h, cr = 12) {
  const xL = cx - w * 0.44;
  const xR = cx + w * 0.56;
  const yT = cy - h * 0.5;
  const yB = cy + h * 0.5;
  const pts = [
    [xL, yT],
    [xR, cy],
    [xL, yB],
  ];
  const segs = [];
  for (let i = 0; i < 3; i++) {
    const prev = pts[(i + 2) % 3];
    const curr = pts[i];
    const next = pts[(i + 1) % 3];
    const v1 = [prev[0] - curr[0], prev[1] - curr[1]];
    const v2 = [next[0] - curr[0], next[1] - curr[1]];
    const l1 = Math.hypot(v1[0], v1[1]);
    const l2 = Math.hypot(v2[0], v2[1]);
    const p1 = [curr[0] + (v1[0] / l1) * cr, curr[1] + (v1[1] / l1) * cr];
    const p2 = [curr[0] + (v2[0] / l2) * cr, curr[1] + (v2[1] / l2) * cr];
    segs.push(
      `${i === 0 ? 'M' : 'L'} ${p1[0].toFixed(2)} ${p1[1].toFixed(2)} Q ${curr[0].toFixed(2)} ${curr[1].toFixed(2)} ${p2[0].toFixed(2)} ${p2[1].toFixed(2)}`,
    );
  }
  return segs.join(' ') + ' Z';
}

export const SQ_FULL = appleSquirclePath(24, 24, 464);
export const SQ_FULL_IN = appleSquirclePath(25.5, 25.5, 461);
export const SQ_SMALL = appleSquirclePath(12, 12, 488);
export const SQ_SMALL_IN = appleSquirclePath(14, 14, 484);

/**
 * Builds the standalone FrameCraft "Obsidian Prism Frame" SVG markup.
 * @param {{ detail?: 'full' | 'small', idPrefix?: string }} [options]
 */
export function buildAppIconSvg({ detail = 'full', idPrefix = 'fc' } = {}) {
  const small = detail === 'small';
  const id = (name) => `${idPrefix}-${name}`;
  const sq = small ? SQ_SMALL : SQ_FULL;
  const sqIn = small ? SQ_SMALL_IN : SQ_FULL_IN;
  const playPath = roundedPlayPath(234, 256, small ? 106 : 94, small ? 116 : 104, small ? 11 : 12);
  const bracketStroke = small ? 24 : 13.5;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512" fill="none">
  <defs>
    <clipPath id="${id('clip')}"><path d="${sq}"/></clipPath>
    <clipPath id="${id('vp-clip')}"><rect x="118" y="160" width="276" height="192" rx="22"/></clipPath>
    <linearGradient id="${id('bg')}" x1="88" y1="20" x2="432" y2="492" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#22252f"/>
      <stop offset="38%" stop-color="#13151b"/>
      <stop offset="100%" stop-color="#08090d"/>
    </linearGradient>
    <radialGradient id="${id('dome')}" cx="256" cy="40" r="300" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.16"/>
      <stop offset="50%" stop-color="#dce6fa" stop-opacity="0.035"/>
      <stop offset="100%" stop-color="#ffffff" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="${id('prism')}" x1="150" y1="28" x2="472" y2="350" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#5ce1ff" stop-opacity="0"/>
      <stop offset="22%" stop-color="#6ee7ff" stop-opacity="0.34"/>
      <stop offset="44%" stop-color="#fffaf0" stop-opacity="0.48"/>
      <stop offset="65%" stop-color="#ff8a5b" stop-opacity="0.34"/>
      <stop offset="82%" stop-color="#f0484e" stop-opacity="0.28"/>
      <stop offset="100%" stop-color="#f0484e" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="${id('blade')}" x1="210" y1="24" x2="488" y2="302" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#9cf0ff" stop-opacity="0"/>
      <stop offset="35%" stop-color="#ffffff" stop-opacity="0.42"/>
      <stop offset="65%" stop-color="#ffd2a6" stop-opacity="0.32"/>
      <stop offset="100%" stop-color="#ff5e5b" stop-opacity="0"/>
    </linearGradient>
    <radialGradient id="${id('ruby-aura')}" cx="332" cy="148" r="115" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#ff4d52" stop-opacity="0.38"/>
      <stop offset="55%" stop-color="#e5484d" stop-opacity="0.10"/>
      <stop offset="100%" stop-color="#e5484d" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="${id('bracket')}" x1="256" y1="100" x2="256" y2="412" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#ffffff"/>
      <stop offset="48%" stop-color="#dce2ee"/>
      <stop offset="100%" stop-color="#8b95a8"/>
    </linearGradient>
    <linearGradient id="${id('vp-fill')}" x1="118" y1="160" x2="394" y2="352" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="${small ? '0.28' : '0.22'}"/>
      <stop offset="42%" stop-color="#d5e0f5" stop-opacity="0.11"/>
      <stop offset="100%" stop-color="#7c879e" stop-opacity="0.06"/>
    </linearGradient>
    <linearGradient id="${id('vp-split')}" x1="332" y1="160" x2="394" y2="352" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#ff6b63" stop-opacity="0.18"/>
      <stop offset="100%" stop-color="#ffb870" stop-opacity="0.06"/>
    </linearGradient>
    <linearGradient id="${id('vp-rim')}" x1="130" y1="158" x2="380" y2="354" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.86"/>
      <stop offset="32%" stop-color="#e3ecff" stop-opacity="0.32"/>
      <stop offset="72%" stop-color="#ffffff" stop-opacity="0.14"/>
      <stop offset="100%" stop-color="#ffd5bf" stop-opacity="0.46"/>
    </linearGradient>
    <linearGradient id="${id('vp-sheen')}" x1="118" y1="150" x2="310" y2="330" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.32"/>
      <stop offset="46%" stop-color="#ffffff" stop-opacity="0.06"/>
      <stop offset="100%" stop-color="#ffffff" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="${id('play-fill')}" x1="196" y1="204" x2="282" y2="308" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#ffffff"/>
      <stop offset="56%" stop-color="#edf2fa"/>
      <stop offset="100%" stop-color="#c4cedf"/>
    </linearGradient>
    <linearGradient id="${id('play-rim')}" x1="196" y1="204" x2="278" y2="304" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.95"/>
      <stop offset="100%" stop-color="#ffffff" stop-opacity="0.25"/>
    </linearGradient>
    <linearGradient id="${id('head-line')}" x1="332" y1="142" x2="332" y2="374" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#ff6e68"/>
      <stop offset="45%" stop-color="#f0464b"/>
      <stop offset="100%" stop-color="#c72831"/>
    </linearGradient>
    <linearGradient id="${id('head-cap')}" x1="318" y1="126" x2="346" y2="162" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#ff857d"/>
      <stop offset="45%" stop-color="#f04449"/>
      <stop offset="100%" stop-color="#be1f29"/>
    </linearGradient>
    <linearGradient id="${id('rim')}" x1="256" y1="24" x2="256" y2="488" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.38"/>
      <stop offset="18%" stop-color="#ffffff" stop-opacity="0.12"/>
      <stop offset="82%" stop-color="#ffffff" stop-opacity="0.05"/>
      <stop offset="100%" stop-color="#dce4f5" stop-opacity="0.18"/>
    </linearGradient>${small ? '' : `
    <filter id="${id('blur-prism')}" x="-25%" y="-25%" width="150%" height="150%">
      <feGaussianBlur stdDeviation="24"/>
    </filter>
    <filter id="${id('blur-line')}" x="-100%" y="-15%" width="300%" height="130%">
      <feGaussianBlur stdDeviation="6"/>
    </filter>
    <filter id="${id('drop-vp')}" x="-20%" y="-20%" width="140%" height="150%">
      <feDropShadow dx="0" dy="14" stdDeviation="16" flood-color="#000000" flood-opacity="0.68"/>
    </filter>
    <filter id="${id('drop-play')}" x="-30%" y="-30%" width="160%" height="160%">
      <feDropShadow dx="0" dy="6" stdDeviation="8" flood-color="#000000" flood-opacity="0.44"/>
    </filter>`}
  </defs>
  <g clip-path="url(#${id('clip')})">
    <path d="${sq}" fill="url(#${id('bg')})"/>
    <path d="${sq}" fill="url(#${id('dome')})"/>${small ? '' : `
    <path d="M180 -20 L540 340 L432 448 L72 88 Z" fill="url(#${id('prism')})" filter="url(#${id('blur-prism')})"/>
    <path d="M224 14 L500 290 L478 312 L202 36 Z" fill="url(#${id('blade')})" opacity="0.55"/>`}
    <circle cx="332" cy="148" r="115" fill="url(#${id('ruby-aura')})"/>
  </g>
  <path
    d="M78 176 V136 C78 118 92 104 110 104 H152 M360 104 H402 C420 104 434 118 434 136 V176 M434 336 V376 C434 394 420 408 402 408 H360 M152 408 H110 C92 408 78 394 78 376 V336"
    stroke="url(#${id('bracket')})"
    stroke-width="${bracketStroke}"
    stroke-linecap="round"
    stroke-linejoin="round"
    opacity="${small ? '0.96' : '0.88'}"
  />
  <g${small ? '' : ` filter="url(#${id('drop-vp')})"`}>
    <rect x="118" y="160" width="276" height="192" rx="22" fill="#13161f" fill-opacity="0.62"/>
    <rect x="118" y="160" width="276" height="192" rx="22" fill="url(#${id('vp-fill')})"/>
    <g clip-path="url(#${id('vp-clip')})">${small ? '' : `
      <path d="M108 152 L310 152 L192 360 L108 360 Z" fill="url(#${id('vp-sheen')})"/>`}
      <rect x="332" y="160" width="62" height="192" fill="url(#${id('vp-split')})"/>
    </g>
    <rect x="119.2" y="161.2" width="273.6" height="189.6" rx="20.8" stroke="url(#${id('vp-rim')})" stroke-width="${small ? 5.5 : 2.5}"/>
  </g>
  <g${small ? '' : ` filter="url(#${id('drop-play')})"`}>
    <path d="${playPath}" fill="url(#${id('play-fill')})" stroke="url(#${id('play-rim')})" stroke-width="1.5"/>
  </g>${small ? '' : `
  <rect x="329" y="152" width="6" height="222" rx="3" fill="#ff4d52" filter="url(#${id('blur-line')})" opacity="0.62"/>`}
  <rect x="${small ? 326 : 329}" y="150" width="${small ? 12 : 6}" height="224" rx="${small ? 6 : 3}" fill="url(#${id('head-line')})"/>
  ${small
    ? `<rect x="310" y="124" width="44" height="34" rx="10" fill="url(#${id('head-cap')})"/>`
    : `<path d="M316 136 C316 130 320 126 326 126 H338 C344 126 348 130 348 136 V149 C348 153 346 156 343 158 L334 164 C332.8 164.8 331.2 164.8 330 164 L321 158 C318 156 316 153 316 149 Z" fill="url(#${id('head-cap')})" stroke="#ffbab5" stroke-opacity="0.55" stroke-width="1.4"/>`
  }${small ? '' : `
  <path d="M138 144 C138 157 142 161 155 161 C142 161 138 165 138 178 C138 165 134 161 121 161 C134 161 138 157 138 144 Z" fill="#ffffff" opacity="0.95"/>`}
  <path d="${sqIn}" stroke="url(#${id('rim')})" stroke-width="2.4"/>
  <path d="${sq}" stroke="#000000" stroke-opacity="0.55" stroke-width="1.5"/>
</svg>
`;
}
