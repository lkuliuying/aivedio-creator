import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft, ArrowRight, CaretDown, FileText, FilmStrip, FolderOpen, Lightbulb,
  Microphone, MusicNotes, PencilSimple, TextAlignLeft, Waveform, X,
} from '@phosphor-icons/react';
import type { Kind, LyricsPreview, Project } from '../../../../shared/desktop.ts';
import { UNCATEGORIZED_LABEL } from '../../../../shared/categories.ts';
import { basename, kinds, lyricsSummary, type Run } from '../../director/model.ts';
import { Dialog, DialogCloseButton, IconButton } from '../../director/ui.tsx';
import { creationTitle } from './creationTitle.ts';
import styles from './CreateDialog.module.css';

export const starts = {
  music: [MusicNotes, '选择一首歌', '想讲什么故事？也可以贴入歌词或写下你听到的情绪。', '导入原曲，按节拍与段落编排画面'],
  narration: [Microphone, '选择一段旁白录音', '写下旁白的背景、画面想法或逐字稿。', '以原配音为主轨，同步编排分镜'],
  article: [FileText, '文章原文', '在这里粘贴文章或故事原文。', '拆解文字稿为镜头清单并试拍样片'],
  idea: [Lightbulb, '创作灵感', '例如，末班车开走后，站台上只剩一只等人的小狗。', '从简要构想建立空白工程'],
} as const;
type Start = keyof typeof starts;
export const choices = Object.keys(starts) as Start[];
export const icons = { ...starts, linked: [FolderOpen], video: [FilmStrip] };

const sources = ['idea', 'music', 'narration', 'article'] as const;
const imports = ['linked', 'video'] as const;
const headings = {
  idea: '你想拍什么？', music: '想用哪首歌？', narration: '用哪段旁白？',
  article: '想改编哪篇文章？', linked: '导入工程目录', video: '导入单个视频',
};
type Draft = { title?: string; brief?: string; file?: string; lyrics?: LyricsPreview };

function SaveLocation({ root, directory, change, run }: {
  root: string; directory?: string; change: (dir?: string) => void; run: Run;
}) {
  const [expanded, expand] = useState(false);
  const path = directory || root;
  async function chooseDirectory() {
    const result = await run(() => window.studio!.pickFolder('选择作品保存位置', path));
    if (result) change(result === root ? undefined : result);
  }
  return (
    <div className={styles.location}>
      保存位置
      <div className={styles.directory}>
        <button type="button" aria-expanded={expanded} onClick={() => expand(!expanded)} title={path}>
          <FolderOpen /><span>{directory ? basename(directory) : '默认作品库'}</span><CaretDown />
        </button>
        <button type="button" onClick={chooseDirectory}>更改</button>
        {directory && <button type="button" onClick={() => change()}>默认</button>}
      </div>
      {expanded && <div className={styles.path} tabIndex={0} title={path}>{path}</div>}
    </div>
  );
}

