import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import type { PlaybackEngine } from './engine/PlaybackEngine.ts';

/** 跟随引擎的节流通知（约 10 次/秒，状态变化时立即）重新渲染 */
export function useEngineTick(engine: PlaybackEngine): void {
  const [, force] = useReducer((x: number) => x + 1, 0);
  useEffect(() => engine.onSlow(force), [engine]);
}

export interface Toast {
  id: number;
  text: string;
  /** notice：AI 标为已改之类需要注意的提示，停留更久，可以点击 */
  kind: 'info' | 'error' | 'notice';
  /** 点击时执行（之后提示消失） */
  onClick?: () => void;
}

export type ToastFn = (text: string, kind?: Toast['kind'], onClick?: () => void) => void;

const TOAST_MS: Record<Toast['kind'], number> = { info: 3000, error: 6000, notice: 15000 };

/** 右上角的提示：info 3 秒、error 6 秒、notice 15 秒后消失 */
export function useToasts() {
  const [items, setItems] = useState<Toast[]>([]);
  const seq = useRef(0);
  const push = useCallback<ToastFn>((text, kind = 'info', onClick) => {
    const id = ++seq.current;
    setItems((list) => [...list.slice(-4), { id, text, kind, ...(onClick ? { onClick } : {}) }]);
    window.setTimeout(() => setItems((list) => list.filter((t) => t.id !== id)), TOAST_MS[kind]);
  }, []);
  const dismiss = useCallback((id: number) => setItems((list) => list.filter((t) => t.id !== id)), []);
  return { items, push, dismiss };
}

export function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
