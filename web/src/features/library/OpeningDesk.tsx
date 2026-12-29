import { ArrowUpRight, ArrowUUpLeft } from '@phosphor-icons/react';
import { poster } from '../../assets/mist/index.ts';
import { DirectorNote } from '../../director/DirectorNote.tsx';
import { ordinal } from '../../director/ui.tsx';
import { timecode } from '../player/timeScale.ts';
import { mistNote, mistPosition, mistShots } from '../../../../shared/mist.ts';
import { Lead } from './ProjectLead.tsx';
import { mistFrames, mistSketches, ShotStrip, useShotPreview } from './ShotStrip.tsx';
import styles from './Library.module.css';

const frames = mistShots.map((shot, i) => ({ ...shot, image: mistFrames[i], sketch: mistSketches[i] }));
const coverIndex = frames.findIndex(shot => shot.start <= mistNote.time && mistNote.time < shot.end);

export function OpeningDesk({ onOpenSample, busy }: {
  onOpenSample: (poster?: string, shotId?: string) => void; busy: boolean;
}) {
  const selection = useShotPreview();
  const { selected, choose, index } = selection;
  const frame = index == null ? undefined : frames[index];
  const current = index ?? coverIndex;
  const subject = frames[current];
  const chosen = frames[selected ?? coverIndex];
  const note = { title: subject.title, index: current + 1,
    text: current === coverIndex ? mistNote.text : subject.description ?? '',
    time: timecode(mistPosition(subject.id), 24) };
  return (
    <Lead
      title="雾海来信" label={frame && ordinal(current) + ' ' + frame.title}
      meta={['动画短片', '4 镜', '00:09']}
      artwork={<img src={frame?.image ?? poster} alt="" draggable={false} className={frame ? styles.still : styles.poster} />}
      status={<b>内置示例</b>}
      note={<DirectorNote {...note} showcase sketch={subject.sketch} className={styles.note} />}
      actions={<>
        <button disabled={busy} className={styles.sample} title="创建独立示例副本，不覆盖原文件"
          onClick={() => onOpenSample(chosen.image, chosen.id)}>
          {busy ? '准备示例…' : '打开示例工程'}<ArrowUpRight weight="bold" />
        </button>
        {selected != null && <button className={styles.secondary} onClick={() => choose(undefined)}>
          <ArrowUUpLeft />返回海报
        </button>}
      </>}
    >
      <ShotStrip label="预览示例分镜" frames={frames} selection={selection} current={coverIndex} />
    </Lead>
  );
}
