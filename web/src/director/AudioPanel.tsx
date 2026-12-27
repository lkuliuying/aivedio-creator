import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  CircleNotch, FileAudio, FilmStrip, Headphones, ImageSquare, Link, Microphone, Plus, Waveform,
  SlidersHorizontal, SpeakerHigh, SpeakerSlash, Trash, WarningCircle, X,
} from '@phosphor-icons/react';
import type { Asset, Project, Track, TrackKind } from '../../../shared/desktop.ts';
import { appendTrack } from '../../../shared/desktop.ts';
import { balanceTracks, linked, running, selected, tracks, type Common } from './model.ts';
import { Dialog, IconButton, time } from './ui.tsx';
import './audio.css';

const studio = window.studio!;
const types = { audio: '音频', video: '视频', image: '图片' };
const effects = { 风声:'ambience', 雨声:'ambience', 脚步:'effect', 敲击:'effect' } as const;

function LocalSound({ project, update, close, added }: Pick<Common,'project'|'update'> & {
  close: () => void; added: (track: Track) => void;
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
    const result = await update(() => studio.sound(project.id, voice
      ? {kind:'voice',text:script.trim()}
      : {kind:effects[preset],text:preset,duration:seconds}));
    lock(false);
    if (result) {
      const track = result.tracks.find(t => t.assetId === result.assets.at(-1)?.id);
      if (track) added(track);
      close();
    }
  }
  return <Dialog title="本机制作" close={close} busy={busy}>
    <form onSubmit={e => {e.preventDefault(); void make();}}>
      <fieldset className="dd-form" disabled={busy}>
        <div className="dd-tabs" aria-label="声音类型">
          <button type="button" aria-pressed={voice} onClick={() => chooseVoice(true)}><Microphone/>本机配音</button>
          <button type="button" aria-pressed={!voice} onClick={() => chooseVoice(false)}><Waveform/>环境声与音效</button>
        </div>
        {voice ? <>
          <label>旁白文本<textarea rows={5} value={script} autoFocus required onChange={e => write(e.target.value)}
            placeholder="输入一句旁白或对白，分句生成方便单独调整时间。"/></label>
          <p className="dd-help">使用 Windows 已安装的离线语音。包含汉字时使用中文语音，其他文字使用英文语音。</p>
        </> : <>
          <div className="da-presets" role="group" aria-label="声音预设">
            {(Object.keys(effects) as (keyof typeof effects)[]).map(name =>
              <button type="button" key={name} aria-pressed={preset === name} onClick={() => select(name)}>{name}</button>)}
          </div>
          <label>时长（秒）<input type="number" min="1" max="600" step="any" required value={length}
            onChange={e => duration(e.target.value)}/></label>
          <p className="dd-help">可设置 1 至 600 秒。{preset}将在本机合成，添加到{tracks[effects[preset]]}轨。</p>
        </>}
        {!project.tracks.length && selected(project) && <small>
          {project.assets.some(a => a.path === selected(project)?.path && a.hasAudio)
            ? '原视频的声音会一并加入混音，之后可以单独调节。'
            : '添加独立音轨后，播放与导出使用新的混音。'}
        </small>}
      </fieldset>
      <footer>
        <button type="button" onClick={close} disabled={busy}>取消</button>
        <button className="dd-primary" type="submit" disabled={busy || !valid} aria-busy={busy}>
          {busy ? <><CircleNotch className="dd-spin"/>正在生成…</> : '生成并加入混音'}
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
  useEffect(() => {
    const audio = ref.current!;
    // When the director resumes the film, end solo playback rather than layering two mixes.
    const detect = (event: Event) => {
      if (event.target !== audio && event.target instanceof HTMLMediaElement) {
        audio.pause();
        stop();
      }
    };
    document.addEventListener('play', detect, true);
    return () => document.removeEventListener('play', detect, true);
  }, [stop]);
  return <div className="da-solo">
    <div className="dd-between"><span>单独试听 · 原始素材</span>
      <IconButton title="关闭试听" onClick={stop}><X/></IconButton></div>
    <audio ref={ref} aria-label={'试听' + asset.name} controls autoPlay onPlay={pause} preload="auto"
      src={studio.media(project.id, asset.path)} onError={() => setError(true)}/>
    {error && <small role="alert">无法读取这段声音，请检查文件格式和位置。</small>}
  </div>;
}

