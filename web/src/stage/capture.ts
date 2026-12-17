// 截图（设计稿 3.3）：按画幅等比缩进 960×540 的框，优先 webp，不支持时改用 jpeg。
export interface CapturedShot {
  blob: Blob;
  width: number;
  height: number;
  t: number;
}

const BOX_W = 960;
const BOX_H = 540;

function toBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

/** 同步：把画布或视频当前帧按画幅等比缩进 960×540 的框。要在取到画面的同一步里调用。 */
export function drawScaled(source: CanvasImageSource, srcW: number, srcH: number): HTMLCanvasElement {
  if (!srcW || !srcH) throw new Error('画面尺寸为 0，无法截图');
  const scale = Math.min(1, BOX_W / srcW, BOX_H / srcH);
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(srcW * scale));
  c.height = Math.max(1, Math.round(srcH * scale));
  const g = c.getContext('2d');
  if (!g) throw new Error('无法创建截图画布');
  g.drawImage(source, 0, 0, c.width, c.height);
  return c;
}

/** 异步：导出为 webp，浏览器不支持时改用 jpeg */
export async function encodeShot(c: HTMLCanvasElement, t: number): Promise<CapturedShot> {
  let blob = await toBlob(c, 'image/webp', 0.85);
  // 浏览器不支持 webp 导出时会悄悄给 png，必须按实际类型判断
  if (!blob || blob.type !== 'image/webp') blob = await toBlob(c, 'image/jpeg', 0.9);
  if (!blob || (blob.type !== 'image/jpeg' && blob.type !== 'image/webp')) throw new Error('浏览器无法导出 webp 或 jpeg 截图');
  return { blob, width: c.width, height: c.height, t };
}

export function captureSource(source: CanvasImageSource, srcW: number, srcH: number, t: number): Promise<CapturedShot> {
  return encodeShot(drawScaled(source, srcW, srcH), t);
}

/** 等视频定位完成、有画面可用 */
export function waitVideoFrame(video: HTMLVideoElement, timeoutMs = 3000): Promise<void> {
  if (!video.seeking && video.readyState >= 2) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => { done(); reject(new Error('等待视频画面超时')); }, timeoutMs);
    const check = () => { if (!video.seeking && video.readyState >= 2) { done(); resolve(); } };
    const done = () => {
      clearTimeout(timer);
      video.removeEventListener('seeked', check);
      video.removeEventListener('loadeddata', check);
      video.removeEventListener('canplay', check);
    };
    video.addEventListener('seeked', check);
    video.addEventListener('loadeddata', check);
    video.addEventListener('canplay', check);
  });
}
