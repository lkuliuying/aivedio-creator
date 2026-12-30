import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowClockwise, ArrowRight, ArrowsLeftRight, Check, FilmSlate, FolderOpen, Plus,
  Star, TextAlignLeft, WarningCircle, X,
} from '@phosphor-icons/react';
import type { AgentInfo, Project, SyncPlan, Version, VersionReviewStatus } from '../../../shared/desktop.ts';
import { categoryKey, MAX_CATEGORY_LENGTH, UNCATEGORIZED_LABEL, validateCategoryName } from '../../../shared/categories.ts';
import { INLINE_REVEAL_VARIANTS } from '../lib/motion.ts';
import { useShortcuts } from '../lib/shortcuts.ts';
import { Select } from '../ui/Select/Select.tsx';
import crewStyles from '../features/crew/Crew.module.css';
import type { Common } from './model.ts';
import {
  agents, exportTransformNotices, kinds, linked, lyricsSummary, message, running, selected, stages, stamp,
  versionStatusInfo,
} from './model.ts';
import styles from './ProjectDialog.module.css';
import { Dialog, DialogCloseButton, IconButton, when } from './ui.tsx';

const studio = window.studio!;
const autonomy = {
  ask: ['逐步确认', '每一步制作都先交给你确认。'],
  key: ['关键节点确认', '创意方向、样片和最终成片由你确认。'],
  auto: ['连续制作', '连续推进至完整候选，最后由你验收。'],
} as const;
const stageOrder: Project['stage'][] = ['idea', 'sample', 'film', 'approved'];
const sizePresets = [
  ['', '沿用原尺寸', '原始比例'],
  ['1920x1080', '1080p', '16:9 横屏'],
  ['1280x720', '720p', '16:9 轻量'],
  ['3840x2160', '4K UHD', '16:9 超清'],
  ['1080x1920', '1080p 竖屏', '9:16 竖幅'],
] as const;

export function TeamPanel({ project: p, patch, agents: available }: Common & { agents: AgentInfo[] }) {
  return <>
    <div className="dd-panel-intro">
      <div className="dd-between">
        <h3>制作班底</h3>
        <small className="dd-panel-count">{p.team.length} 名成员</small>
      </div>
      <p className="dd-help">{p.team.length > 1
        ? '主创汇总交稿，手记可选单独交办或并行比稿。'
        : '默认单独交办，加入新成员后由星标主创分工。'}</p>
    </div>

    <div className="dd-team-list">
      {Object.entries(agents).map(([id, name]) => {
        const index = p.team.findIndex(t => t.agent === id);
        const member = p.team[index];
        const info = available.find(a => a.id === id);
        return <div key={id} className={'dd-member' + (member ? ' joined' : '')}>
          <div className={`dd-member-head ${crewStyles.member}`}>
            {!info && <span className="dd-dot off" title="未检测到" />}
            <b>{name}</b>
            {index === 0 && <span className="dd-pill">主创</span>}
            {info?.available ? (
              <span className="dd-pill ok" title={info.version}><Check size={12} weight="bold" aria-hidden="true" />已就绪</span>
            ) : info ? (
              <span className="dd-pill muted" title={info.error}>未检测到</span>
            ) : null}
            {member && <IconButton className="dd-star-btn" title={index === 0 ? name + ' 是主创' : '设 ' + name + ' 为主创'} aria-pressed={index === 0}
              onClick={() => index > 0 && patch({ team: [member, ...p.team.filter(m => m !== member)] })}>
              <Star weight={index === 0 ? 'fill' : 'regular'} />
            </IconButton>}
            <IconButton title={member ? '移出团队' : '加入团队'} disabled={!!member && p.team.length === 1}
              onClick={() => patch({
                team: member ? p.team.filter(m => m !== member)
                  : [...p.team, { agent: id as keyof typeof agents, role: '制作' }],
              })}>{member ? <X /> : <Plus />}</IconButton>
          </div>
          {member && <input className="dd-member-role" key={member.role} aria-label={name + ' 的职责'}
            placeholder="填写职责，如主创、分镜、制作、评审" defaultValue={member.role} maxLength={100}
            onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur(); }}
            onBlur={e => {
              const role = e.currentTarget.value.trim();
              if (!role) e.currentTarget.value = member.role;
              if (role && role !== member.role) void patch({ team: p.team.map(m => m === member ? { ...m, role } : m) });
            }} />}
        </div>;
      })}
    </div>

    <hr />
    <div className="dd-panel-intro">
      <h3>自主程度</h3>
      <p className="dd-help">可随时叫停，重大分歧、采用和写回由你决定。</p>
    </div>
    <div className="dd-autonomy">{(Object.keys(autonomy) as Project['autonomy'][]).map(k =>
      <button key={k} aria-pressed={p.autonomy === k} onClick={() => patch({ autonomy: k })}>
        <span><b>{autonomy[k][0]}</b><small>{autonomy[k][1]}</small></span>
        {p.autonomy === k && <Check weight="bold" />}
      </button>)}
    </div>

    <hr />
    {p.grants.length > 0 ? <>
      <div className="dd-panel-intro">
        <h3>历史素材授权记录</h3>
        <p className="dd-help">仅作历史登记保留，不自动拦截 CLI 调用；任务内容及所选附件可能由对应模型服务处理，请勿提交未经授权的敏感素材。</p>
      </div>
      {p.grants.map(g => <div key={g.service + '-' + g.category} className="dd-between dd-grant-row">
        <span>{g.service} · {g.category}</span>
        <button className="dd-text" onClick={() => patch({ grants: p.grants.filter(x => x !== g) })}>撤销</button>
      </div>)}
    </> : (
      <p className="dd-help">协作通过本机已配置的 CLI 执行。任务内容及所选附件可能由对应模型服务处理，请勿提交未经授权的敏感素材。</p>
    )}
  </>;
}

