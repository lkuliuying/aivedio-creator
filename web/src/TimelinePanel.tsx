// 底部：播放控制条 + 多轨时间轴画布。
import { useEffect, useRef } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Pause, Play, Repeat, SkipBack, SkipForward, SpeakerHigh, SpeakerSlash } from '@phosphor-icons/react';
import type { Annotation } from '../../shared/annotation.ts';
import type { TimelineData } from '../../shared/timeline.ts';
import type { PlaybackEngine } from './engine/PlaybackEngine.ts';
import { INLINE_REVEAL_VARIANTS } from './lib/motion.ts';
import { fmtTime } from './lib/time.ts';
import { TimelineView } from './timeline/TimelineView.ts';

interface Props {
  engine: PlaybackEngine;
  timeline: TimelineData;
  annotations: Annotation[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}

export function TimelinePanel({ engine, timeline, annotations, selectedId, onSelect }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const viewRef = useRef<TimelineView | null>(null);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const snap = (t: number) => Math.round(t * engine.fps) / engine.fps;
    const tv = new TimelineView(canvas, {
      seek: (t) => engine.seek(t),
      scrubStart: () => engine.pause(),
      scrubEnd: () => {},
      setLoop: (r) => (r ? engine.setLoop(snap(r.start), snap(r.end)) : engine.clearLoop()),
      selectAnnotation: (id) => onSelectRef.current(id),
      sectionClick: (s, double) => (double ? engine.setLoop(s.start, s.end) : engine.seek(s.start)),
    });
    tv.setTimeline(timeline);
    tv.setTime(engine.time, false);
    viewRef.current = tv;
    const off = engine.onFrame((t) => tv.setTime(t, engine.isPlaying));
    return () => {
      off();
      tv.dispose();
      viewRef.current = null;
    };
  }, [engine, timeline]);

  useEffect(() => {
    viewRef.current?.setAnnotations(annotations, selectedId);
  }, [engine, timeline, annotations, selectedId]);

  const loop = engine.loopRange;
  useEffect(() => {
    viewRef.current?.setLoop(loop);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, timeline, loop?.start, loop?.end]);

  return (
    <footer className="timeline-panel">
      <div className="transport">
        <button className="icon-btn" onClick={() => engine.step(-1)} title="上一帧 (,)" aria-label="上一帧">
          <SkipBack size={14} />
        </button>
        <button className="primary" onClick={() => engine.toggle()} title="播放 / 暂停（空格）">
          <span className="label-stack">
            <span data-hidden={engine.isPlaying ? 'true' : 'false'}>
              <Play size={14} weight="fill" />播放
            </span>
            <span data-hidden={engine.isPlaying ? 'false' : 'true'}>
              <Pause size={14} weight="fill" />暂停
            </span>
          </span>
        </button>
        <button className="icon-btn" onClick={() => engine.step(1)} title="下一帧 (.)" aria-label="下一帧">
          <SkipForward size={14} />
        </button>
        <span className="mono timecode">
          {fmtTime(engine.time)}{' '}
          <span className="subtle">/ {fmtTime(engine.duration)} · F{String(engine.frame).padStart(3, '0')}</span>
        </span>
        <button
          className="ghost icon-btn"
          onClick={() => engine.setMuted(!engine.isMuted)}
          title={engine.isMuted ? '取消静音（M）' : '静音（M）'}
          aria-label={engine.isMuted ? '取消静音' : '静音'}
        >
          {engine.isMuted ? <SpeakerSlash size={14} /> : <SpeakerHigh size={14} />}
        </button>
        <input
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={engine.currentVolume}
          onChange={(e) => engine.setVolume(Number(e.target.value))}
          title="音量"
          aria-label="音量"
        />
        <AnimatePresence initial={false}>
          {loop && (
            <motion.span
              key="loop-chip"
              className="loop-chip"
              variants={INLINE_REVEAL_VARIANTS}
              initial="hidden"
              animate="visible"
              exit="exit"
            >
              <Repeat size={12} />
              {fmtTime(loop.start)}–{fmtTime(loop.end)}
              <button onClick={() => engine.clearLoop()} title="取消循环（\）" aria-label="取消循环">×</button>
            </motion.span>
          )}
        </AnimatePresence>
        <span className="spacer" />
        <span className="subtle small">Shift+拖动设循环 · Ctrl+滚轮缩放</span>
        <button className="ghost" onClick={() => viewRef.current?.fitAll()}>显示全片</button>
      </div>
      <canvas ref={canvasRef} className="tl-canvas" />
    </footer>
  );
}
