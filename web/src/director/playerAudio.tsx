import { useEffect, useLayoutEffect, useRef, useState, useEffectEvent } from 'react';
import type { Asset, Track } from '../../../shared/desktop.ts';
import type { PlaybackEngine } from '../engine/PlaybackEngine.ts';
import { follow, waveform } from './playback.ts';

let context: AudioContext | undefined;

/** Keep HTML media's native playback path unless a mix needs positive gain. */
export function resumeMix() {
  if (context?.state === 'suspended') void context.resume();
}

export function Stem({ engine, track, asset, url, speed, primary, onError, onLength }: {
  engine: PlaybackEngine; track: Track; asset: Asset; url: string; speed: number; primary: boolean;
  onError: (error: string) => void; onLength: (id: string, length: number) => void;
}) {
  const ref = useRef<HTMLAudioElement>(null);
  const boost = useRef<GainNode>(null);
  const connected = useRef(false);
  const needsBoost = track.gain > 1;
  const fail = useEffectEvent(() => onError('无法播放音轨「' + asset.name + '」，请检查源文件。'));
  const mix = useEffectEvent(() => {
    const el = ref.current!;
    const node = boost.current;
    el.muted = track.muted || engine.isMuted;
    el.volume = engine.currentVolume * (node ? 1 : track.gain);
    if (node) node.gain.value = track.gain;
  });

  // Only create/connect the GainNode once when boosting is needed; never disconnect on every fader tick.
  useLayoutEffect(() => {
    const el = ref.current!;
    if (needsBoost && !boost.current) {
      context ??= new AudioContext();
      resumeMix();
      const gain = context.createGain();
      context.createMediaElementSource(el).connect(gain);
      boost.current = gain;
    }
    const node = boost.current;
    if (node && !connected.current) {
      resumeMix();
      node.connect(node.context.destination);
      connected.current = true;
    }
  }, [needsBoost]);

  useLayoutEffect(() => {
    return () => {
      if (boost.current && connected.current) {
        boost.current.disconnect();
        connected.current = false;
      }
    };
  }, []);

  useLayoutEffect(() => {
    const el = ref.current!;
    el.playbackRate = speed;
    mix();
    const unsubscribe = engine.onSlow(mix);
    return () => { unsubscribe(); };
  }, [engine, speed, track.gain, track.muted]);

  useLayoutEffect(() => {
    const el = ref.current!;
    const metadata = () => {
      if (!Number.isFinite(el.duration)) return;
      onLength(asset.id, el.duration);
      if (primary) engine.updateMediaSpan({ start: track.start, end: track.start + el.duration });
      else sync();
    };
    let failed = false;
    const reject = () => { failed = true; fail(); };
    const sync = () => {
      if (!primary && !failed) follow(el, engine.time, track.start, engine.isPlaying, engine.fps, reject);
    };
    if (primary) {
      engine.attachMedia(el, { start: track.start, end: track.start + (asset.duration || engine.duration) });
      mix();
    }
    el.addEventListener('loadedmetadata', metadata);
    el.addEventListener('error', reject);
    const offFrame = engine.onFrame(sync), offSlow = engine.onSlow(sync);
    if (el.readyState >= 1) metadata();
    return () => {
      offFrame();
      offSlow();
      el.removeEventListener('loadedmetadata', metadata);
      el.removeEventListener('error', reject);
      if (primary) engine.detachMedia(el);
      else el.pause();
    };
  }, [engine, url, track.start, asset.id, asset.duration, primary, onLength]);

  return <audio src={url} ref={ref} crossOrigin="anonymous" preload="auto" />;
}

const peaks = new Map<string, number[]>();
const empty: number[] = [];

/** The title and timeline share one overview. Keep only peaks, never the decoded PCM or a video. */
export function usePeaks(url?: string, seconds?: number) {
  const [result, setResult] = useState<{ url: string; bars: number[] }>();
  const source = seconds && seconds > 30 * 60 ? undefined : url;
  useEffect(() => {
    if (!source || peaks.has(source)) return;
    const controller = new AbortController();
    const signal = controller.signal;
    async function load(source: string) {
      const response = await fetch(source, { signal });
      if (!response.ok || Number(response.headers.get('content-length')) > 150 * 1024 * 1024) return;
      const data = await response.arrayBuffer();
      if (signal.aborted) return;
      const decoder = new OfflineAudioContext(1, 1, 8000);
      const buffer = await decoder.decodeAudioData(data);
      if (signal.aborted) return;
      const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
      const bars = waveform(channels, 1280);
      if (peaks.size >= 16) peaks.delete(peaks.keys().next().value!);
      peaks.set(source, bars);
      setResult({ url: source, bars });
    }
    void load(source).catch(() => { /* A missing overview doesn't prevent the native audio stream from playing. */ });
    return () => controller.abort();
  }, [source]);
  if (!source) return empty;
  return result?.url === source ? result.bars : peaks.get(source) ?? empty;
}
