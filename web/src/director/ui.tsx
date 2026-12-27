import { useEffect, useId, useRef } from 'react';
import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { X } from '@phosphor-icons/react';

export function Mark() {
  return <svg aria-hidden="true" width="27" height="23" viewBox="0 0 24 20" fill="currentColor" className="dd-mark">
    <path d="M0 1h6l6 11L18 1h6L12 20z"/><path opacity=".55" d="M8 1h6l-3 6z"/>
  </svg>;
}

type IconProps = ButtonHTMLAttributes<HTMLButtonElement> & {title: string};
export function IconButton({ title, children, className = '', ...props }: IconProps) {
  return <button type="button" className={'dd-icon ' + className} title={title} aria-label={title} {...props}>
    {children}
  </button>;
}

/** Keep keyboard focus and Escape local to the topmost native dialog. */
export function Dialog({ title, children, close, wide, busy }: {
  title: string; children: ReactNode; close: () => void; wide?: boolean; busy?: boolean;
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
    <header><h2 id={id}>{title}</h2><IconButton title="关闭" onClick={close} disabled={busy}><X /></IconButton></header>
    {children}
  </dialog>;
}

export const ordinal = (number: number) => String(number + 1).padStart(2, '0');
export function time(seconds: number) {
  const ticks = Math.round(seconds * 100);
  return [Math.floor(ticks / 6000), Math.floor(ticks / 100) % 60].map(n => String(n).padStart(2, '0')).join(':')
    + '.' + String(ticks % 100).padStart(2, '0');
}
export const when = (date: string | number) => new Date(date).toLocaleString('zh-CN', {
  month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
});

/** The lobby illustration is separate from project thumbnails, which always identify real media. */
export function Grove() {
  const id = useId();
  return <svg className="dd-grove" viewBox="0 0 940 300" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <defs>
      <linearGradient id={id + 'sky'} x2=".24" y2="1">
        <stop stopColor="#375559"/><stop offset=".62" stopColor="#a5b99c"/><stop offset="1" stopColor="#e4b46f"/>
      </linearGradient>
      <radialGradient id={id + 'sun'}>
        <stop stopColor="#fff6ce"/><stop offset=".42" stopColor="#ffd991" stopOpacity=".78"/>
        <stop offset="1" stopColor="#ffd893" stopOpacity="0"/>
      </radialGradient>
      <linearGradient id={id + 'night'}>
        <stop stopColor="#111e25"/><stop offset=".38" stopColor="#162128" stopOpacity=".81"/>
        <stop offset=".76" stopColor="#101d20" stopOpacity="0"/>
      </linearGradient>
      <g id={id + 'tree'}>
        <path d="M-2 0h4v-90h-4z M0-162l-15 40 8-4-14 25 11-4-18 31 15-6-23 33 21-6-29 34 37-9L0-32l38 14-18-22 16 3-21-29 12 5-15-28 10 3-13-25 8 3z"/>
      </g>
    </defs>
    <path fill={'url(#'+id+'sky)'} d="M0 0h940v300H0z"/>
    <circle cx="671" cy="105" r="173" fill={'url(#'+id+'sun)'}/>
    <circle cx="671" cy="105" r="30" fill="#fff5cc"/>
    <path d="M0 140 335 52 432 109 493 77 638 154 739 102 761 112 848 44 940 93V300H0Z" fill="#678b7c" opacity=".55"/>
    <path d="M0 198 340 135 460 87 625 171 762 130 812 140 940 54V300H0Z" fill="#44706a" opacity=".65"/>
    <path d="M0 156Q407 125 644 180Q721 117 940 133V300H0Z" fill="#375853"/>
    {Array.from({length: 46}, (_, i) => <use key={i} href={'#'+id+'tree'} fill="#315953"
      transform={'translate(' + (300+i*15) + ' ' + (177 - Math.abs(i-23)*1.4) + ') scale(' + (.08+(i*11%23)/110) + ')'} />)}
    <path fill="#9da484" d="M339 174H845L940 300H0Z"/>
    <path fill="#fed796" opacity=".72" d="M632 174h69l-31 4 29 5-48 3 36 3-11 4 45 4-93 7 41 6-89 9 18-8 44-8-4-4 31-4-38-3 20-5-19-3 38-3z"/>
    <path d="M0 136Q334 96 625 213L479 300H0Z" fill="#294745"/>
    <path d="M940 113 732 192 772 193 654 228 940 300Z" fill="#223e3c"/>
    {Array.from({length: 20}, (_, i) => <use key={i} href={'#'+id+'tree'} fill="#203f3e"
      transform={'translate(' + (i<11 ? 349+i*23 : 754+(i-11)*25) + ' ' + (190+(i*7%39)) + ') scale(' + (.27+(i*13%23)/32) + ')'} />)}
    <path d="M0 162Q415 155 586 241Q693 198 940 187V300H0Z" fill="#182f31"/>
    <path fill="#f7bf71" d="M708 220l2-12h30l2 16z"/><path fill="#2a3331" d="m701 209 13-14h24l12 14h-32l-5-5-5 5zm9 5h6v10h-6zm14-5h3v15h-3zm8 0h3v15h-3z"/>
    <path d="M0 218Q438 174 633 255Q713 206 940 224V300H0Z" fill="#102226"/>
    <use href={'#'+id+'tree'} fill="#0b1c20" transform="translate(433 280) scale(1.8 2.1)"/>
    <use href={'#'+id+'tree'} fill="#0b1c20" transform="translate(878 270) scale(2.3 1.97)"/>
    <path fill={'url(#'+id+'night)'} d="M0 0h940v300H0z"/>
  </svg>;
}
