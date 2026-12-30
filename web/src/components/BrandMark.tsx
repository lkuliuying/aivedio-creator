import { useId } from 'react';

interface BrandMarkProps {
  size?: number;
  variant?: 'glyph' | 'app';
  className?: string;
}

const SQ_OUTER =
  'M 163.20 24.00 L 348.80 24.00 C 452.74 24.00, 488.00 59.26, 488.00 163.20 L 488.00 348.80 C 488.00 452.74, 452.74 488.00, 348.80 488.00 L 163.20 488.00 C 59.26 488.00, 24.00 452.74, 24.00 348.80 L 24.00 163.20 C 24.00 59.26, 59.26 24.00, 163.20 24.00 Z';
const SQ_INNER =
  'M 163.80 25.50 L 348.20 25.50 C 451.46 25.50, 486.50 60.54, 486.50 163.80 L 486.50 348.20 C 486.50 451.46, 451.46 486.50, 348.20 486.50 L 163.80 486.50 C 60.54 486.50, 25.50 451.46, 25.50 348.20 L 25.50 163.80 C 25.50 60.54, 60.54 25.50, 163.80 25.50 Z';
const PLAY_PRISM =
  'M 192.64 216.00 Q 192.64 204.00 203.14 209.81 L 276.14 250.19 Q 286.64 256.00 276.14 261.81 L 203.14 302.19 Q 192.64 308.00 192.64 296.00 Z';

/**
 * Unified FrameCraft 帧匠 "Obsidian Prism Frame" brand emblem.
 * - `glyph` (default): crisp 16–20px chrome icon adapting to all themes with a restrained crimson playhead.
 * - `app`: full-color optical darkroom squircle matching desktop/icon.png and favicon.svg.
 */
