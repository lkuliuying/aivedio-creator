// 时间与帧号的换算、显示格式。纯函数，可在 Node 里直接测试。

/** 显示用时间码 m:ss.cc。先按 0.01 秒取整，避免 59.996 显示成 0:60.00。 */
export function fmtTime(t: number): string {
  const cs = Math.max(0, Math.round(t * 100));
  const m = Math.floor(cs / 6000);
  const s = (cs - m * 6000) / 100;
  return `${m}:${s.toFixed(2).padStart(5, '0')}`;
}

/** 补零到两位的分钟，用于任务书：01:23.50 */
export function fmtTime2(t: number): string {
  const s = fmtTime(t);
  const [m, rest] = s.split(':');
  return `${m.padStart(2, '0')}:${rest}`;
}

export function frameOf(t: number, fps: number): number {
  return Math.round(t * fps);
}

export function timeOfFrame(frame: number, fps: number): number {
  return frame / fps;
}

export function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}

/** 有序数组中，严格小于 t（减去容差）的最后一个值；没有返回 null */
export function prevTime(times: readonly number[], t: number, eps = 1e-3): number | null {
  let lo = 0, hi = times.length - 1, ans: number | null = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid] < t - eps) { ans = times[mid]; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}

/** 有序数组中，严格大于 t（加上容差）的第一个值；没有返回 null */
export function nextTime(times: readonly number[], t: number, eps = 1e-3): number | null {
  let lo = 0, hi = times.length - 1, ans: number | null = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid] > t + eps) { ans = times[mid]; hi = mid - 1; } else lo = mid + 1;
  }
  return ans;
}

/** 有序区间数组中，包含 t 的那一项（start <= t < end）；没有返回 undefined */
export function spanAt<T extends { start: number; end: number }>(items: readonly T[], t: number): T | undefined {
  for (const it of items) {
    if (it.start <= t && t < it.end) return it;
    if (it.start > t) break;
  }
  return undefined;
}

/**
 * 节拍线抽稀：保证相邻两条线在屏幕上至少相隔 minPx 像素。
 * times 有序；pxPerSec 为当前缩放下每秒多少像素。返回要画的时间点。
 */
export function thinTimes(times: readonly number[], pxPerSec: number, minPx: number): number[] {
  if (pxPerSec <= 0) return [];
  const minGap = minPx / pxPerSec;
  const out: number[] = [];
  let last = -Infinity;
  for (const t of times) {
    if (t - last >= minGap) { out.push(t); last = t; }
  }
  return out;
}

/** 判断一组时间点在当前缩放下是否“够稀”：相邻间距的中位数不小于 minPx */
export function denseEnough(times: readonly number[], pxPerSec: number, minPx: number): boolean {
  if (times.length < 2) return true;
  const gaps: number[] = [];
  for (let i = 1; i < times.length; i++) gaps.push(times[i] - times[i - 1]);
  gaps.sort((a, b) => a - b);
  return gaps[gaps.length >> 1] * pxPerSec >= minPx;
}
