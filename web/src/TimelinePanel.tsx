// 底部：播放控制条 + 时间轴画布。
import { useEffect, useRef } from 'react';
import type { Annotation } from '../../shared/annotation.ts';
import type { TimelineData } from '../../shared/timeline.ts';
import type { PlaybackEngine } from './engine/PlaybackEngine.ts';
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
        <button className="play" onClick={() => engine.toggle()} title="播放 / 暂停（空格）">
          {engine.isPlaying ? '❚❚' : '▶'}
        </button>
        <span className="mono timecode">
          {fmtTime(engine.time)} <span className="muted">/ {fmtTime(engine.duration)}</span>
        </span>
        <span className="mono muted small">第 {engine.frame} 帧</span>
        <button onClick={() => engine.setMuted(!engine.isMuted)} title="静音（M）">
          {engine.isMuted ? '已静音' : '声音'}
        </button>
        <input
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={engine.currentVolume}
          onChange={(e) => engine.setVolume(Number(e.target.value))}
          title="音量"
        />
        {loop && (
          <span className="loop-chip">
            循环 {fmtTime(loop.start)}–{fmtTime(loop.end)}
            <button onClick={() => engine.clearLoop()} title="取消循环（\）">✕</button>
          </span>
        )}
        <span className="spacer" />
        <span className="muted small">刻度：拖动搓画面，Shift+拖动选区间 · Ctrl+滚轮缩放</span>
        <button onClick={() => viewRef.current?.fitAll()}>显示全片</button>
      </div>
      <canvas ref={canvasRef} className="tl-canvas" />
    </footer>
  );
}