export function Create({ initial, initialBrief = '', categories = [], initialCategory = '', worksRoot, open, close, run }: {
  initial: Kind; initialBrief?: string; worksRoot?: string; open: (p: Project) => void; close: () => void; run: Run;
  categories?: string[]; initialCategory?: string;
}) {
  const [kind, choose] = useState(initial);
  const [category, setCategory] = useState(initialCategory);
  const [previous, remember] = useState<Kind>('idea');
  const [drafts, setDrafts] = useState<Partial<Record<Kind, Draft>>>(() => ({ [initial]: { brief: initialBrief } }));
  const [saveDir, setSaveDir] = useState<string>();
  const [copy, setCopy] = useState(false);
  const [busy, lock] = useState(false);
  const editor = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLButtonElement>(null);
  const { title, brief = '', file, lyrics } = drafts[kind] ?? {};
  const link = kind === 'linked';
  const importing = link || kind === 'video';
  const audio = kind === 'music' || kind === 'narration';
  const info = !importing && starts[kind];
  const fileLabel = link ? '选择工程目录' : kind === 'video' ? '选择视频文件' : starts[kind][1];
  const FileIcon = link ? FolderOpen : audio ? Waveform : FilmStrip;
  const hint = file && !link ? basename(file).replace(/\.[^.]+$/, '') : lyrics?.titleHint || creationTitle(brief);
  const name = title?.trim() || hint;
  const valid = (link || !!name) && (importing || audio ? !!file : kind === 'idea' || !!brief.trim());

  // The native dialog has to be open before its first editor can receive focus.
  useEffect(() => {
    const control = picker.current ?? editor.current;
    control?.focus({ preventScroll: true });
    if (control instanceof HTMLTextAreaElement) {
      control.setSelectionRange(control.value.length, control.value.length);
    }
  }, [kind]);

  function update(fields: Draft) {
    setDrafts(all => ({ ...all, [kind]: { ...all[kind], ...fields } }));
  }
  async function pick() {
    const path = await run(() => window.studio!.pick(link ? 'folder' : audio ? 'audio' : 'video'));
    if (path) update({ file: path });
  }
  async function pickLyrics() {
    const picked = await run(() => window.studio!.pickLyrics());
    if (picked) update({ lyrics: picked });
  }
  async function create() {
    if (!valid || busy) return;
    lock(true);
    const project = await run(() => window.studio!.create({
      title: name, kind, file, brief: importing ? '' : brief.trim(), copy: link && copy,
      ...(kind === 'music' && lyrics ? { lyricsFile: lyrics.path } : {}),
      ...(category ? { category } : {}),
      ...(saveDir ? { saveDir } : {}),
    }));
    lock(false);
    if (project) open(project);
  }

  return (
    <Dialog className={styles.dialog} title={importing ? '打开已有作品' : '新建作品'} close={close} busy={busy}>
      <form onSubmit={event => { event.preventDefault(); void create(); }}>
        <fieldset disabled={busy} className={styles.layout}>
          <nav className={styles.sidebar} aria-label={importing ? '选择导入类型' : '选择创作起点'}>
            {(importing ? imports : sources).map(key => {
              const Icon = key === 'idea' ? PencilSimple : icons[key][0];
              return (
                <button key={key} type="button" aria-pressed={kind === key} onClick={() => choose(key)}>
                  <Icon />{key === 'linked' ? '工程目录' : key === 'video' ? '单个视频' : kinds[key]}
                </button>
              );
            })}
            <div className={styles.switcher}>
              {importing
                ? <button type="button" onClick={() => choose(previous)}><ArrowLeft />返回新建作品</button>
                : <button type="button" onClick={() => { remember(kind); choose('linked'); }}><FolderOpen />导入已有作品</button>}
            </div>
          </nav>
          <div className={styles.panel}>
            <h3>{headings[kind]}</h3>
            <div className={styles.content}>
              {(importing || audio) && (
                <button className={styles.picker} ref={picker} type="button" onClick={pick} title={file}>
                  <FileIcon />
                  <span>
                    <b>{file ? basename(file) : fileLabel}</b>
                    <small>{file ? '点击更换' : link ? '选择包含 studio/studio.json 的文件夹'
                      : audio ? '作为作品的主音轨' : '导入本地视频，进入审片工作台'}</small>
                  </span>
                  <ArrowRight />
                </button>
              )}
              {kind === 'music' && (lyrics ? (
                <div className={styles.lyricsSelected}>
                  <TextAlignLeft />
                  <span title={lyrics.name}>
                    <b>{lyrics.name}</b>
                    <small>{lyricsSummary(lyrics)}</small>
                  </span>
                  <div className={styles.lyricsActions}>
                    <button type="button" onClick={pickLyrics}>更换</button>
                    <IconButton title="移除歌词" onClick={() => update({ lyrics: undefined })}><X /></IconButton>
                  </div>
                </div>
              ) : (
                <button type="button" className={styles.lyricsPicker} onClick={pickLyrics}>
                  <TextAlignLeft />
                  <span>
                    <b>导入歌词（可选）</b>
                    <small>支持 .lrc / .srt / .vtt / .ass / .txt</small>
                  </span>
                  <ArrowRight />
                </button>
              ))}
              {link && (
                <div className={styles.modes} role="radiogroup" aria-label="选择加入方式">
                  <label>
                    <b><input type="radio" name="join" checked={!copy} onChange={() => setCopy(false)} />关联原目录</b>
                    <small>新版本保存在本机工作区，采用和导出不会自动写回原工程。</small>
                  </label>
                  <label>
                    <b><input type="radio" name="join" checked={copy} onChange={() => setCopy(true)} />复制为新作</b>
                    <small>复制到独立工作区自由实验，修改完全不影响原目录。</small>
                  </label>
                </div>
              )}
              {info && (
                <textarea key={kind} ref={editor} aria-label={audio ? '创作要求（可选）' : kind === 'idea' ? '创作灵感（可选）' : info[1]}
                  placeholder={info[2]} value={brief} onChange={event => update({ brief: event.target.value })} />
              )}
            </div>
            <div className={styles.details}>
              <label className={styles.title}>
                作品名称
                <input aria-label="作品名称" value={title ?? hint} maxLength={100}
                  onChange={event => update({ title: event.target.value })}
                  onBlur={() => { if (!title?.trim() && title !== undefined) update({ title: undefined }); }}
                  placeholder={link ? '使用工程中的作品名称' : '自动取名，也可直接填写'} />
              </label>
              <label className={styles.category}>
                所属分类
                <select aria-label="所属分类" value={category} onChange={event => setCategory(event.target.value)}>
                  <option value="">{UNCATEGORIZED_LABEL}</option>
                  {categories.map(name => <option key={name} value={name}>{name}</option>)}
                </select>
              </label>
              {worksRoot && <SaveLocation root={worksRoot} directory={saveDir} change={setSaveDir} run={run} />}
            </div>
            <footer>
              <DialogCloseButton>取消</DialogCloseButton>
              <button type="submit" disabled={!valid || busy}>
                {busy ? '正在准备…' : importing ? '加入作品库' : '创建并进入工作台'}
              </button>
            </footer>
          </div>
        </fieldset>
      </form>
    </Dialog>
  );
}
