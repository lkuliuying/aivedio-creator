import { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from 'react';
import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { X } from '@phosphor-icons/react';
import { DIALOG_EXIT_MS, DIALOG_EXIT_REDUCED_MS, prefersReducedMotion } from '../lib/motion.ts';

const DialogCloseContext = createContext<(() => void) | null>(null);

/** Footer button that triggers the enclosing Dialog's symmetric exit transition. */
export function DialogCloseButton({ onClick, type = 'button', ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  const requestClose = useContext(DialogCloseContext);
  return <button
    type={type}
    onClick={(event) => {
      onClick?.(event);
      if (!event.defaultPrevented) requestClose?.();
    }}
    {...props}
  />;
}

/** Monochrome geometric film-gate mark for VideoCut 试片室. */
export function Mark() {
  return <svg aria-hidden="true" width="18" height="16" viewBox="0 0 24 20" fill="none" className="dd-mark">
    <path d="M2 3h4.8L12 13.4 17.2 3H22L13.3 18.5h-2.6L2 3Z" fill="currentColor"/>
    <rect x="2" y="1" width="3.5" height="1.2" fill="currentColor" opacity=".45"/>
    <rect x="18.5" y="1" width="3.5" height="1.2" fill="currentColor" opacity=".45"/>
  </svg>;
}

type IconProps = ButtonHTMLAttributes<HTMLButtonElement> & { title: string };
export function IconButton({ title, children, className = '', ...props }: IconProps) {
  return <button type="button" className={'dd-icon ' + className} title={title} aria-label={title} {...props}>
    {children}
  </button>;
}

/** Keep keyboard focus and Escape local to the topmost native dialog with symmetric exit transition. */
export function Dialog({ title, subtitle, children, close, wide, busy }: {
  title: string; subtitle?: string; children: ReactNode; close: () => void; wide?: boolean; busy?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const closeRef = useRef(close);
  closeRef.current = close;
  const closingRef = useRef(false);
  const timerRef = useRef<number | null>(null);
  const [closing, setClosing] = useState(false);
  const id = useId();

  const requestClose = useCallback(() => {
    if (busy || closingRef.current) return;
    closingRef.current = true;
    setClosing(true);
    const wait = prefersReducedMotion() ? DIALOG_EXIT_REDUCED_MS : DIALOG_EXIT_MS;
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      closeRef.current();
    }, wait);
  }, [busy]);

  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      if (dialog.open) dialog.close();
    };
  }, []);

  return <DialogCloseContext.Provider value={requestClose}>
    <dialog
      ref={ref}
      className={'dd-dialog' + (wide ? ' wide' : '')}
      data-closing={closing ? 'true' : undefined}
      inert={closing || undefined}
      aria-labelledby={id}
      onCancel={(event) => { event.preventDefault(); requestClose(); }}
      onClick={(event) => { if (event.target === ref.current) requestClose(); }}
    >
      <header>
        <div className="dd-dialog-head">
          <h2 id={id}>{title}</h2>
          {subtitle && <small>{subtitle}</small>}
        </div>
        <IconButton title="关闭" onClick={requestClose} disabled={busy}><X /></IconButton>
      </header>
      {children}
    </dialog>
  </DialogCloseContext.Provider>;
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
