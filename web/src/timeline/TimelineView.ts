// 时间轴（设计稿 3.4）：纯 TypeScript + canvas，不进 React 状态。
// 轨道：刻度、段落、波形加节拍线、歌词、批注。
import type { Annotation, AnnotationStatus } from '../../../shared/annotation.ts';
import type { Section, TimelineData } from '../../../shared/timeline.ts';
import { clamp, denseEnough, fmtTime, thinTimes } from '../lib/time.ts';

export interface TimelineCallbacks {
  /** 跳到时间 t；scrub 为真表示正在搓画面（按住拖动） */
  seek(t: number, scrub: boolean): void;
  scrubStart(): void;
  scrubEnd(): void;
  setLoop(range: { start: number; end: number } | null): void;
  selectAnnotation(id: string): void;
  sectionClick(s: Section, double: boolean): void;
}

export const STATUS_COLORS: Record<AnnotationStatus, string> = {
  open: '#e5a93c',
  fixed: '#4c8bf5',
  returned: '#de5c5c',
  accepted: '#3ea87c',
  dismissed: '#6e737f',
};

const SECTION_COLORS = ['#262d3d', '#2b2838', '#23332f', '#342d24', '#33262d', '#243138'];

const ROW = {
  ruler: { y: 0, h: 22 },
  sections: { y: 24, h: 22 },
  wave: { y: 48, h: 54 },
  cues: { y: 104, h: 22 },
  anns: { y: 128, h: 22 },
};
export const TIMELINE_HEIGHT = 152;
const EDGE_PX = 6;
const MIN_BEAT_PX = 4;

type Drag =
  | { kind: 'scrub' }
  | { kind: 'range'; anchor: number }
  | { kind: 'loopEdge'; fixed: number }
  | null;

export class TimelineView {
  private canvas: HTMLCanvasElement;
  private g: CanvasRenderingContext2D;
  private cb: TimelineCallbacks;
  private ro: ResizeObserver;
  private width = 0;
  private dpr = 1;

  private timeline: TimelineData | null = null;
  private annotations: Annotation[] = [];
  private selectedId: string | null = null;
  private loop: { start: number; end: number } | null = null;
  private t = 0;
  private duration = 1;
  private following = true;

  private viewStart = 0;
  private viewEnd = 1;
  private drag: Drag = null;
  private pending = false;
  private rafId: number | null = null;

  constructor(canvas: HTMLCanvasElement, cb: TimelineCallbacks) {
    this.canvas = canvas;
    const g = canvas.getContext('2d');
    if (!g) throw new Error('无法创建时间轴画布');
    this.g = g;
    this.cb = cb;
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(canvas);
    canvas.addEventListener('pointerdown', this.onDown);
    canvas.addEventListener('pointermove', this.onMove);
    canvas.addEventListener('pointerup', this.onUp);
    canvas.addEventListener('pointercancel', this.onUp);
    canvas.addEventListener('wheel', this.onWheel, { passive: false });
    this.resize();
  }

  dispose(): void {
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    this.rafId = null;
    this.pending = false;
    this.ro.disconnect();
    this.canvas.removeEventListener('pointerdown', this.onDown);
    this.canvas.removeEventListener('pointermove', this.onMove);
    this.canvas.removeEventListener('pointerup', this.onUp);
    this.canvas.removeEventListener('pointercancel', this.onUp);
    this.canvas.removeEventListener('wheel', this.onWheel);
  }

  // ---------- 数据 ----------

  setTimeline(tl: TimelineData): void {
    this.timeline = tl;
    this.duration = Math.max(tl.duration, 0.001);
    this.viewStart = 0;
    this.viewEnd = this.duration;
    this.requestDraw();
  }

  setAnnotations(list: Annotation[], selectedId: string | null): void {
    this.annotations = list;
    this.selectedId = selectedId;
    this.requestDraw();
  }

  setLoop(loop: { start: number; end: number } | null): void {
    this.loop = loop;
    this.requestDraw();
  }

  /** 播放中播放头走出视野时自动翻页 */
  setTime(t: number, playing: boolean): void {
    this.t = t;
    const span = this.viewEnd - this.viewStart;
    if (playing && this.following && span < this.duration && (t > this.viewEnd || t < this.viewStart)) {
      this.viewStart = clamp(t - span * 0.1, 0, this.duration - span);
      this.viewEnd = this.viewStart + span;
    }
    this.requestDraw();
  }

  /** 显示全片 */
  fitAll(): void {
    this.viewStart = 0;
    this.viewEnd = this.duration;
    this.requestDraw();
  }

