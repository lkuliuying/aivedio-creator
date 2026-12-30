import { ArrowUpRight, MapPin } from '@phosphor-icons/react';
import styles from '../features/notebook/DirectorNote.module.css';

type Props = {
  title: string;
  index: number;
  text: string;
  time?: string;
  scale?: string;
  label?: string;
  jumpable?: boolean;
};

export function DirectorNote({ title, index, text, time, scale, label, jumpable }: Props) {
  return (
    <span className={styles.note}>
      <span className={styles.heading}>
        {jumpable && <MapPin size={12} weight="fill" aria-hidden="true" />}
        {index > 0 && <span className={styles.number}>{String(index).padStart(2, '0')}</span>}
        <b title={title}>{title}</b>
        {(scale || label) && <span className={styles.detail} title={label}>· {scale || label}</span>}
        {time && <span className={styles.clock}>{time}</span>}
        {jumpable && <ArrowUpRight className={styles.jump} size={12} aria-hidden="true" />}
      </span>
      <span className={styles.quote} title={text}>{text}</span>
    </span>
  );
}