function Fader({ track, set }: { track: Track; set(values: Partial<Track>): void }) {
  const [gain, adjust] = useState(track.gain);
  const [start, move] = useState(String(track.start));
  useEffect(() => adjust(track.gain), [track.gain]);
  useEffect(() => move(String(track.start)), [track.start]);
  const save = () => { if (gain !== track.gain) set({ gain }); };
  return <div className="da-adjust">
    <label>
      <input type="range" min="0" max="2" step=".01" value={gain} aria-label={tracks[track.kind] + '音量'}
        onChange={e => adjust(e.currentTarget.valueAsNumber)}
        onPointerUp={save} onKeyUp={save} onBlur={save} onPointerCancel={() => adjust(track.gain)} />
      <output>{Math.round(100 * gain)}%</output>
    </label>
    <label title="从成片的第几秒开始播放这条音轨">起点
      <input type="number" step=".01" min="0" aria-label={tracks[track.kind] + '起点（秒）'} value={start}
        onChange={e => move(e.currentTarget.value)} onKeyDown={e => {
          if (e.key === 'Enter') e.currentTarget.blur();
          if (e.key === 'Escape') move(String(track.start));
        }} onBlur={e => {
          const value = e.currentTarget.valueAsNumber;
          if (Number.isFinite(value) && value >= 0 && value !== track.start) set({ start: value });
          else move(String(track.start));
        }}/>秒
    </label>
  </div>;
}

