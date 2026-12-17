// P0 骨架：作品列表 + 选中作品的时间轴概要。用来验证前后端按契约接通。
// 真正的预览、时间轴、批注界面在 P1 做。
import { useEffect, useState } from 'react';
import type { ProjectDetail, ProjectSummary } from '../../shared/api.ts';
import type { TimelineData } from '../../shared/timeline.ts';
import { api } from './api.ts';

type Load<T> = { state: 'loading' } | { state: 'ok'; data: T } | { state: 'error'; message: string };

function useLoad<T>(fn: (() => Promise<T>) | null, deps: unknown[]): Load<T> {
  const [v, setV] = useState<Load<T>>({ state: 'loading' });
  useEffect(() => {
    if (!fn) return;
    let alive = true;
    setV({ state: 'loading' });
    fn().then(
      (data) => alive && setV({ state: 'ok', data }),
      (e: unknown) => alive && setV({ state: 'error', message: e instanceof Error ? e.message : String(e) }),
    );
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return v;
}

export function fmtTime(t: number): string {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s.toFixed(2).padStart(5, '0')}`;
}

export function App() {
  const projects = useLoad(() => api.projects(), []);
  const [selected, setSelected] = useState<string | null>(null);

  return (
    <div className="app">
      <header className="topbar">
        <strong>视频工作台</strong>
        <span className="muted">P0 骨架</span>
      </header>
      <main className="body">
        <aside className="sidebar">
          <h2>作品</h2>
          {projects.state === 'loading' && <p className="muted">读取中…</p>}
          {projects.state === 'error' && <p className="error">{projects.message}</p>}
          {projects.state === 'ok' && (
            <ul className="projects">
              {projects.data.map((p) => (
                <ProjectItem key={p.id} p={p} active={p.id === selected} onPick={() => setSelected(p.id)} />
              ))}
              {projects.data.length === 0 && <li className="muted">没有找到带 studio/studio.json 的作品</li>}
            </ul>
          )}
        </aside>
        <section className="content">
          {selected ? <ProjectView id={selected} /> : <p className="muted">从左边选一个作品。</p>}
        </section>
      </main>
    </div>
  );
}

function ProjectItem(props: { p: ProjectSummary; active: boolean; onPick: () => void }) {
  const { p, active, onPick } = props;
  return (
    <li>
      <button className={active ? 'project active' : 'project'} onClick={onPick} disabled={!!p.configError}>
        <span>{p.title}</span>
        <span className="muted small">{p.id}</span>
        {p.configError && <span className="error small">{p.configError}</span>}
      </button>
    </li>
  );
}

function ProjectView({ id }: { id: string }) {
  const detail = useLoad<ProjectDetail>(() => api.project(id), [id]);
  const timeline = useLoad<TimelineData>(() => api.timeline(id), [id]);

  return (
    <div className="project-view">
      {detail.state === 'error' && <p className="error">{detail.message}</p>}
      {detail.state === 'ok' && (
        <dl className="facts">
          <dt>标题</dt>
          <dd>{detail.data.config.title}</dd>
          <dt>成片</dt>
          <dd>
            {fmtTime(detail.data.config.duration)} · {detail.data.config.fps} fps · {detail.data.config.frame.width}×
            {detail.data.config.frame.height}
          </dd>
          <dt>位置</dt>
          <dd className="mono">{detail.data.rootDir}</dd>
          <dt>版本</dt>
          <dd className="mono">
            {detail.data.git ? `${detail.data.git.branch ?? ''} ${detail.data.git.head}${detail.data.git.dirty ? '（有未提交改动）' : ''}` : '不是 git 仓库'}
          </dd>
          <dt>预览</dt>
          <dd>{detail.data.config.previews.map((p) => `${p.label}（${p.type === 'live' ? '实时' : '视频'}）`).join('、')}</dd>
        </dl>
      )}
      <h3>时间轴</h3>
      {timeline.state === 'loading' && <p className="muted">读取中…</p>}
      {timeline.state === 'error' && <p className="error">{timeline.message}</p>}
      {timeline.state === 'ok' && <TimelineSummary t={timeline.data} />}
    </div>
  );
}

function TimelineSummary({ t }: { t: TimelineData }) {
  return (
    <>
      <p>
        音频 {fmtTime(t.audioSpan.start)}–{fmtTime(t.audioSpan.end)} · {t.bpm ? `${t.bpm.toFixed(1)} BPM · ` : ''}
        {t.beats.length} 拍 · {t.cues.length} 条文字 · 包络 {t.envelope ? `${t.envelope.values.length} 点 @ ${t.envelope.rate}/秒` : '无'}
      </p>
      {t.warnings.length > 0 && (
        <details className="warnings">
          <summary>{t.warnings.length} 条转换提示</summary>
          <ul>
            {t.warnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </details>
      )}
      <h4>段落</h4>
      <ol className="sections">
        {t.sections.map((s) => (
          <li key={s.id}>
            <span className="mono">{fmtTime(s.start)}</span> <strong>{s.label}</strong>
            {s.note && s.note !== s.label && <span className="muted"> — {s.note}</span>}
          </li>
        ))}
      </ol>
      <h4>文字条（前 8 条）</h4>
      <ol className="cues">
        {t.cues.slice(0, 8).map((c) => (
          <li key={c.id}>
            <span className="mono">{fmtTime(c.start)}</span>{' '}
            {c.speaker && t.speakers?.[c.speaker] && (
              <span className="speaker" style={{ color: t.speakers[c.speaker].color }}>
                {t.speakers[c.speaker].name}
              </span>
            )}{' '}
            {c.text}
            {c.sub && <span className="muted"> / {c.sub}</span>}
          </li>
        ))}
      </ol>
    </>
  );
}
