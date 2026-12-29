import { useState, type ReactNode } from 'react';
import { Check } from '@phosphor-icons/react';
import type { Shot } from '../../../../shared/desktop.ts';
import { shot1, shot2, shot3, shot4 } from '../../assets/mist/index.ts';
import { ordinal, time } from '../../director/ui.tsx';
import styles from './Library.module.css';

export const mistFrames = [shot1, shot2, shot3, shot4];
export const mistSketches = ['sea', 'letter', 'profile', 'tower'] as const;

export function useShotPreview() {
  const [selected, choose] = useState<number>();
  const [hovered, preview] = useState<number>();
  const leave = (i: number) => preview(active => active === i ? undefined : active);
  return { selected, choose, index: hovered ?? selected, preview, leave };
}

export function ShotImage({ src, className, children }: { src?: string; className?: string; children: ReactNode }) {
  const [failed, setFailed] = useState<string>();
  if (!src || failed === src) return children;
  return <img className={className} src={src} alt="" draggable={false} loading="lazy" onError={() => setFailed(src)} />;
}

export function ShotStrip({ label, frames, selection, current }: {
  label: string; frames: Shot[]; selection: ReturnType<typeof useShotPreview>; current: number;
}) {
  const { preview, leave, choose, selected } = selection;
  return (
    <div className={styles.strip} role="group" aria-label={label}>
      {frames.map((item, i) => (
        <button key={item.id} className={styles.frame} aria-pressed={(selected ?? current) === i}
          title={item.title + ' · ' + time(item.start).slice(0, -3) + ' – ' + time(item.end).slice(0, -3)}
          onPointerEnter={() => preview(i)} onPointerLeave={() => leave(i)}
          onFocus={() => preview(i)} onBlur={() => leave(i)} onClick={() => choose(i)}>
          <ShotImage src={item.image}><time>{time(item.start).slice(0, -3)}</time></ShotImage>
          <strong>{ordinal(i)} {item.title}</strong>
          {(selected ?? current) === i && <Check weight="bold" />}
        </button>
      ))}
    </div>
  );
}
