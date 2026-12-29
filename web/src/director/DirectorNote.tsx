import { PushPin } from '@phosphor-icons/react';
import { scene, tower } from '../assets/mist';
import sea from '../assets/mist/sea.webp';
import letter from '../assets/mist/letter.webp';
import profile from '../assets/mist/profile.webp';
import styles from '../features/notebook/DirectorNote.module.css';

const sketches = { tower, scene, sea, letter, profile };

type Props = {
  title: string;
  index: number;
  text: string;
  time?: string;
  sketch?: keyof typeof sketches;
  showcase?: boolean;
  compact?: boolean;
  label?: string;
  className?: string;
};

export function DirectorNote({ title, index, text, time, sketch, showcase, compact, label = '导演手记', className = '' }: Props) {
  return (
    <span className={`${styles.note} ${className}`} data-showcase={showcase || undefined} data-compact={compact || undefined}>
      <span className={styles.meta}>
        <PushPin size={16} weight="fill" />
        {label}
        {time && <span className={styles.clock}>{time}</span>}
      </span>
      <span className={styles.heading}>
        {index > 0 && <span className={styles.number}>{String(index).padStart(2, '0')}</span>}
        <b title={title}>{title}</b>
        <svg viewBox="0 0 52 29" aria-hidden="true">
          <path d="M2 23L14 6M13 23L25 6M24 23L36 6M35 23L47 6" stroke="currentColor" strokeWidth="5" />
        </svg>
      </span>
      <span className={styles.quote} title={text}>{text}</span>
      {sketch && <img className={styles.sketch} src={sketches[sketch]} alt="" draggable="false" />}
    </span>
  );
}
