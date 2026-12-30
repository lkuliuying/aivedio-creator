import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { AnimatePresence, LayoutGroup, motion, useIsPresent } from 'motion/react';
import {
  Check, CircleNotch, FileAudio, FilmStrip, Headphones, ImageSquare, Link, Microphone, Plus,
  SlidersHorizontal, SpeakerHigh, SpeakerSlash, Trash, WarningCircle, Waveform, X,
} from '@phosphor-icons/react';
import type { Asset, Project, Track, TrackKind, Version } from '../../../shared/desktop.ts';
import { appendTrack } from '../../../shared/desktop.ts';
import { INLINE_REVEAL_VARIANTS } from '../lib/motion.ts';
import { SlideThumb } from '../lib/motionUi.tsx';
import { Select } from '../ui/Select/Select.tsx';
import { balanceTracks, linked, running, selected, tracks, type Common } from './model.ts';
import { Dialog, DialogCloseButton, IconButton, time } from './ui.tsx';
import './audio.css';

const studio = window.studio!;
const types = { audio: '音频', video: '视频', image: '图片' };
const effects = { 风声: 'ambience', 雨声: 'ambience', 脚步: 'effect', 敲击: 'effect' } as const;
let gainPreviewToken = 0;

function LocalSound({ project, update, close, added, onNotice }: Pick<Common, 'project' | 'update'> & {
  close: () => void; added: (track: Track) => void; onNotice?: (text: string) => void;
}) {
  const [voice, chooseVoice] = useState(true);
  const [script, write] = useState('');
  const [preset, select] = useState<keyof typeof effects>('雨声');
  const [length, duration] = useState('8');
  const [busy, lock] = useState(false);
  const seconds = Number(length);
  const valid = voice ? !!script.trim() : seconds >= 1 && seconds <= 600;

  async function make() {
    if (busy || !valid) return;
    lock(true);
    const wasApproved = project.stage === 'approved';
    const result = await update(() => studio.sound(project.id, voice
      ? { kind: 'voice', text: script.trim() }
      : { kind: effects[preset], text: preset, duration: seconds }));
    lock(false);
    if (result) {
      if (wasApproved && result.stage === 'film') {
        onNotice?.('已添加本机声音至主版混音，定稿签核已回退为「全片」待重新确认');
      }
      const track = result.tracks.find(t => t.assetId === result.assets.at(-1)?.id);
      if (track) added(track);
      close();
    }
  }

  return <Dialog title="本机声音制作" subtitle="离线语音合成或本地拟音，自动入轨参与混音" close={close} busy={busy}>
    <form onSubmit={e => { e.preventDefault(); void make(); }}>
      <fieldset className="dd-form" disabled={busy}>
        <LayoutGroup id="da-sound-tabs">
          <div className="dd-tabs" aria-label="声音类型">
            <button type="button" aria-pressed={voice} onClick={() => chooseVoice(true)}>
              {voice && <SlideThumb layoutId="tab" className="dd-slide-tab" />}
              <Microphone />本机配音
            </button>
            <button type="button" aria-pressed={!voice} onClick={() => chooseVoice(false)}>
              {!voice && <SlideThumb layoutId="tab" className="dd-slide-tab" />}
              <Waveform />环境声与音效
            </button>
          </div>
        </LayoutGroup>
        {voice ? <>
          <label>旁白文本<textarea rows={5} value={script} autoFocus required onChange={e => write(e.target.value)}
            placeholder="输入一句旁白或对白，建议分句生成以便独立微调起止时间。" /></label>
          <p className="dd-help">调用 Windows 已安装的离线语音。包含汉字时使用中文语音，其他文字使用英文语音。</p>
        </> : <>
          <div className="da-presets" role="group" aria-label="声音预设">
            {(Object.keys(effects) as (keyof typeof effects)[]).map(name =>
              <button type="button" key={name} aria-pressed={preset === name} onClick={() => select(name)}>
                {preset === name && <Check aria-hidden="true" weight="bold" />}
                <b>{name}</b>
                <small>{tracks[effects[name]]}</small>
              </button>)}
          </div>
          <label>时长（秒）<input type="number" min="1" max="600" step="any" required value={length}
            onChange={e => duration(e.target.value)} /></label>
          <p className="dd-help">支持 1 至 600 秒。{preset}将在本机合成并加入{tracks[effects[preset]]}轨。</p>
        </>}
        {!project.tracks.length && selected(project) && <small className="dd-help">
          {project.assets.some(a => a.path === selected(project)?.path && a.hasAudio)
            ? '原视频声音会一并转入独立原声轨，之后可自由平衡音量。'
            : '添加独立音轨后，预览播放与导出将采用新混音。'}
        </small>}
      </fieldset>
      <footer>
        <DialogCloseButton disabled={busy}>取消</DialogCloseButton>
        <button className="dd-primary" type="submit" disabled={busy || !valid} aria-busy={busy}>
          {busy ? <><CircleNotch className="dd-spin" />正在生成…</> : '生成并加入混音'}
        </button>
      </footer>
    </form>
  </Dialog>;
}

