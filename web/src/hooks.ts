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
  kind: 'info' | 'error';
}

/** 右上角的短提示，info 3 秒、error 6 秒后消失 */
export function useToasts() {
  const [items, setItems] = useState<Toast[]>([]);
  const seq = useRef(0);
  const push = useCallback((text: string, kind: Toast['kind'] = 'info') => {
    const id = ++seq.current;
    setItems((list) => [...list.slice(-4), { id, text, kind }]);
    window.setTimeout(() => setItems((list) => list.filter((t) => t.id !== id)), kind === 'error' ? 6000 : 3000);
  }, []);
  const dismiss = useCallback((id: number) => setItems((list) => list.filter((t) => t.id !== id)), []);
  return { items, push, dismiss };
}

export function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
