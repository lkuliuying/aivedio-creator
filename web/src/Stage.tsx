// 预览舞台（设计稿 3.2）：锁作品画幅的内层画面盒，里面是 iframe 或 <video>，上面盖批注层。
import { useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import type { Annotation, Region } from '../../shared/annotation.ts';
import type { PreviewSource } from '../../shared/studio-config.ts';
import type { PlaybackEngine } from './engine/PlaybackEngine.ts';
import { visibleOnStage } from './lib/annotations.ts';
import { fmtTime } from './lib/time.ts';
import { captureSource, drawScaled, encodeShot, waitVideoFrame } from './stage/capture.ts';
import type { CapturedShot } from './stage/capture.ts';
import { LivePreview } from './stage/LivePreview.ts';
import type { LiveStatus } from './stage/LivePreview.ts';
import { STATUS_COLORS } from './timeline/TimelineView.ts';

export interface StageCapture {
  visibleTime: (previewId: string, url: string) => number | null;
  capture: (t: number) => Promise<CapturedShot | null>;
}

/** 改前改后对比（P2 设计稿 4.1） */
export interface CompareView {
  /** 改前截图地址 */
  url: string;
  /** 改前截图的时间，用于角落标签 */
  t: number;
  /** 按住 C：整张显示改前 */
  peek: boolean;
  /** 当前预览和批注时的预览页或风格不同 */
  mismatch: string | null;
  onSwitchBack: (() => void) | null;
  onExit: () => void;
}

const CLICK_PX = 8;

interface Props {
  engine: PlaybackEngine;
  /** 画幅宽高比 frame.width / frame.height */
  aspect: number;
  source: PreviewSource;
  liveUrl: string | null;
  videoUrl: string | null;
  /** 变化时整体替换视频元素（刷新预览） */
  mediaKey: number;
  annotations: Annotation[];
  selectedId: string | null;
  /** 新批注的临时标记；没有新批注或整帧批注时为 null */
  draftRegion: Region | null;
  captureRef: { current: StageCapture | null };
  beginDraft: () => ((r: Region) => void) | null;
  onSelect: (id: string) => void;
  compare: CompareView | null;
}

interface Drag { x0: number; y0: number; x1: number; y1: number; w: number; h: number; finish: (r: Region) => void }

export function Stage(p: Props) {
  const { engine, source } = p;
  const outerRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [live, setLive] = useState<LiveStatus>({ state: 'loading' });
  const [videoEl, setVideoEl] = useState<HTMLVideoElement | null>(null);
  const [videoErr, setVideoErr] = useState<string | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  /** 卷帘分界线位置 0..1：左边改前，右边当前 */
  const [wipe, setWipe] = useState(0.5);
  const [wiping, setWiping] = useState(false);

  // 内层画面盒：按画幅居中，批注坐标只在它里面算
  useEffect(() => {
    const el = outerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const W = el.clientWidth, H = el.clientHeight;
      const w = Math.min(W, H * p.aspect);
      setBox({ w: Math.floor(w), h: Math.floor(w / p.aspect) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [p.aspect]);

  // 实时模式。预览控制器跨网址变化存活：网址变了（AI 改了代码、换画质或风格）走双缓冲刷新，不卸载重建。
  // 依赖只看来源的身份，不看对象本身（配置刷新后 source 是新对象，但同一个预览页不该重载）。
  const lpRef = useRef<{ lp: LivePreview; url: string } | null>(null);
  const urlRef = useRef(p.liveUrl);
  urlRef.current = p.liveUrl;
  const liveKey = source.type === 'live' ? `${source.id}\n${source.canvasSelector}` : null;
  useEffect(() => {
    const host = boxRef.current;
    const url = urlRef.current;
    if (source.type !== 'live' || !url || !host) return;
    const lp = new LivePreview(host, setLive);
    lp.load(url, source.canvasSelector, engine.time);
    lpRef.current = { lp, url };
    const off = engine.onFrame((t) => lp.requestRender(t));
    p.captureRef.current = {
      visibleTime: (id, url) => id === source.id ? lp.visibleTime(url) : null,
      capture: async (t) => {
        // 取像素必须紧跟在绘制之后（同一步），导出可以之后慢慢做
        const scaled = await lp.capture(t, (c) => drawScaled(c, c.width, c.height));
        return scaled ? encodeShot(scaled, t) : null;
      },
    };
    return () => {
      off();
      lp.unload();
      lpRef.current = null;
      p.captureRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveKey, engine]);

  useEffect(() => {
    const cur = lpRef.current;
    if (!cur || !p.liveUrl || cur.url === p.liveUrl) return;
    cur.url = p.liveUrl;
    cur.lp.reload(p.liveUrl);
  }, [p.liveUrl]);

  // 视频模式
  const videoKey = source.type === 'video' ? `${source.id}\n${source.path}\n${source.offset ?? 0}` : null;
  useEffect(() => {
    if (!videoEl || source.type !== 'video') return;
    const offset = source.offset ?? 0;
    const span = () => ({
      start: offset,
      end: offset + (Number.isFinite(videoEl.duration) ? videoEl.duration : engine.duration),
    });
    setVideoErr(null);
    engine.attachMedia(videoEl, span());
    const onMeta = () => { engine.updateMediaSpan(span()); setVideoErr(null); };
    const onErr = () => setVideoErr(`视频读取失败：${source.path}`);
    videoEl.addEventListener('loadedmetadata', onMeta);
    videoEl.addEventListener('error', onErr);
    p.captureRef.current = {
      visibleTime: (id, url) => id === source.id && videoEl.isConnected &&
        videoEl.getAttribute('src') === url && !videoEl.error && !videoEl.seeking &&
        videoEl.readyState >= 2 && !engine.outsideMedia ? videoEl.currentTime + offset : null,
      capture: async (t) => {
        if (engine.outsideMedia) return null;
        await waitVideoFrame(videoEl);
        if (!videoEl.isConnected || Math.abs(videoEl.currentTime + offset - t) > 0.001) return null;
        return captureSource(videoEl, videoEl.videoWidth, videoEl.videoHeight, t);
      },
    };
    return () => {
      videoEl.removeEventListener('loadedmetadata', onMeta);
      videoEl.removeEventListener('error', onErr);
      engine.detachMedia(videoEl);
      p.captureRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [videoEl, engine, videoKey]);

  // ---------- 在画面上点或框 ----------

  const local = (e: ReactPointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top, w: r.width, h: r.height };
  };

  // 对比模式下在画面上拖动只移动卷帘，不新建批注
  const moveWipe = (e: ReactPointerEvent<HTMLDivElement>) => {
    const { x, w } = local(e);
    if (w > 0) setWipe(Math.min(1, Math.max(0, x / w)));
  };

  const onDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    if (p.compare) {
      e.currentTarget.setPointerCapture(e.pointerId);
      setWiping(true);
      moveWipe(e);
      return;
    }
    const finish = p.beginDraft();
    if (!finish) return;
    const { x, y, w, h } = local(e);
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ x0: x, y0: y, x1: x, y1: y, w, h, finish });
  };

  const onMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (wiping) { moveWipe(e); return; }
    if (!drag) return;
    const { x, y } = local(e);
    setDrag({ ...drag, x1: x, y1: y });
  };

  const onUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (wiping) { setWiping(false); return; }
    if (!drag) return;
    const { x, y } = local(e);
    const d = { ...drag, x1: x, y1: y };
    setDrag(null);
    if (d.w <= 0 || d.h <= 0) return;
    // 坐标按万分之一取整：先把两端各自取整再相减，保证 x + w 不会因进位超过 1
    const q = (v: number, size: number) => Math.round(Math.min(1, Math.max(0, v / size)) * 10000);
    if (Math.hypot(d.x1 - d.x0, d.y1 - d.y0) < CLICK_PX) {
      d.finish({ kind: 'point', x: q(d.x0, d.w) / 10000, y: q(d.y0, d.h) / 10000 });
    } else {
      const ix0 = q(Math.min(d.x0, d.x1), d.w), ix1 = q(Math.max(d.x0, d.x1), d.w);
      const iy0 = q(Math.min(d.y0, d.y1), d.h), iy1 = q(Math.max(d.y0, d.y1), d.h);
      if (ix1 <= ix0 || iy1 <= iy0) return;
      d.finish({ kind: 'box', x: ix0 / 10000, y: iy0 / 10000, w: (ix1 - ix0) / 10000, h: (iy1 - iy0) / 10000 });
    }
  };

  // ---------- 提示文字 ----------

  let message: string | null = null;
  let isError = false;
  let stale: string | null = null;
  if (source.type === 'live') {
    if (live.state === 'loading') message = live.note ?? '预览页面加载中…';
    if (live.state === 'error') { message = live.message; isError = true; }
    if (live.state === 'ready' && live.stale) stale = live.stale;
  } else {
    if (videoErr) { message = videoErr; isError = true; }
    else if (engine.outsideMedia) message = '超出视频范围';
  }

  const t = engine.time;
  const shown = p.annotations.filter((a) => visibleOnStage(a, t, p.selectedId));

  return (
    <div className="stage-outer" ref={outerRef}>
      <div className="stage-box" ref={boxRef} style={{ width: box.w, height: box.h }}>
        {source.type === 'video' && p.videoUrl && (
          <video key={`${source.id}:${p.mediaKey}`} ref={setVideoEl} className="stage-media" src={p.videoUrl} preload="auto" playsInline />
        )}
        {p.compare && (
          <>
            <img
              className="compare-before"
              src={p.compare.url}
              alt="改前截图"
              style={{ clipPath: p.compare.peek ? 'none' : `inset(0 ${(1 - wipe) * 100}% 0 0)` }}
            />
            {!p.compare.peek && <div className="compare-line" style={{ left: `${wipe * 100}%` }} />}
            <span className="compare-tag left">改前 {fmtTime(p.compare.t)}</span>
            {!p.compare.peek && <span className="compare-tag right">当前画面</span>}
          </>
        )}
        <div
          className={p.compare ? 'stage-overlay comparing' : 'stage-overlay'}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={() => { setDrag(null); setWiping(false); }}
        >
          {shown.map((a) => (
            <RegionMark
              key={a.id}
              region={a.region!}
              color={STATUS_COLORS[a.status]}
              selected={a.id === p.selectedId}
              // 对比时标记只显示，不抢卷帘拖动
              onPick={p.compare ? undefined : () => p.onSelect(a.id)}
            />
          ))}
          {p.draftRegion && <RegionMark region={p.draftRegion} color="#ffffff" dashed />}
          {drag && Math.hypot(drag.x1 - drag.x0, drag.y1 - drag.y0) >= CLICK_PX && (
            <div
              className="region-box dashed"
              style={{
                left: Math.min(drag.x0, drag.x1),
                top: Math.min(drag.y0, drag.y1),
                width: Math.abs(drag.x1 - drag.x0),
                height: Math.abs(drag.y1 - drag.y0),
                borderColor: '#ffffff',
              }}
            />
          )}
        </div>
        {message && <div className={isError ? 'stage-msg error' : 'stage-msg'}>{message}</div>}
        {p.compare && (
          <div className="compare-bar">
            <span>对比：拖动画面移动分界线 · 按住 C 看改前 · Esc 退出</span>
            {p.compare.mismatch && <span className="compare-warn">{p.compare.mismatch}</span>}
            {p.compare.onSwitchBack && <button onClick={p.compare.onSwitchBack}>切回批注时的预览</button>}
            <button onClick={p.compare.onExit}>退出对比</button>
          </div>
        )}
        {stale && (
          <div className="stage-stale" title={stale}>
            新代码出错，仍显示上一版画面：{stale}
          </div>
        )}
      </div>
    </div>
  );
}

function RegionMark(props: { region: Region; color: string; selected?: boolean; dashed?: boolean; onPick?: () => void }) {
  const { region: r, color, selected, dashed, onPick } = props;
  const cls = `${r.kind === 'point' ? 'region-point' : 'region-box'}${selected ? ' selected' : ''}${dashed ? ' dashed' : ''}`;
  const style =
    r.kind === 'point'
      ? { left: `${r.x * 100}%`, top: `${r.y * 100}%`, borderColor: color }
      : { left: `${r.x * 100}%`, top: `${r.y * 100}%`, width: `${r.w * 100}%`, height: `${r.h * 100}%`, borderColor: color };
  return (
    <div
      className={cls}
      style={style}
      onPointerDown={onPick ? (e) => { e.stopPropagation(); onPick(); } : undefined}
    />
  );
}