function unavailable(project: Project, asset: Asset) {
  return project.missing?.includes(asset.path) ||
    (project.source && project.missing?.includes(project.source) && asset.path.startsWith('source/'));
}

function canHear(asset: Asset) {
  return asset.type === 'audio' || (asset.type === 'video' && asset.hasAudio === true);
}

function Solo({ project, asset, pause, stop }: { project: Project; asset: Asset; pause(): void; stop(): void }) {
  const ref = useRef<HTMLAudioElement>(null);
  const [error, setError] = useState(false);
  const isPresent = useIsPresent();
  useEffect(() => {
    const audio = ref.current;
    if (!audio) return;
    if (!isPresent) {
      audio.pause();
      return;
    }
    // When the director resumes the film, end solo playback rather than layering two mixes.
    const detect = (event: Event) => {
      if (event.target !== audio && event.target instanceof HTMLMediaElement) {
        audio.pause();
        stop();
      }
    };
    document.addEventListener('play', detect, true);
    return () => document.removeEventListener('play', detect, true);
  }, [isPresent, stop]);
  return <motion.div
    className="da-solo"
    inert={!isPresent || undefined}
    variants={INLINE_REVEAL_VARIANTS}
    initial="hidden"
    animate="visible"
    exit="exit"
  >
    <div className="dd-between">
      <span>单独试听 · 原始素材</span>
      <IconButton title="关闭试听" disabled={!isPresent} onClick={() => { if (isPresent) stop(); }}><X /></IconButton>
    </div>
    <audio ref={ref} aria-label={'试听' + asset.name} controls autoPlay={isPresent} onPlay={() => { if (isPresent) pause(); }} preload="auto"
      src={studio.media(project.id, asset.path)} onError={() => setError(true)} />
    {error && <small role="alert">无法读取这段声音，请检查文件格式和位置。</small>}
  </motion.div>;
}