export function BrandMark({ size = 18, variant = 'glyph', className = '' }: BrandMarkProps) {
  const rawId = useId();
  const baseClass = variant === 'app' ? 'fc-mark fc-mark-app' : 'fc-mark';
  const classes = className ? `${baseClass} ${className}` : baseClass;

  if (variant === 'app') {
    const uid = rawId.replace(/[^a-zA-Z0-9_-]/g, '');
    const id = (name: string) => `fc-${uid}-${name}`;
    return (
      <svg
        aria-hidden="true"
        width={size}
        height={size}
        viewBox="0 0 512 512"
        fill="none"
        className={classes}
      >
        <defs>
          <clipPath id={id('clip')}><path d={SQ_OUTER} /></clipPath>
          <clipPath id={id('vp-clip')}><rect x="118" y="160" width="276" height="192" rx="22" /></clipPath>
          <linearGradient id={id('bg')} x1="88" y1="20" x2="432" y2="492" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#22252f" />
            <stop offset="38%" stopColor="#13151b" />
            <stop offset="100%" stopColor="#08090d" />
          </linearGradient>
          <radialGradient id={id('dome')} cx="256" cy="40" r="300" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.16" />
            <stop offset="50%" stopColor="#dce6fa" stopOpacity="0.035" />
            <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
          </radialGradient>
          <linearGradient id={id('prism')} x1="150" y1="28" x2="472" y2="350" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#5ce1ff" stopOpacity="0" />
            <stop offset="22%" stopColor="#6ee7ff" stopOpacity="0.34" />
            <stop offset="44%" stopColor="#fffaf0" stopOpacity="0.48" />
            <stop offset="65%" stopColor="#ff8a5b" stopOpacity="0.34" />
            <stop offset="82%" stopColor="#f0484e" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#f0484e" stopOpacity="0" />
          </linearGradient>
          <linearGradient id={id('blade')} x1="210" y1="24" x2="488" y2="302" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#9cf0ff" stopOpacity="0" />
            <stop offset="35%" stopColor="#ffffff" stopOpacity="0.42" />
            <stop offset="65%" stopColor="#ffd2a6" stopOpacity="0.32" />
            <stop offset="100%" stopColor="#ff5e5b" stopOpacity="0" />
          </linearGradient>
          <radialGradient id={id('ruby-aura')} cx="332" cy="148" r="115" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#ff4d52" stopOpacity="0.38" />
            <stop offset="55%" stopColor="#e5484d" stopOpacity="0.10" />
            <stop offset="100%" stopColor="#e5484d" stopOpacity="0" />
          </radialGradient>
          <linearGradient id={id('bracket')} x1="256" y1="100" x2="256" y2="412" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#ffffff" />
            <stop offset="48%" stopColor="#dce2ee" />
            <stop offset="100%" stopColor="#8b95a8" />
          </linearGradient>
          <linearGradient id={id('vp-fill')} x1="118" y1="160" x2="394" y2="352" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.22" />
            <stop offset="42%" stopColor="#d5e0f5" stopOpacity="0.11" />
            <stop offset="100%" stopColor="#7c879e" stopOpacity="0.06" />
          </linearGradient>
          <linearGradient id={id('vp-split')} x1="332" y1="160" x2="394" y2="352" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#ff6b63" stopOpacity="0.18" />
            <stop offset="100%" stopColor="#ffb870" stopOpacity="0.06" />
          </linearGradient>
          <linearGradient id={id('vp-rim')} x1="130" y1="158" x2="380" y2="354" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.86" />
            <stop offset="32%" stopColor="#e3ecff" stopOpacity="0.32" />
            <stop offset="72%" stopColor="#ffffff" stopOpacity="0.14" />
            <stop offset="100%" stopColor="#ffd5bf" stopOpacity="0.46" />
          </linearGradient>
          <linearGradient id={id('vp-sheen')} x1="118" y1="150" x2="310" y2="330" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.32" />
            <stop offset="46%" stopColor="#ffffff" stopOpacity="0.06" />
            <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
          </linearGradient>
          <linearGradient id={id('play-fill')} x1="196" y1="204" x2="282" y2="308" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#ffffff" />
            <stop offset="56%" stopColor="#edf2fa" />
            <stop offset="100%" stopColor="#c4cedf" />
          </linearGradient>
          <linearGradient id={id('play-rim')} x1="196" y1="204" x2="278" y2="304" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.95" />
            <stop offset="100%" stopColor="#ffffff" stopOpacity="0.25" />
          </linearGradient>
          <linearGradient id={id('head-line')} x1="332" y1="142" x2="332" y2="374" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#ff6e68" />
            <stop offset="45%" stopColor="#f0464b" />
            <stop offset="100%" stopColor="#c72831" />
          </linearGradient>
          <linearGradient id={id('head-cap')} x1="318" y1="126" x2="346" y2="162" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#ff857d" />
            <stop offset="45%" stopColor="#f04449" />
            <stop offset="100%" stopColor="#be1f29" />
          </linearGradient>
          <linearGradient id={id('rim')} x1="256" y1="24" x2="256" y2="488" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.38" />
            <stop offset="18%" stopColor="#ffffff" stopOpacity="0.12" />
            <stop offset="82%" stopColor="#ffffff" stopOpacity="0.05" />
            <stop offset="100%" stopColor="#dce4f5" stopOpacity="0.18" />
          </linearGradient>
          <filter id={id('blur-prism')} x="-25%" y="-25%" width="150%" height="150%">
            <feGaussianBlur stdDeviation="24" />
          </filter>
          <filter id={id('blur-line')} x="-100%" y="-15%" width="300%" height="130%">
            <feGaussianBlur stdDeviation="6" />
          </filter>
          <filter id={id('drop-vp')} x="-20%" y="-20%" width="140%" height="150%">
            <feDropShadow dx="0" dy="14" stdDeviation="16" floodColor="#000000" floodOpacity="0.68" />
          </filter>
          <filter id={id('drop-play')} x="-30%" y="-30%" width="160%" height="160%">
            <feDropShadow dx="0" dy="6" stdDeviation="8" floodColor="#000000" floodOpacity="0.44" />
          </filter>
        </defs>
        <g clipPath={`url(#${id('clip')})`}>
          <path d={SQ_OUTER} fill={`url(#${id('bg')})`} />
          <path d={SQ_OUTER} fill={`url(#${id('dome')})`} />
          <path d="M180 -20 L540 340 L432 448 L72 88 Z" fill={`url(#${id('prism')})`} filter={`url(#${id('blur-prism')})`} />
          <path d="M224 14 L500 290 L478 312 L202 36 Z" fill={`url(#${id('blade')})`} opacity="0.55" />
          <circle cx="332" cy="148" r="115" fill={`url(#${id('ruby-aura')})`} />
        </g>
        <path
          d="M78 176 V136 C78 118 92 104 110 104 H152 M360 104 H402 C420 104 434 118 434 136 V176 M434 336 V376 C434 394 420 408 402 408 H360 M152 408 H110 C92 408 78 394 78 376 V336"
          stroke={`url(#${id('bracket')})`}
          strokeWidth="13.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          opacity="0.88"
        />
        <g filter={`url(#${id('drop-vp')})`}>
          <rect x="118" y="160" width="276" height="192" rx="22" fill="#13161f" fillOpacity="0.62" />
          <rect x="118" y="160" width="276" height="192" rx="22" fill={`url(#${id('vp-fill')})`} />
          <g clipPath={`url(#${id('vp-clip')})`}>
            <path d="M108 152 L310 152 L192 360 L108 360 Z" fill={`url(#${id('vp-sheen')})`} />
            <rect x="332" y="160" width="62" height="192" fill={`url(#${id('vp-split')})`} />
          </g>
          <rect x="119.2" y="161.2" width="273.6" height="189.6" rx="20.8" stroke={`url(#${id('vp-rim')})`} strokeWidth="2.5" />
        </g>
        <g filter={`url(#${id('drop-play')})`}>
          <path d={PLAY_PRISM} fill={`url(#${id('play-fill')})`} stroke={`url(#${id('play-rim')})`} strokeWidth="1.5" />
        </g>
        <rect x="329" y="152" width="6" height="222" rx="3" fill="#ff4d52" filter={`url(#${id('blur-line')})`} opacity="0.62" />
        <rect x="329" y="150" width="6" height="224" rx="3" fill={`url(#${id('head-line')})`} />
        <path
          d="M316 136 C316 130 320 126 326 126 H338 C344 126 348 130 348 136 V149 C348 153 346 156 343 158 L334 164 C332.8 164.8 331.2 164.8 330 164 L321 158 C318 156 316 153 316 149 Z"
          fill={`url(#${id('head-cap')})`}
          stroke="#ffbab5"
          strokeOpacity="0.55"
          strokeWidth="1.4"
        />
        <path
          d="M138 144 C138 157 142 161 155 161 C142 161 138 165 138 178 C138 165 134 161 121 161 C134 161 138 157 138 144 Z"
          fill="#ffffff"
          opacity="0.95"
        />
        <path d={SQ_INNER} stroke={`url(#${id('rim')})`} strokeWidth="2.4" />
        <path d={SQ_OUTER} stroke="#000000" strokeOpacity="0.55" strokeWidth="1.5" />
      </svg>
    );
  }

  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={classes}
    >
      {/* Precision 16:9 viewfinder corner brackets */}
      <path
        d="M2.75 8.2V6A2.25 2.25 0 0 1 5 3.75H7.5M16.5 3.75H19A2.25 2.25 0 0 1 21.25 6V8.2M21.25 15.8V18A2.25 2.25 0 0 1 19 20.25H16.5M7.5 20.25H5A2.25 2.25 0 0 1 2.75 18V15.8"
        stroke="currentColor"
        strokeWidth="1.65"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Suspended 16:9 cinema frame */}
      <rect
        x="6"
        y="7.5"
        width="12"
        height="9"
        rx="1.8"
        stroke="currentColor"
        strokeWidth="1.35"
        opacity="0.52"
      />
      {/* Optical play prism */}
      <path
        d="M9.4 9.9L13.2 12L9.4 14.1V9.9Z"
        fill="currentColor"
      />
      {/* Signature FrameCraft crimson timeline playhead */}
      <path
        d="M15.4 6.8V17.4"
        stroke="var(--vc-locator, #e5484d)"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      <rect
        x="14.1"
        y="5.2"
        width="2.6"
        height="2.4"
        rx="0.8"
        fill="var(--vc-locator, #e5484d)"
      />
    </svg>
  );
}