export function AudioPanel({ project, patch, run, update, pause }: Common & { pause: () => void }) {
  const [preview, inspect] = useState<Asset>();
  const [solo, listen] = useState<string>();
  const [busy, lock] = useState(false);
  const [making, make] = useState(false);
  const [created, added] = useState<Track>();
  const [undo, remember] = useState<Track>();
  const [gains, restoreGains] = useState<Map<string,number>>();
  useEffect(() => { restoreGains(undefined); remember(undefined); }, [project.selected]);
  const current = useRef(project.tracks);
  const pending = useRef(0);
  const mixing = project.jobs.some(job => job.type === 'preview' && running(job));
  const picture = selected(project);
  const canMix = !!picture || !!project.live || project.assets.some(a => a.type !== 'audio');
  const available = project.assets.filter(asset => canHear(asset) && !unavailable(project, asset));
  useLayoutEffect(() => {
    if (!pending.current) current.current = project.tracks;
  }, [project.tracks]);

  async function save(next: Track[]) {
    current.current = next;
    ++pending.current;
    const updated = await patch({ tracks: next });
    if (!--pending.current) current.current = updated?.tracks ?? project.tracks;
  }
  function change(id: string, values: Partial<Track>) {
    void save(current.current.map(track => track.id === id ? { ...track, ...values } : track));
  }
  function add(asset: Asset) {
    const kind = current.current.length || picture && picture.path !== asset.path ? 'music' : 'original';
    void save(appendTrack({...project,tracks:current.current}, { id: crypto.randomUUID(), assetId: asset.id, kind, gain: 1, start: 0, muted: false }));
  }
  function audition(id: string) {
    pause();
    listen(solo === id ? undefined : id);
  }
  async function importMedia() {
    lock(true);
    await update(() => studio.addAsset(project.id));
    lock(false);
  }

  return <section className="da-panel" aria-label="声音与素材">
    <div className="dd-between da-heading">
      <h3>混音 · {project.tracks.length} 轨</h3>
      <button className="dd-text" disabled={busy} onClick={() => { pause(); listen(undefined); make(true); }}>
        <Microphone/>本机制作</button>
      <button className="dd-text" disabled={busy} onClick={importMedia}><Plus/>{busy ? '导入中…' : '导入素材'}</button>
    </div>
    {making && <LocalSound project={project} update={update} close={() => make(false)} added={added}/>}
    {created && project.tracks.some(t => t.id === created.id) && <div className="dd-between da-added" role="status">
      <span>已添加{tracks[created.kind]}轨</span>
      <button className="dd-text" onClick={() => audition(created.id)}><Headphones/>{solo === created.id ? '停止试听' : '试听'}</button>
      <IconButton title="关闭提示" onClick={() => added(undefined)}><X/></IconButton>
    </div>}
    {project.missing?.length ? <div className="da-missing">
      <b><WarningCircle/>找不到 {project.missing.length} 处文件或目录</b>
      <details><summary>查看位置</summary>{project.missing.map(item => <code key={item}>{item}</code>)}</details>
      <p>可重新导入素材并在对应音轨中替换。原工程已移动时，请重新指定目录。</p>
      {linked(project) && <button onClick={() => update(() => studio.relink(project.id))}><Link/>重新定位工程</button>}
    </div> : null}
    {project.tracks.length === 0 ? <p className="dd-help">
      {picture ? '目前使用影片自带的声音。叠加音轨时，已识别的原声会一并加入混音。' :
        '导入一段歌曲、旁白或音效，就能在画面出现之前先听声音。'}
    </p> : <p className="dd-help">播放和导出使用以下音轨。耳机键可单听原始素材，扬声器键可关闭该轨。</p>}
    {project.tracks.length > 1 && <div className="dd-between">
      <button className="dd-text" title="按用途调整各轨音量，有配音时降低配乐和原声，保留静音设置" onClick={() => {
        restoreGains(new Map(current.current.map(t => [t.id,t.gain])));
        void save(balanceTracks(current.current));
      }}><SlidersHorizontal/>自动混音</button>
      {gains ? <button className="dd-text" onClick={() => {
        void save(current.current.map(t => ({...t,gain:gains.get(t.id) ?? t.gain})));
        restoreGains(undefined);
      }}>恢复之前的音量</button> : <small>按用途平衡音量，配音优先</small>}
    </div>}
    {project.tracks.map(track => {
      const asset = project.assets.find(a => a.id === track.assetId);
      const missing = !asset || unavailable(project, asset);
      const set = (values: Partial<Track>) => change(track.id, values);
      const active = solo === track.id;
      return <div key={track.id} className={'da-strip' + (track.muted ? ' muted' : '')}>
        <div className="dd-between">
          <select aria-label="音轨用途" value={track.kind} onChange={e => set({ kind: e.currentTarget.value as TrackKind })}>
            {Object.entries(tracks).map(([id,label]) => <option value={id} key={id}>{label}</option>)}
          </select>
          <div className="da-actions">
            <IconButton title={active ? '停止试听' : '单独试听'} aria-pressed={active}
              disabled={!!missing} onClick={() => audition(track.id)}><Headphones/></IconButton>
            <IconButton title={track.muted ? '取消静音' : '静音此轨'} aria-pressed={track.muted} onClick={() => set({ muted: !track.muted })}>
              {track.muted ? <SpeakerSlash/> : <SpeakerHigh/>}</IconButton>
            <IconButton title="移除音轨，保留素材" onClick={() => {
              remember(track);
              void save(current.current.filter(t => t.id !== track.id));
            }}><Trash/></IconButton>
          </div>
        </div>
        <select aria-label={'替换' + tracks[track.kind] + '素材'} title={asset?.name} value={track.assetId}
          onChange={e => { listen(undefined); set({ assetId: e.currentTarget.value }); }}>
          {(!asset || !available.some(a => a.id === track.assetId)) &&
            <option value={track.assetId}>{asset?.name || '素材缺失'}</option>}
          {available.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
        <Fader track={track} set={set}/>
        {active && asset && !missing && <Solo project={project} asset={asset} pause={pause} stop={() => listen(undefined)}/>}
        {missing && <small className="da-warning">找不到音源，请替换素材。</small>}
        {!!picture?.duration && track.start >= picture.duration && <small className="da-warning">起点超出已选影片时长，导出时将听不到该轨。</small>}
      </div>;
    })}
    {undo && !project.tracks.some(track => track.id === undo.id) && <div className="dd-between">
      <small>已移除{tracks[undo.kind]}轨，素材保留</small>
      <button className="dd-text" onClick={() => { void save([...current.current, undo]); remember(undefined); }}>撤销</button>
    </div>}
    <button className="da-mix" disabled={mixing || busy || !canMix}
      onClick={() => { pause(); listen(undefined); void run(() => studio.preview(project.id), '已提交预览任务，完成后可在版本中查看'); }}>
      <SlidersHorizontal/>{mixing ? '正在生成预览…' : '生成混音预览'}
    </button>
    {!canMix && <small>可先试听混音。加入图片或视频后，就能生成带画面的预览。</small>}
    <div className="dd-between"><h3>作品素材 · {project.assets.length}</h3>
      <button className="dd-text" onClick={() => run(() => studio.reveal(project.id))}>打开目录</button></div>
    {!project.assets.length && <small>可导入音频、视频和图片。新音频会自动加入混音。</small>}
    {project.assets.map(asset => {
      const missing = !!unavailable(project, asset);
      const active = asset.id === solo;
      return <div className="da-asset" key={asset.id}>
        <button disabled={missing} title={asset.name} className="dd-text" onClick={() => {
          pause();
          if (asset.type === 'audio') audition(asset.id);
          else { listen(undefined); inspect(asset); }
        }}>
          {asset.type === 'audio' ? <FileAudio/> : asset.type === 'image' ? <ImageSquare/> : <FilmStrip/>}
          <span>{asset.name}<small>{missing ? '文件缺失' : types[asset.type]}
            {!!asset.duration && asset.type !== 'image' && ' · ' + time(asset.duration)}</small></span>
        </button>
        {canHear(asset) && <IconButton disabled={missing} title="添加为独立音轨" onClick={() => add(asset)}><Plus/></IconButton>}
        {active && !missing && <Solo project={project} asset={asset} pause={pause} stop={() => listen(undefined)}/>}
      </div>;
    })}
    {preview && <Dialog title={preview.name} close={() => inspect(undefined)} wide>
      <div className="da-view">{preview.type === 'image' ? <img src={studio.media(project.id, preview.path)} alt={preview.name}/> :
        <video controls preload="metadata" src={studio.media(project.id, preview.path)}/>}</div>
    </Dialog>}
  </section>;
}