function Fader({ track, set, onPreviewGain, onClearPreviewGain }: {
  track: Track;
  set(values: Partial<Track>): Promise<Project | undefined>;
  onPreviewGain?(trackId: string, gain: number, token: number): void;
  onClearPreviewGain?(trackId: string, token?: number): void;
}) {
  const [gain, adjust] = useState(track.gain);
  const [start, move] = useState(String(track.start));
  const dragging = useRef(false);
  const gainRef = useRef(track.gain);
  const persisted = useRef(track.gain);
  const queued = useRef(track.gain);
  const activeToken = useRef(0);
  const inFlight = useRef(0);
  const clearRef = useRef(onClearPreviewGain);
  clearRef.current = onClearPreviewGain;
  useEffect(() => {
    persisted.current = track.gain;
    if (!dragging.current && inFlight.current === 0) {
      queued.current = track.gain;
      gainRef.current = track.gain;
      adjust(track.gain);
    }
  }, [track.gain]);
  useEffect(() => move(String(track.start)), [track.start]);
  useEffect(() => () => { clearRef.current?.(track.id); }, [track.id]);
  const save = async () => {
    if (!dragging.current) return;
    dragging.current = false;
    const token = activeToken.current;
    const next = gainRef.current;
    if (next === queued.current) {
      onClearPreviewGain?.(track.id, token);
      return;
    }
    const previousQueued = queued.current;
    queued.current = next;
    inFlight.current += 1;
    const saved = await set({ gain: next });
    inFlight.current -= 1;
    if (saved) {
      persisted.current = next;
    } else if (inFlight.current === 0 && !dragging.current) {
      queued.current = persisted.current;
      gainRef.current = persisted.current;
      adjust(persisted.current);
    } else if (queued.current === next) {
      queued.current = previousQueued;
    }
    onClearPreviewGain?.(track.id, token);
  };
  const pct = Math.min(100, Math.max(0, (gain / 2) * 100)).toFixed(1) + '%';

  return <div className="da-adjust">
    <label className="da-fader-wrap">
      <input type="range" min="0" max="2" step=".01" value={gain} aria-label={tracks[track.kind] + '音量'}
        className={gain > 1 ? 'boost' : ''}
        style={{ '--gain-pct': pct } as CSSProperties}
        onChange={e => {
          const next = e.currentTarget.valueAsNumber;
          const token = ++gainPreviewToken;
          activeToken.current = token;
          dragging.current = true;
          gainRef.current = next;
          adjust(next);
          onPreviewGain?.(track.id, next, token);
        }}
        onPointerUp={() => { void save(); }} onKeyUp={() => { void save(); }} onBlur={() => { void save(); }}
        onPointerCancel={() => {
          dragging.current = false;
          const prevToken = activeToken.current;
          onClearPreviewGain?.(track.id, prevToken);
          activeToken.current = ++gainPreviewToken;
          gainRef.current = queued.current;
          adjust(queued.current);
        }} />
      <output className={gain > 1 ? 'boost' : ''}>{Math.round(100 * gain)}%</output>
    </label>
    <label className="da-start-wrap" title="从成片的第几秒开始播放这条音轨">
      <span>起点</span>
      <span className="da-start-box">
        <input type="number" step=".01" min="0" aria-label={tracks[track.kind] + '起点（秒）'} value={start}
          onChange={e => move(e.target.value)} onKeyDown={e => {
            if (e.key === 'Enter') e.currentTarget.blur();
            if (e.key === 'Escape') move(String(track.start));
          }} onBlur={e => {
            const value = e.currentTarget.valueAsNumber;
            if (Number.isFinite(value) && value >= 0 && value !== track.start) set({ start: value });
            else move(String(track.start));
          }} />
        <span aria-hidden="true">s</span>
      </span>
    </label>
  </div>;
}

