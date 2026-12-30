import { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from 'react';
import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { X } from '@phosphor-icons/react';
import { BrandMark } from '../components/BrandMark.tsx';
import { DIALOG_EXIT_MS, DIALOG_EXIT_REDUCED_MS, prefersReducedMotion } from '../lib/motion.ts';
import { OverlayHostProvider } from '../ui/OverlayHost.tsx';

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

/** Unified FrameCraft 帧匠 geometric emblem. */
export function Mark({ size = 18 }: { size?: number }) {
  return <BrandMark size={size} className="dd-mark" />;
}

type IconProps = ButtonHTMLAttributes<HTMLButtonElement> & { title: string };
export function IconButton({ title, children, className = '', ...props }: IconProps) {
  return <button type="button" className={'dd-icon ' + className} title={title} aria-label={title} {...props}>
    {children}
  </button>;
}

function isOutsideRect(el: HTMLElement, x: number, y: number) {
  const rect = el.getBoundingClientRect();
  return x < rect.left || x > rect.right || y < rect.top || y > rect.bottom;
}

/** Keep keyboard focus and Escape local to the topmost native dialog with symmetric exit transition. */
export function Dialog({ title, subtitle, children, close, wide, busy, className }: {
  title: string; subtitle?: string; children: ReactNode; close: () => void; wide?: boolean; busy?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const backdropPressRef = useRef(false);
  const closeRef = useRef(close);
  closeRef.current = close;
  const closingRef = useRef(false);
  const timerRef = useRef<number | null>(null);
  const [closing, setClosing] = useState(false);
  const [hostEl, setHostEl] = useState<HTMLDialogElement | null>(null);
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
      ref={(node) => {
        ref.current = node;
        setHostEl(node);
      }}
      className={['dd-dialog', wide && 'wide', className].filter(Boolean).join(' ')}
      data-closing={closing ? 'true' : undefined}
      inert={closing || undefined}
      aria-labelledby={id}
      aria-describedby={subtitle ? id + '-subtitle' : undefined}
      onCancel={(event) => { event.preventDefault(); requestClose(); }}
      onPointerDown={(event) => {
        // A drag or a popup mounted during the press can also produce a click on the dialog.
        backdropPressRef.current = event.button === 0 && event.target === ref.current &&
          isOutsideRect(ref.current, event.clientX, event.clientY);
      }}
      onPointerCancel={() => { backdropPressRef.current = false; }}
      onClick={(event) => {
        const fromBackdrop = backdropPressRef.current;
        backdropPressRef.current = false;
        if (fromBackdrop && event.target === ref.current) requestClose();
      }}
    >
      <OverlayHostProvider container={hostEl}>
        <header>
          <div className="dd-dialog-head">
            <h2 id={id}>{title}</h2>
            {subtitle && <small id={id + '-subtitle'}>{subtitle}</small>}
          </div>
          <IconButton title="关闭" onClick={requestClose} disabled={busy}><X /></IconButton>
        </header>
        {children}
      </OverlayHostProvider>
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
