import { useEffect, useId, useRef } from 'react';
import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { X } from '@phosphor-icons/react';

/** Bespoke film-gate V brand emblem for VideoCut 试片室. */
export function Mark() {
  return <svg aria-hidden="true" width="24" height="22" viewBox="0 0 28 24" fill="none" className="dd-mark">
    <path d="M2 3.5h6.2L14 14.8 19.8 3.5H26L15.4 22.5h-2.8L2 3.5Z" fill="currentColor"/>
    <path d="M10.4 3.5h7.2L14 10.2 10.4 3.5Z" fill="currentColor" opacity=".32"/>
    <rect x="2.5" y="1" width="4" height="1.2" rx=".6" fill="currentColor" opacity=".45"/>
    <rect x="21.5" y="1" width="4" height="1.2" rx=".6" fill="currentColor" opacity=".45"/>
  </svg>;
}

type IconProps = ButtonHTMLAttributes<HTMLButtonElement> & { title: string };
export function IconButton({ title, children, className = '', ...props }: IconProps) {
  return <button type="button" className={'dd-icon ' + className} title={title} aria-label={title} {...props}>
    {children}
  </button>;
}

/** Keep keyboard focus and Escape local to the topmost native dialog. */
export function Dialog({ title, subtitle, children, close, wide, busy }: {
  title: string; subtitle?: string; children: ReactNode; close: () => void; wide?: boolean; busy?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog ref={ref} className={'dd-dialog' + (wide ? ' wide' : '')} aria-labelledby={id}
    onCancel={(event) => { event.preventDefault(); if (!busy) close(); }}>
    <header>
      <div className="dd-dialog-head">
        <h2 id={id}>{title}</h2>
        {subtitle && <small>{subtitle}</small>}
      </div>
      <IconButton title="关闭" onClick={close} disabled={busy}><X /></IconButton>
    </header>
    {children}
  </dialog>;
}

export const ordinal = (number: number) => String(number + 1).padStart(2, '0');

export function time(seconds: number) {
  const ticks = Math.round(seconds * 100);
  return [Math.floor(ticks / 6000), Math.floor(ticks / 100) % 60].map(n => String(n).padStart(2, '0')).join(':')
    + '.' + String(ticks % 100).padStart(2, '0');
}

export function frameOf(seconds: number, fps = 30) {
  return 'F' + String(Math.max(0, Math.round(seconds * fps))).padStart(3, '0');
}

export const when = (date: string | number) => new Date(date).toLocaleString('zh-CN', {
  month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
});

/** Atmospheric screening-room optical aperture artwork for empty library foyer. */
export function ScreeningRoomArt() {
  const id = useId();
  return <svg className="dd-screening-art" viewBox="0 0 960 360" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <defs>
      <radialGradient id={id + 'beam'} cx="78%" cy="18%" r="76%">
        <stop offset="0%" stopColor="#E5A952" stopOpacity=".24"/>
        <stop offset="34%" stopColor="#C98A3A" stopOpacity=".09"/>
        <stop offset="72%" stopColor="#2A3E52" stopOpacity=".05"/>
        <stop offset="100%" stopColor="#090A0D" stopOpacity="0"/>
      </radialGradient>
      <radialGradient id={id + 'cool'} cx="16%" cy="94%" r="68%">
        <stop offset="0%" stopColor="#5CA8E8" stopOpacity=".14"/>
        <stop offset="60%" stopColor="#1B2836" stopOpacity=".04"/>
        <stop offset="100%" stopColor="#090A0D" stopOpacity="0"/>
      </radialGradient>
      <linearGradient id={id + 'cone'} x1="1" y1="0" x2="0.15" y2="1">
        <stop offset="0%" stopColor="#F2C278" stopOpacity=".18"/>
        <stop offset="55%" stopColor="#E5A952" stopOpacity=".04"/>
        <stop offset="100%" stopColor="#E5A952" stopOpacity="0"/>
      </linearGradient>
      <linearGradient id={id + 'fade'} x1="0" y1="0" x2="0.65" y2="0">
        <stop offset="0%" stopColor="#0D0F13" stopOpacity=".96"/>
        <stop offset="55%" stopColor="#0D0F13" stopOpacity=".68"/>
        <stop offset="100%" stopColor="#0D0F13" stopOpacity="0"/>
      </linearGradient>
    </defs>
    <rect width="960" height="360" fill="#0B0C10"/>
    <rect width="960" height="360" fill={'url(#' + id + 'beam)'}/>
    <rect width="960" height="360" fill={'url(#' + id + 'cool)'}/>
    {/* Optical projector cone */}
    <polygon points="880,-10 960,120 420,360 180,360" fill={'url(#' + id + 'cone)'}/>
    {/* Precision cinema aspect gate & viewfinder frame */}
    <g stroke="#FFFFFF" strokeOpacity=".07" strokeWidth="1" fill="none">
      <rect x="478" y="42" width="424" height="238" rx="2"/>
      <rect x="498" y="64" width="384" height="194" rx="1" strokeDasharray="3 5" strokeOpacity=".06"/>
      <line x1="690" y1="42" x2="690" y2="280" strokeOpacity=".04"/>
      <line x1="478" y1="161" x2="902" y2="161" strokeOpacity=".04"/>
    </g>
    {/* Subtle aperture rings */}
    <g stroke="#E5A952" fill="none">
      <circle cx="690" cy="161" r="78" strokeOpacity=".12" strokeWidth="1"/>
      <circle cx="690" cy="161" r="46" strokeOpacity=".18" strokeWidth="1" strokeDasharray="2 4"/>
      <circle cx="690" cy="161" r="14" strokeOpacity=".34" strokeWidth="1.2"/>
      <circle cx="690" cy="161" r="3" fill="#E5A952" fillOpacity=".65" stroke="none"/>
    </g>
    {/* Corner viewfinder reticles */}
    <g stroke="#E5A952" strokeOpacity=".42" strokeWidth="1.4" fill="none">
      <path d="M478 58V42h16M886 42h16v16M478 264v16h16M902 264v16h-16"/>
    </g>
    {/* Minimal filmstrip timecode ticks at bottom right */}
    <g fill="#FFFFFF" fillOpacity=".12">
      {Array.from({ length: 24 }, (_, i) => (
        <rect key={i} x={486 + i * 17.5} y={i % 4 === 0 ? 298 : 303} width="1.2" height={i % 4 === 0 ? 11 : 6}/>
      ))}
    </g>
    <rect x="642" y="295" width="2" height="18" fill="#E5A952" fillOpacity=".7"/>
    {/* Left text readability scrim */}
    <rect width="960" height="360" fill={'url(#' + id + 'fade)'}/>
  </svg>;
}

/** Alias kept for any external reference. */
export const Grove = ScreeningRoomArt;