export function AudioPanel({
  project, patch, run, update, pause, editingVersion, onSaveTracks, onPreviewGain, onClearPreviewGain, onSwitchToMaster, onNotice,
}: Common & {
  pause: () => void;
  editingVersion?: Version;
  onSaveTracks?: (versionId: string | undefined, tracks: Track[]) => Promise<Project | undefined>;
  onPreviewGain?: (trackId: string, gain: number, token: number) => void;
  onClearPreviewGain?: (trackId: string, token?: number) => void;
  onSwitchToMaster?: () => void;
  onNotice?: (text: string) => void;
}) {
  const [preview, inspect] = useState<Asset>();
  const [solo, listen] = useState<string>();
  const [busy, lock] = useState(false);
  const [making, make] = useState(false);
  const [created, added] = useState<Track>();
  const [undo, remember] = useState<Track>();
  const [gains, restoreGains] = useState<Map<string, number>>();
  const master = selected(project);
  const editingCandidate = !!editingVersion && editingVersion.id !== project.selected;
  const activeTracks = editingCandidate ? (editingVersion.tracks ?? project.tracks) : project.tracks;
  const activeKey = editingVersion?.id ?? project.selected;
  useEffect(() => { restoreGains(undefined); remember(undefined); }, [activeKey]);
  const current = useRef(activeTracks);
  const confirmed = useRef(activeTracks);
  const pending = useRef(0);
  const mixing = project.jobs.some(job => job.type === 'preview' && running(job));
  const picture = editingVersion ?? master;
  const canMix = !!picture || !!project.live || project.assets.some(a => a.type !== 'audio');
  const available = project.assets.filter(asset => canHear(asset) && !unavailable(project, asset));
  const kindOptions = (Object.entries(tracks) as [TrackKind, string][]).map(([value, label]) => ({ value, label }));
  const totalSpan = Math.max(
    picture?.duration ?? 0,
    ...activeTracks.map(t => {
      const a = project.assets.find(item => item.id === t.assetId);
      return t.start + (a?.duration ?? 0);
    }),
  );

  useLayoutEffect(() => {
    if (!pending.current) {
      current.current = activeTracks;
      confirmed.current = activeTracks;
    }
  }, [activeTracks]);

  async function save(next: Track[]): Promise<Project | undefined> {
    current.current = next;
    ++pending.current;
    const wasApproved = project.stage === 'approved';
    const targetVersionId = editingVersion?.id;
    const updated = onSaveTracks
      ? await onSaveTracks(targetVersionId, next)
      : targetVersionId
        ? await update(() => studio.updateVersionTracks(project.id, targetVersionId, next))
        : await patch({ tracks: next });
    if (updated) {
      confirmed.current = targetVersionId
        ? updated.versions.find(v => v.id === targetVersionId)?.tracks ?? next
        : updated.tracks;
    }
    if (!--pending.current) {
      current.current = confirmed.current;
    }
    if (!editingCandidate && wasApproved && updated?.stage === 'film') {
      onNotice?.('已修改主版混音，定稿签核已回退为「全片」待重新确认');
    }
    return updated;
  }
  function change(id: string, values: Partial<Track>) {
    return save(current.current.map(track => track.id === id ? { ...track, ...values } : track));
  }
  function add(asset: Asset) {
    const kind = current.current.length || picture && picture.path !== asset.path ? 'music' : 'original';
    const baseProject = editingCandidate
      ? { ...project, selected: editingVersion?.id, tracks: current.current }
      : { ...project, tracks: current.current };
    void save(appendTrack(baseProject, {
      id: crypto.randomUUID(), assetId: asset.id, kind, gain: 1, start: 0, muted: false,
    }));
  }
  function audition(id: string) {
    pause();
    listen(solo === id ? undefined : id);
  }
  async function importMedia() {
    lock(true);
    const wasApproved = project.stage === 'approved';
    const targetVersionId = editingVersion?.id;
    const targetRole = editingVersion ? (editingCandidate ? 'candidate' : 'master') : undefined;
    const updated = await update(() => studio.addAsset(project.id, targetVersionId, targetRole));
    lock(false);
    if (!editingCandidate && wasApproved && updated?.stage === 'film') {
      onNotice?.('已导入音频至主版混音，定稿签核已回退为「全片」待重新确认');
    }
  }

  return <section className="da-panel" aria-label="声音与素材">
    <AnimatePresence initial={false}>
      {editingCandidate && editingVersion && (
        <motion.div
          key="da-candidate-banner"
          className="dd-banner-note da-candidate-banner"
          variants={INLINE_REVEAL_VARIANTS}
          initial="hidden"
          animate="visible"
          exit="exit"
        >
          <span>正在编辑候选「{editingVersion.label}」的独立混音，采用此版后生效为主版混音。</span>
          {master && onSwitchToMaster && (
            <button type="button" className="dd-text" onClick={onSwitchToMaster}>切换回主版</button>
          )}
        </motion.div>
      )}
    </AnimatePresence>

    <div className="dd-between da-heading">
      <h3>混音台 · {activeTracks.length} 轨</h3>
      <div className="da-head-btns">
        <button className="da-local-btn" disabled={busy || editingCandidate}
          title={editingCandidate ? '本机声音制作需先切回已采用主版' : undefined}
          onClick={() => { pause(); listen(undefined); make(true); }}>
          <Microphone />本机制作
        </button>
        <button className="dd-text" disabled={busy} onClick={importMedia}>
          <Plus />{busy ? '导入中…' : '导入素材'}
        </button>
      </div>
    </div>

    {making && <LocalSound project={project} update={update} close={() => make(false)} added={added} onNotice={onNotice} />}

    <AnimatePresence initial={false}>
      {created && activeTracks.some(t => t.id === created.id) && (
        <motion.div
          key="da-added"
          className="dd-between da-added"
          role="status"
          variants={INLINE_REVEAL_VARIANTS}
          initial="hidden"
          animate="visible"
          exit="exit"
        >
          <span>已添加{tracks[created.kind]}轨</span>
          <button className="dd-text" onClick={() => audition(created.id)}>
            <Headphones />{solo === created.id ? '停止试听' : '试听'}
          </button>
          <IconButton title="关闭提示" onClick={() => added(undefined)}><X /></IconButton>
        </motion.div>
      )}
    </AnimatePresence>

    {project.missing?.length ? <div className="da-missing">
      <b><WarningCircle weight="fill" />找不到 {project.missing.length} 处文件或目录</b>
      <details><summary>查看缺失路径</summary>{project.missing.map(item => <code key={item}>{item}</code>)}</details>
      <p>可重新导入素材并在对应音轨中替换。原工程移动时，请重新指定目录。</p>
      {linked(project) && <button onClick={() => update(() => studio.relink(project.id))}><Link />重新定位工程</button>}
    </div> : null}

    {activeTracks.length === 0 ? <p className="dd-help">
      {picture ? '当前使用影片自带原声。添加独立音轨时，已识别的原声将一并转入混音台。' :
        '导入歌曲、旁白或音效，可在画面出现之前先试听编排。'}
    </p> : <p className="dd-help">
      {editingCandidate ? '实时拖动推子可直接试听，仅保存至当前候选版本。' : '实时拖动推子可直接试听，预览与导出采用以下多轨混音。'}
    </p>}

    {activeTracks.length > 1 && <div className="dd-between da-automix-bar">
      <button title="按配音、配乐、环境声用途预设权重平衡各轨音量" onClick={() => {
        restoreGains(new Map(current.current.map(t => [t.id, t.gain])));
        void save(balanceTracks(current.current));
      }}><SlidersHorizontal />按用途平衡</button>
      {gains ? <button className="dd-text" onClick={() => {
        void save(current.current.map(t => ({ ...t, gain: gains.get(t.id) ?? t.gain })));
        restoreGains(undefined);
      }}>恢复原音量</button> : <small>按用途预设权重平衡</small>}
    </div>}

    <div className="da-strips">
      {activeTracks.map(track => {
        const asset = project.assets.find(a => a.id === track.assetId);
        const missing = !asset || unavailable(project, asset);
        const set = (values: Partial<Track>) => change(track.id, values);
        const active = solo === track.id;
        const leftPct = totalSpan > 0 ? Math.min(100, (track.start / totalSpan) * 100) : 0;
        const widthPct = totalSpan > 0 && asset?.duration
          ? Math.min(100 - leftPct, Math.max(2, (asset.duration / totalSpan) * 100))
          : 0;
        const assetOptions = [
          ...((!asset || !available.some(a => a.id === track.assetId))
            ? [{ value: track.assetId, label: asset?.name || '素材缺失' }]
            : []),
          ...available.map(a => ({ value: a.id, label: a.name })),
        ];

        return <div key={track.id} className={'da-strip kind-' + track.kind + (track.muted ? ' muted' : '')}>
          <div className="dd-between da-strip-head">
            <span className="da-kind-wrap">
              <i className="da-kind-dot" aria-hidden="true" />
              <Select size="sm" className="da-kind-select" ariaLabel="音轨用途"
                value={track.kind} options={kindOptions}
                onChange={kind => { void set({ kind }); }} />
            </span>
            {track.muted && <span className="da-muted-tag">已静音</span>}
            <div className="da-actions">
              <IconButton title={active ? '停止试听' : '单独试听'} aria-pressed={active}
                disabled={!!missing} onClick={() => audition(track.id)}><Headphones /></IconButton>
              <IconButton title={track.muted ? '取消静音' : '静音此轨'} aria-pressed={track.muted}
                onClick={() => { void set({ muted: !track.muted }); }}>
                {track.muted ? <SpeakerSlash /> : <SpeakerHigh />}
              </IconButton>
              <IconButton title="移除音轨，保留素材" onClick={() => {
                onClearPreviewGain?.(track.id);
                remember(track);
                void save(current.current.filter(t => t.id !== track.id));
              }}><Trash /></IconButton>
            </div>
          </div>

          <Select size="sm" className="da-asset-select" ariaLabel={'替换' + tracks[track.kind] + '素材'}
            title={asset?.name} value={track.assetId} options={assetOptions}
            onChange={assetId => { listen(undefined); void set({ assetId }); }} />

          <Fader track={track} set={set} onPreviewGain={onPreviewGain} onClearPreviewGain={onClearPreviewGain} />

          {widthPct > 0 && <div className="da-span-bar" title={`时间位置：${time(track.start)} – ${time(track.start + (asset?.duration ?? 0))}`}>
            <span style={{ left: leftPct.toFixed(1) + '%', width: widthPct.toFixed(1) + '%' }} />
          </div>}

          <AnimatePresence initial={false}>
            {active && asset && !missing && <Solo key="solo" project={project} asset={asset} pause={pause} stop={() => listen(undefined)} />}
          </AnimatePresence>
          {missing && <small className="da-warning">找不到音源文件，请替换素材。</small>}
          {!!picture?.duration && track.start >= picture.duration && <small className="da-warning">起点超出当前影片时长，导出时不会听到该轨。</small>}
        </div>;
      })}
    </div>

    <AnimatePresence initial={false}>
      {undo && !activeTracks.some(track => track.id === undo.id) && (
        <motion.div
          key="da-undo"
          className="dd-between da-undo-row"
          variants={INLINE_REVEAL_VARIANTS}
          initial="hidden"
          animate="visible"
          exit="exit"
        >
          <small>已移除{tracks[undo.kind]}轨（素材仍保留）</small>
          <button className="dd-text" onClick={() => { void save([...current.current, undo]); remember(undefined); }}>撤销</button>
        </motion.div>
      )}
    </AnimatePresence>

    <button className="da-mix" disabled={mixing || busy || !canMix || editingCandidate}
      title={editingCandidate ? '请先采用此候选或切回主版后再生成混音预览' : undefined}
      onClick={() => { pause(); listen(undefined); void run(() => studio.preview(project.id), '已提交预览任务，完成后可在版本中查看'); }}>
      <SlidersHorizontal />{mixing ? '正在生成混音预览…' : editingCandidate ? '采用此版后可生成主版混音预览' : '生成混音预览'}
    </button>
    {!canMix && <small className="dd-help">可先试听混音。加入图片或视频后，即可生成带画面的预览。</small>}

    <hr />
    <div className="dd-between">
      <h3>作品素材 · {project.assets.length}</h3>
      <button className="dd-text" onClick={() => run(() => studio.reveal(project.id))}>打开目录</button>
    </div>
    {!project.assets.length && <small className="dd-help">可导入音频、视频与图片。新导入音频会自动加入混音。</small>}

    <div className="da-assets">
      {project.assets.map(asset => {
        const missing = !!unavailable(project, asset);
        const active = asset.id === solo;
        return <div className="da-asset" key={asset.id}>
          <button disabled={missing} title={asset.name} className="dd-text" onClick={() => {
            pause();
            if (asset.type === 'audio') audition(asset.id);
            else { listen(undefined); inspect(asset); }
          }}>
            <span className="da-asset-icon">
              {asset.type === 'audio' ? <FileAudio /> : asset.type === 'image' ? <ImageSquare /> : <FilmStrip />}
            </span>
            <span className="da-asset-copy">
              <b>{asset.name}</b>
              <small>{missing ? '文件缺失' : types[asset.type]}
                {!!asset.duration && asset.type !== 'image' && ' · ' + time(asset.duration)}</small>
            </span>
          </button>
          {canHear(asset) && <IconButton disabled={missing} title="添加为独立音轨" onClick={() => add(asset)}><Plus /></IconButton>}
          <AnimatePresence initial={false}>
            {active && !missing && <Solo key="asset-solo" project={project} asset={asset} pause={pause} stop={() => listen(undefined)} />}
          </AnimatePresence>
        </div>;
      })}
    </div>

    {preview && <Dialog title={preview.name} subtitle={types[preview.type] + '素材预览'} close={() => inspect(undefined)} wide>
      <div className="da-view">
        {preview.type === 'image' ? <img src={studio.media(project.id, preview.path)} alt={preview.name} /> :
          <video controls preload="metadata" src={studio.media(project.id, preview.path)} />}
      </div>
    </Dialog>}
  </section>;
}