export function Versions({
  project: p, run, patch, version, compare, watch, pair, adopt, revise, reviewVersions, restoreApproved,
}: Common & {
  version?: Version; compare?: Version; watch: (v: Version) => void; pair: (v?: Version) => void;
  adopt: (v: Version) => void; revise: (versions: Version[]) => Promise<void> | void;
  reviewVersions: (versionIds: string[], status: VersionReviewStatus) => Promise<void>;
  restoreApproved: () => Promise<void>;
}) {
  const [rejecting, setRejecting] = useState(false);
  const stageIdx = stageOrder.indexOf(p.stage);
  const { label } = useShortcuts();
  const switchKeys = [label('compare-a') && label('compare-a') + ' 看 A', label('compare-b') && label('compare-b') + ' 看 B',
    label('peek') && '按住 ' + label('peek') + ' 暂看 B'].filter(Boolean);
  const previewBusy = p.jobs.some(j => j.type === 'preview' && running(j));
  const hasMasterInPair = !!version && !!compare && (version.id === p.selected || compare.id === p.selected);

  return <>
    <div className="dd-between">
      <h3>画面版本</h3>
      <small className="dd-panel-count">{p.versions.length} 个版本</small>
    </div>
    <div className="dd-ver-actions">
      <button disabled={previewBusy} onClick={() => run(() => studio.preview(p.id), '预览任务已交给后台')}>
        <FilmSlate />{previewBusy ? '渲染中…' : '生成预览'}
      </button>
      <button title="选择可信的 JSON 制作稿，在本机绘制为独立候选" onClick={() => run(() => studio.receive(p.id))}>
        <FolderOpen />导入制作稿
      </button>
    </div>

    {p.versions.length === 0 && <p className="dd-help">导入素材后可生成一版预览，或直接交办团队制作，交回的所有候选都会保留在这里。</p>}

    <AnimatePresence initial={false}>
      {compare && version && (
        <motion.div
          key="compare-note"
          className="dd-note"
          variants={INLINE_REVEAL_VARIANTS}
          initial="hidden"
          animate="visible"
          exit="exit"
        >
          <div className="dd-between">
            <b>同声对比中</b>
            <IconButton title="结束对比" onClick={() => pair()}><X /></IconButton>
          </div>
          <div className="dd-compare-pair">
            <div><i className="dd-ab-dot a">A</i><span title={version.label}>{version.label}</span></div>
            <div><i className="dd-ab-dot b">B</i><span title={compare.label}>{compare.label}</span></div>
          </div>
          <small>{switchKeys.length > 0 && switchKeys.join('，') + '。'}全程沿用 A 的时钟与声音。</small>
          <div className="dd-row">
            <button disabled={rejecting} onClick={() => watch(compare)}><ArrowsLeftRight />交换 A / B</button>
            <button disabled={rejecting} onClick={async () => {
              setRejecting(true);
              try { await revise([version, compare]); }
              finally { setRejecting(false); }
            }}>{hasMasterInPair ? '退回候选，保留主版' : '两版都退回'}</button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>

    {p.versions.toSorted((a, b) => b.created - a.created).map(v => {
      const isSelected = v.id === p.selected;
      const isWatching = v.id === version?.id;
      const isCompare = v.id === compare?.id;
      const status = versionStatusInfo(p, v);
      const isRejected = status.kind === 'rejected';
      const isPending = status.kind === 'pending';
      return <article key={v.id} className={'dd-version' + (isWatching ? ' watching' : isCompare ? ' comparing' : '') + (isRejected ? ' rejected' : '')}>
        <button className="dd-version-button" aria-pressed={isWatching} onClick={() => watch(v)}>
          <span className="dd-version-thumb">
            {v.poster ? <img alt="" src={studio.media(p.id, v.poster)} /> : <FilmSlate size={22} />}
          </span>
          <span className="dd-version-info">
            <strong>{v.label}</strong>
            <span className="dd-version-badges">
              {isSelected && <span className="dd-pill ok"><Check size={11} weight="bold" aria-hidden="true" />{status.label}</span>}
              {isWatching && compare && <span className="dd-pill running">A 当前</span>}
              {isCompare && <span className="dd-pill compare-b">B 对照</span>}
              {isRejected && <span className="dd-pill rejected">{status.label}</span>}
              {isPending && <span className="dd-pill pending">{status.label}</span>}
              {!isSelected && !isCompare && status.kind === 'reviewed' && (isWatching
                ? <span className="dd-pill running">当前预览</span>
                : <span className="dd-pill muted">{status.label}</span>)}
              <small>{when(v.created)}</small>
            </span>
          </span>
        </button>
        {stamp(v) && <span className="dd-version-spec">{stamp(v)}</span>}
        {v.note && <details><summary>制作说明</summary><p>{v.note}</p></details>}
        <div className="dd-row">
          {!isSelected && <button className="dd-adopt-inline" onClick={() => adopt(v)}><Check weight="bold" />采用</button>}
          {version && v.id !== version.id && <button aria-pressed={isCompare} onClick={() => pair(isCompare ? undefined : v)}>
            {isCompare ? '取消对照' : '设为对照'}
          </button>}
          {!isSelected && (isRejected ? (
            <button className="dd-text" onClick={() => { void reviewVersions([v.id], 'pending'); }}>恢复候选</button>
          ) : (
            <button className="dd-text" onClick={() => { void reviewVersions([v.id], 'rejected'); }}>退回</button>
          ))}
          <button className="dd-text" onClick={() => revise([v])}>返修</button>
        </div>
      </article>;
    })}

    <div className="dd-stage-card">
      <div className="dd-between">
        <h3>导演签核</h3>
        {p.stage === 'approved' && <span className="dd-pill ok">{stages[p.stage]}</span>}
      </div>
      <div className="dd-pipeline" aria-label="制作阶段进度">
        {stageOrder.map((st, idx) => (
          <div key={st} aria-current={idx === stageIdx ? 'step' : undefined}
            className={'dd-pipe-step' + (idx < stageIdx ? ' passed' : idx === stageIdx ? ' current' : '')}>
            <div className="dd-pipe-bar" />
            <span>{idx < stageIdx && <Check size={11} weight="bold" aria-hidden="true" />}{stages[st]}</span>
          </div>
        ))}
      </div>
      {p.approvedSnapshot && p.stage !== 'approved' && (
        <div className="dd-between dd-snapshot-bar">
          <small title={`上次定稿：${p.approvedSnapshot.versionLabel}`}>
            定稿快照：{p.approvedSnapshot.versionLabel}
          </small>
          <button type="button" className="dd-text" onClick={() => { void restoreApproved(); }}>
            <ArrowClockwise size={13} />恢复定稿
          </button>
        </div>
      )}
      <div className="dd-row">
        {p.stage === 'idea' && <button className="dd-primary" onClick={() => patch({ stage: 'sample' })}>方向通过，进入样片</button>}
        {p.stage === 'sample' && <button className="dd-primary" disabled={!p.selected} onClick={() => patch({ stage: 'film' })}>样片通过，进入全片</button>}
        {p.stage === 'film' && <button className="dd-primary" disabled={!p.selected || version?.id !== p.selected} onClick={() => patch({ stage: 'approved' })}>通过当前成片</button>}
        {p.stage !== 'idea' && <button className="dd-text" onClick={() => patch({
          stage: p.stage === 'approved' ? 'film' : p.stage === 'film' ? 'sample' : 'idea',
        })}>返回上一步</button>}
      </div>
    </div>
  </>;
}

type Close = { close: () => void };

export function ProjectDialog({ project: p, close, patch, run, sync, update, categories, onCreateCategory, onDelete }: Common & Close & {
  categories: string[];
  onCreateCategory: (name: string) => Promise<boolean>;
  onDelete?: () => void;
  sync?: () => void;
}) {
  const [title, rename] = useState(p.title);
  const [brief, write] = useState(p.brief);
  const [category, setCategory] = useState(() => categories.find(name => categoryKey(name) === categoryKey(p.category ?? '')) ?? '');
  const [newCategory, setNewCategory] = useState<string>();
  const [categoryError, setCategoryError] = useState('');
  const [saving, setSaving] = useState(false);
  const [lyricsBusy, setLyricsBusy] = useState(false);
  const [lyricsNotice, setLyricsNotice] = useState('');
  const busy = saving || lyricsBusy;

  function editCategory(value?: string) {
    setNewCategory(value);
    setCategoryError('');
  }
  async function addCategory() {
    if (busy) return;
    setSaving(true);
    try {
      const name = validateCategoryName(newCategory);
      if (await onCreateCategory(name)) {
        setCategory(name);
        editCategory();
      } else setCategoryError('未能新建分类，请重试');
    } catch (error) {
      setCategoryError(message(error));
    } finally {
      setSaving(false);
    }
  }
  async function changeLyrics(action: 'set' | 'clear') {
    setLyricsBusy(true);
    setLyricsNotice('');
    const changed = await update(() => action === 'set' ? studio.setLyrics(p.id) : studio.clearLyrics(p.id));
    setLyricsBusy(false);
    if (changed) setLyricsNotice(action === 'set' ? '已导入歌词' : '已移除歌词');
  }
  return <Dialog title="作品信息与工程" subtitle={`${kinds[p.kind]} · ${stages[p.stage]}`} close={close} busy={busy}>
    <div className="dd-form" inert={busy || undefined}>
      <label>作品名称<input className={styles.title} value={title} onChange={e => rename(e.target.value)} /></label>
      <div className={styles.category}>
        <div className={styles.row}>
          <label>所属分类
            <Select ariaLabel="所属分类" value={category} onChange={setCategory} disabled={busy}
              options={[{ value: '', label: UNCATEGORIZED_LABEL }, ...categories.map(name => ({ value: name, label: name }))]} />
          </label>
          <button type="button" className="dd-text" aria-expanded={newCategory !== undefined}
            onClick={() => editCategory(newCategory === undefined ? '' : undefined)}><Plus size={14} />新建分类</button>
        </div>
        {newCategory !== undefined && <form className={styles.row} onSubmit={e => { e.preventDefault(); void addCategory(); }}>
          <input autoFocus aria-label="新分类名称" placeholder="输入新分类名称" value={newCategory}
            maxLength={MAX_CATEGORY_LENGTH} onChange={e => editCategory(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
                e.preventDefault();
                e.stopPropagation();
                editCategory();
              }
            }} />
          <button type="submit">添加</button>
          <button type="button" className="dd-text" onClick={() => editCategory()}>取消</button>
        </form>}
        {categoryError && <p role="alert" className="dd-warning">{categoryError}</p>}
      </div>
      <label>创作要求与简报<textarea rows={4} value={brief} onChange={e => write(e.target.value)} /></label>
      {(p.kind === 'music' || p.lyrics) && <div className="dd-lyrics">
        <div className="dd-between">
          <div className="dd-row">
            <span className="dd-help">歌词文件</span>
            <small role="status">{lyricsNotice}</small>
          </div>
          <div className="dd-row">
            <button disabled={lyricsBusy} onClick={() => changeLyrics('set')}>{p.lyrics ? '更换歌词' : '导入歌词'}</button>
            {p.lyrics && <button className="dd-danger-ghost" disabled={lyricsBusy} onClick={() => changeLyrics('clear')}>移除</button>}
          </div>
        </div>
        {p.lyrics && <div className="dd-lyrics-summary">
          <TextAlignLeft size={18} />
          <b title={p.lyrics.name}>{p.lyrics.name}</b>
          <small>{lyricsSummary(p.lyrics)}</small>
        </div>}
      </div>}
      <div className="dd-between">
        <span className="dd-help">工作区工程目录</span>
        <button onClick={() => run(() => studio.reveal(p.id))}><FolderOpen />打开工作目录</button>
      </div>
      {p.location && <p className="dd-path" title={p.location}>{p.location}</p>}
      {p.source && p.source !== p.location && <p className="dd-path" title={p.source}>{linked(p) ? '原工程' : '工程副本'}：{p.source}</p>}
      {!!p.missing?.length && <div className="dd-sync">
        <b className="dd-warning">缺失的素材或引用（{p.missing.length}）</b>
        {p.missing.map(ref => <code key={ref}>{ref}</code>)}
      </div>}
      {(p.legacy || linked(p)) && <div className="dd-row">
        {p.legacy && <button onClick={() => run(() => studio.legacy(p.id))}>打开兼容审片</button>}
        {linked(p) && <button onClick={() => update(() => studio.relink(p.id))}>重新定位原目录</button>}
        {linked(p) && sync && <button onClick={sync}>写回与恢复</button>}
      </div>}
    </div>
    <footer>
      {onDelete && <button type="button" className={styles.deleteBtn}
        disabled={busy} onClick={onDelete}>删除作品</button>}
      <DialogCloseButton disabled={busy}>取消</DialogCloseButton>
      <button className="dd-primary" disabled={!title.trim() || busy} onClick={async () => {
        setSaving(true);
        if (await patch({ title: title.trim(), brief, category })) close();
        else setSaving(false);
      }}>保存更改</button>
    </footer>
  </Dialog>;
}

export function SyncDialog({ project: p, close, run }: Pick<Common, 'project' | 'run'> & Close) {
  const [plan, result] = useState<SyncPlan>();
  const [restore, undo] = useState(false);
  const [busy, lock] = useState(false);
  const version = selected(p);
  const sync = async (apply: boolean) => {
    if (!version || busy) return;
    lock(true);
    const next = await run(() => studio.sync(p.id, version.id, apply));
    result(next);
    lock(false);
  };
  return <Dialog
    title={restore ? '恢复上次写回前的文件' : '写回原工程'}
    subtitle="采用与导出均独立于原目录，仅在此处核对并显式同步源码"
    close={close}
    busy={busy}>
    <div className="dd-form">
      <p className="dd-path">{p.source}</p>
      {restore ? <p className="dd-help">将还原上次写回前的文件，并撤销当时新增的文件。若写回后原目录又有手动修改，恢复会自动暂停以防覆盖。</p> : <>
        <div className="dd-between dd-sync-version">
          <h3>当前采用版本</h3>
          <span className="dd-pill ok">{version?.label ?? '尚未采用画面版本'}</span>
        </div>
        <p className="dd-help">只同步采用版对原工程源码的改动。独立制作稿的绘制页、视频和混音留在作品库。共享文件可能影响其他镜头，请先检查文件清单。</p>
        {plan && <div className="dd-sync">
          {plan.backup ? <p className="dd-ok">已写回完成，备份保存在 {plan.backup}</p> :
            plan.conflicts.length ? <p className="dd-warning">原工程存在独立改动冲突，已停止整批写回。</p> :
            !plan.files.length ? <p>没有需要写回的源码变动。</p> : <h3>将写回以下 {plan.files.length} 个文件</h3>}
          {plan.files.map(file => <code key={file} className={plan.conflicts.includes(file) ? 'dd-warning' : ''}>{file}</code>)}
        </div>}
      </>}
    </div>
    <footer>
      <button className="dd-text" style={{ marginRight: 'auto' }} disabled={busy} onClick={() => undo(!restore)}>
        <ArrowClockwise />{restore ? '返回写回' : '恢复上次备份'}
      </button>
      <DialogCloseButton disabled={busy}>关闭</DialogCloseButton>
      {restore ? <button className="dd-primary" disabled={busy} onClick={async () => {
        lock(true);
        if (await run(async () => { await studio.restore(p.id); return true; }, '已恢复上一次备份')) close();
        lock(false);
      }}>确认恢复</button> : plan?.files.length && !plan.conflicts.length && !plan.backup ?
        <button className="dd-primary" disabled={busy} onClick={() => sync(true)}>确认写回</button> :
        <button className="dd-primary" disabled={!version?.jobId || busy} onClick={() => sync(false)}>检查改动清单</button>}
    </footer>
  </Dialog>;
}

export function ExportDialog({ project: p, close, run, tasks }: Common & Close & { tasks: () => void }) {
  const version = selected(p);
  const [fps, rate] = useState('');
  const [size, resize] = useState('');
  const [busy, lock] = useState(false);
  const count = p.tracks.filter(t => !t.muted && t.gain > 0).length;
  const notices = exportTransformNotices(version, size);

  return <Dialog title="导出成片" subtitle="输出标准 H.264 / AAC MP4 文件，导出与写回原工程相互独立" close={close} busy={busy}>
    <div className="dd-form">
      {version ? <>
        <div className="dd-export-summary">
          <span className="dd-version-thumb">
            {version.poster ? <img alt="" src={studio.media(p.id, version.poster)} /> : <FilmSlate size={24} />}
          </span>
          <div className="dd-version-info">
            <strong>{version.label}</strong>
            <span className="dd-version-spec">{stamp(version)}</span>
            <small>{p.tracks.length ? (count ? `混音输出：${count} 条启用音轨` : '所有音轨已静音，将导出无声视频') : '音频输出：保留视频原有声音'}</small>
          </div>
        </div>

        <label>画面尺寸预设
          <div className="dd-preset-grid" role="group" aria-label="画面尺寸">
            {sizePresets.map(([val, name, sub]) => (
              <button key={val || 'orig'} type="button" aria-pressed={size === val} onClick={() => resize(val)}>
                <span>{name}</span>
                <small>{sub}</small>
              </button>
            ))}
          </div>
        </label>

        {notices.length > 0 && (
          <div className="dd-export-notices" role="status">
            {notices.map((item, idx) => (
              <p key={idx} className={'dd-export-notice ' + item.tone}>
                <WarningCircle size={14} weight="fill" aria-hidden="true" />
                <span>{item.text}</span>
              </p>
            ))}
          </div>
        )}

        <label>输出帧率
          <div className="dd-preset-grid fps" role="group" aria-label="帧率">
            {['', '24', '25', '30', '50', '60'].map(f => (
              <button key={f || 'orig'} type="button" aria-pressed={fps === f} onClick={() => rate(f)}>
                <span>{f ? f : '原帧率'}</span>
                {f && <small>fps</small>}
              </button>
            ))}
          </div>
        </label>

        <p className="dd-help">将按此刻已采用的版本与混音配置导出 MP4。导出在后台进行，你可以继续审片，完成后在「任务」中回看或定位文件。</p>
      </> : <p className="dd-none">请先在右侧「版本」面板中采用一版影片，再导出成片。</p>}
    </div>
    <footer>
      <DialogCloseButton disabled={busy}>取消</DialogCloseButton>
      <button className="dd-primary" disabled={!version || busy} onClick={async () => {
        lock(true);
        const [width, height] = size.split('x').map(Number);
        const done = await run(() => studio.exportFilm(p.id, { ...(fps && { fps: Number(fps) }), ...(size && { width, height }) }));
        lock(false);
        if (done) { close(); tasks(); }
      }}>选择保存位置<ArrowRight weight="bold" /></button>
    </footer>
  </Dialog>;
}