  // ---------- 坐标 ----------

  private get pxPerSec(): number {
    return this.width / Math.max(1e-6, this.viewEnd - this.viewStart);
  }
  private xOf(t: number): number {
    return (t - this.viewStart) * this.pxPerSec;
  }
  private tOf(x: number): number {
    return clamp(this.viewStart + x / this.pxPerSec, 0, this.duration);
  }

  private resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    this.dpr = window.devicePixelRatio || 1;
    this.width = Math.max(1, rect.width);
    this.canvas.width = Math.round(rect.width * this.dpr);
    this.canvas.height = Math.round(TIMELINE_HEIGHT * this.dpr);
    this.draw();
  }

  private requestDraw(): void {
    if (this.pending) return;
    this.pending = true;
    this.rafId = requestAnimationFrame(() => {
      this.rafId = null;
      this.pending = false;
      this.draw();
    });
  }

  // ---------- 绘制 ----------

  private draw(): void {
    const g = this.g;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.clearRect(0, 0, this.width, TIMELINE_HEIGHT);
    g.font = '11px system-ui, "Microsoft YaHei UI", sans-serif';
    g.textBaseline = 'middle';

    for (const r of [ROW.sections, ROW.wave, ROW.cues, ROW.anns]) {
      g.fillStyle = '#181a1f';
      g.fillRect(0, r.y, this.width, r.h);
    }
    const tl = this.timeline;
    if (tl) {
      this.drawRuler();
      this.drawSections(tl);
      this.drawWave(tl);
      this.drawCues(tl);
    }
    this.drawAnnotations();
    this.drawLoop();
    this.drawPlayhead();
  }

  private drawRuler(): void {
    const g = this.g;
    const steps = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120];
    const step = steps.find((s) => s * this.pxPerSec >= 70) ?? 300;
    const first = Math.ceil(this.viewStart / step) * step;
    g.strokeStyle = '#3a3e4a';
    g.fillStyle = '#8a8fa0';
    g.beginPath();
    for (let t = first; t <= this.viewEnd + 1e-9; t += step) {
      const x = Math.round(this.xOf(t)) + 0.5;
      g.moveTo(x, ROW.ruler.h - 8);
      g.lineTo(x, ROW.ruler.h);
      g.fillText(fmtTime(t).replace(/\.00$/, ''), x + 3, 9);
    }
    g.stroke();
  }

  private drawSections(tl: TimelineData): void {
    const g = this.g;
    const r = ROW.sections;
    tl.sections.forEach((s, i) => {
      const x0 = this.xOf(s.start), x1 = this.xOf(s.end);
      if (x1 < 0 || x0 > this.width) return;
      g.fillStyle = SECTION_COLORS[i % SECTION_COLORS.length];
      g.fillRect(x0, r.y, Math.max(1, x1 - x0 - 1), r.h);
      this.clippedText(s.label, x0 + 4, r.y + r.h / 2, x1 - x0 - 8, '#e4e6ee');
    });
  }

  private drawWave(tl: TimelineData): void {
    const g = this.g;
    const r = ROW.wave;
    const mid = r.y + r.h / 2;
    const env = tl.envelope;
    if (env && env.values.length) {
      const w = Math.ceil(this.width);
      const pxNow = this.xOf(this.t);
      for (let x = 0; x < w; x++) {
        const t0 = this.tOf(x), t1 = this.tOf(x + 1);
        const i0 = Math.floor((t0 - tl.audioSpan.start) * env.rate);
        const i1 = Math.max(i0 + 1, Math.ceil((t1 - tl.audioSpan.start) * env.rate));
        let peak = 0;
        for (let i = Math.max(0, i0); i < Math.min(env.values.length, i1); i++) if (env.values[i] > peak) peak = env.values[i];
        if (peak <= 0) continue;
        const h = Math.max(1, peak * (r.h - 6));
        g.fillStyle = x <= pxNow ? '#4c8bf5' : '#3a404d';
        g.fillRect(x, mid - h / 2, 1, h);
      }
    }
    // 节拍线：按缩放抽稀
    const pps = this.pxPerSec;
    const visible = (arr: readonly number[] | undefined) => (arr ?? []).filter((t) => t >= this.viewStart && t <= this.viewEnd);
    const beats = visible(tl.beats);
    const downs = visible(tl.downbeats);
    const accents = visible(tl.accents);
    let lines: number[];
    let strong: Set<number> = new Set();
    if (denseEnough(beats, pps, MIN_BEAT_PX)) {
      lines = beats;
      strong = new Set(downs);
    } else if (downs.length && denseEnough(downs, pps, MIN_BEAT_PX)) {
      lines = downs;
    } else if (accents.length && denseEnough(accents, pps, MIN_BEAT_PX)) {
      lines = accents;
    } else {
      lines = thinTimes(downs.length ? downs : accents.length ? accents : beats, pps, MIN_BEAT_PX * 2);
    }
    for (const t of lines) {
      const x = Math.round(this.xOf(t)) + 0.5;
      g.strokeStyle = strong.has(t) ? 'rgba(240,200,96,0.55)' : 'rgba(200,205,220,0.18)';
      g.beginPath();
      g.moveTo(x, r.y);
      g.lineTo(x, r.y + r.h);
      g.stroke();
    }
  }

  private drawCues(tl: TimelineData): void {
    const g = this.g;
    const r = ROW.cues;
    for (const c of tl.cues) {
      const x0 = this.xOf(c.start), x1 = this.xOf(c.end);
      if (x1 < 0 || x0 > this.width) continue;
      const color = (c.speaker && tl.speakers?.[c.speaker]?.color) || '#8a8fa0';
      g.fillStyle = color + '55';
      g.fillRect(x0, r.y + 2, Math.max(1, x1 - x0 - 1), r.h - 4);
      g.fillStyle = color;
      g.fillRect(x0, r.y + 2, 2, r.h - 4);
      this.clippedText(c.text, x0 + 5, r.y + r.h / 2, x1 - x0 - 8, '#e4e6ee');
    }
  }

  private drawAnnotations(): void {
    const g = this.g;
    const r = ROW.anns;
    for (const a of this.annotations) {
      const color = STATUS_COLORS[a.status];
      const sel = a.id === this.selectedId;
      const x0 = this.xOf(a.time.start);
      if (a.time.end !== undefined) {
        const x1 = this.xOf(a.time.end);
        if (x1 < -5 || x0 > this.width + 5) continue;
        g.fillStyle = color + (sel ? 'aa' : '66');
        g.fillRect(x0, r.y + 6, Math.max(2, x1 - x0), r.h - 12);
        g.fillStyle = color;
        g.fillRect(x0 - 1, r.y + 3, 2, r.h - 6);
        g.fillRect(x1 - 1, r.y + 3, 2, r.h - 6);
      } else {
        if (x0 < -8 || x0 > this.width + 8) continue;
        g.fillStyle = color;
        g.beginPath();
        g.moveTo(x0, r.y + r.h - 3);
        g.lineTo(x0 - 5, r.y + 6);
        g.lineTo(x0 + 5, r.y + 6);
        g.closePath();
        g.fill();
      }
      if (sel) {
        g.strokeStyle = '#ffffff';
        g.lineWidth = 1;
        g.strokeRect(x0 - 6, r.y + 1, (a.time.end !== undefined ? this.xOf(a.time.end) - x0 : 0) + 12, r.h - 2);
      }
    }
  }

  private drawLoop(): void {
    if (!this.loop) return;
    const g = this.g;
    const x0 = this.xOf(this.loop.start), x1 = this.xOf(this.loop.end);
    g.fillStyle = 'rgba(76,139,245,0.12)';
    g.fillRect(x0, 0, x1 - x0, TIMELINE_HEIGHT);
    g.fillStyle = '#4c8bf5';
    g.fillRect(x0 - 1, 0, 2, ROW.ruler.h);
    g.fillRect(x1 - 1, 0, 2, ROW.ruler.h);
    g.fillRect(x0, ROW.ruler.h - 3, x1 - x0, 3);
  }

  private drawPlayhead(): void {
    const g = this.g;
    const x = Math.round(this.xOf(this.t)) + 0.5;
    if (x < -1 || x > this.width + 1) return;
    g.strokeStyle = '#f3f4f6';
    g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(x, 0);
    g.lineTo(x, TIMELINE_HEIGHT);
    g.stroke();
    g.fillStyle = '#f3f4f6';
    g.beginPath();
    g.moveTo(x - 5, 0);
    g.lineTo(x + 5, 0);
    g.lineTo(x, 7);
    g.closePath();
    g.fill();
  }

  private clippedText(text: string, x: number, y: number, maxW: number, color: string): void {
    if (maxW < 14) return;
    const g = this.g;
    g.save();
    g.beginPath();
    g.rect(x, y - 8, maxW, 16);
    g.clip();
    g.fillStyle = color;
    g.fillText(text, x, y);
    g.restore();
  }

  // ---------- 交互 ----------

  private rowAt(y: number): keyof typeof ROW | null {
    for (const [k, r] of Object.entries(ROW) as [keyof typeof ROW, { y: number; h: number }][]) {
      if (y >= r.y && y < r.y + r.h + 2) return k;
    }
    return null;
  }

  /** 点批注优先（图钉在 7 像素内），其次是包含该位置的区间批注（取最短的那段） */
  private hitAnnotation(x: number): Annotation | null {
    let best: Annotation | null = null;
    let bestD = Infinity;
    for (const a of this.annotations) {
      if (a.time.end !== undefined) continue;
      const d = Math.abs(x - this.xOf(a.time.start));
      if (d <= 7 && d < bestD) { bestD = d; best = a; }
    }
    if (best) return best;
    let bestW = Infinity;
    for (const a of this.annotations) {
      if (a.time.end === undefined) continue;
      const x0 = this.xOf(a.time.start), x1 = this.xOf(a.time.end);
      if (x >= x0 - 4 && x <= x1 + 4 && x1 - x0 < bestW) { bestW = x1 - x0; best = a; }
    }
    return best;
  }

  private onDown = (e: PointerEvent): void => {
    if (e.button !== 0) return;
    const rect = this.canvas.getBoundingClientRect();
    const x = e.clientX - rect.left, y = e.clientY - rect.top;
    const t = this.tOf(x);
    const row = this.rowAt(y);
    this.following = true;

    if (row === 'ruler') {
      this.canvas.setPointerCapture(e.pointerId);
      if (this.loop && Math.abs(x - this.xOf(this.loop.start)) <= EDGE_PX) {
        this.drag = { kind: 'loopEdge', fixed: this.loop.end };
      } else if (this.loop && Math.abs(x - this.xOf(this.loop.end)) <= EDGE_PX) {
        this.drag = { kind: 'loopEdge', fixed: this.loop.start };
      } else if (e.shiftKey) {
        this.drag = { kind: 'range', anchor: t };
      } else {
        this.drag = { kind: 'scrub' };
        this.cb.scrubStart();
        this.cb.seek(t, true);
      }
      return;
    }
    if (row === 'sections' && this.timeline) {
      const s = this.timeline.sections.find((s) => s.start <= t && t < s.end);
      if (s) { this.cb.sectionClick(s, e.detail >= 2); return; }
    }
    if (row === 'anns') {
      const a = this.hitAnnotation(x);
      if (a) { this.cb.selectAnnotation(a.id); return; }
    }
    this.cb.seek(t, false);
  };

  private onMove = (e: PointerEvent): void => {
    const rect = this.canvas.getBoundingClientRect();
    const x = e.clientX - rect.left, y = e.clientY - rect.top;
    if (!this.drag) {
      const nearEdge = this.loop && this.rowAt(y) === 'ruler' &&
        (Math.abs(x - this.xOf(this.loop.start)) <= EDGE_PX || Math.abs(x - this.xOf(this.loop.end)) <= EDGE_PX);
      this.canvas.style.cursor = nearEdge ? 'ew-resize' : this.rowAt(y) === 'ruler' ? 'col-resize' : 'pointer';
      return;
    }
    const t = this.tOf(x);
    if (this.drag.kind === 'scrub') this.cb.seek(t, true);
    else if (this.drag.kind === 'range') this.cb.setLoop({ start: Math.min(this.drag.anchor, t), end: Math.max(this.drag.anchor, t) });
    else this.cb.setLoop({ start: Math.min(this.drag.fixed, t), end: Math.max(this.drag.fixed, t) });
  };

  private onUp = (e: PointerEvent): void => {
    if (!this.drag) return;
    try { this.canvas.releasePointerCapture(e.pointerId); } catch { /* 已释放 */ }
    if (this.drag.kind === 'scrub') this.cb.scrubEnd();
    this.drag = null;
  };

  private onWheel = (e: WheelEvent): void => {
    e.preventDefault(); // 阻止浏览器整页缩放和页面滚动
    const rect = this.canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const span = this.viewEnd - this.viewStart;
    if (e.ctrlKey) {
      const factor = Math.exp(e.deltaY * 0.0015);
      const newSpan = clamp(span * factor, Math.min(2, this.duration), this.duration);
      const anchorT = this.tOf(x);
      const ratio = x / this.width;
      this.viewStart = clamp(anchorT - newSpan * ratio, 0, this.duration - newSpan);
      this.viewEnd = this.viewStart + newSpan;
    } else {
      const delta = (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) / this.pxPerSec;
      this.viewStart = clamp(this.viewStart + delta, 0, this.duration - span);
      this.viewEnd = this.viewStart + span;
      this.following = false;
    }
    this.requestDraw();
  };
}
