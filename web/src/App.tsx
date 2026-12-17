// 应用外壳：作品下拉框 + 读取选中作品的详情和时间轴，交给工作台。
import { useEffect, useState } from 'react';
import type { ProjectDetail, ProjectSummary } from '../../shared/api.ts';
import type { TimelineData } from '../../shared/timeline.ts';
import { api } from './api.ts';
import { errText } from './hooks.ts';
import { Workbench } from './Workbench.tsx';

const LAST_PROJECT_KEY = 'studio.lastProject';

type Loaded = { state: 'loading' } | { state: 'error'; message: string } | { state: 'ok'; project: ProjectDetail; timeline: TimelineData };

export function App() {
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' });

  useEffect(() => {
    api.projects().then(
      (list) => {
        setProjects(list);
        const last = localStorage.getItem(LAST_PROJECT_KEY);
        const pick = list.find((p) => p.id === last && !p.configError) ?? list.find((p) => !p.configError);
        setSelected(pick?.id ?? null);
      },
      (e: unknown) => setListError(errText(e)),
    );
  }, []);

  useEffect(() => {
    if (!selected) return;
    let alive = true;
    setLoaded({ state: 'loading' });
    Promise.all([api.project(selected), api.timeline(selected)]).then(
      ([project, timeline]) => alive && setLoaded({ state: 'ok', project, timeline }),
      (e: unknown) => alive && setLoaded({ state: 'error', message: errText(e) }),
    );
    return () => { alive = false; };
  }, [selected]);

  const picker = (
    <select
      className="project-picker"
      value={selected ?? ''}
      onChange={(e) => {
        setSelected(e.target.value);
        localStorage.setItem(LAST_PROJECT_KEY, e.target.value);
        e.target.blur();
      }}
    >
      {!selected && <option value="">选择作品…</option>}
      {projects?.map((p) => {
        const todo = p.counts.open + p.counts.returned;
        return (
          <option key={p.id} value={p.id} disabled={!!p.configError}>
            {p.title}
            {todo ? ` · ${todo} 条待处理` : ''}
            {p.configError ? `（配置有误：${p.configError}）` : ''}
          </option>
        );
      })}
    </select>
  );

  if (selected && loaded.state === 'ok' && loaded.project.id === selected) {
    return <Workbench key={selected} project={loaded.project} timeline={loaded.timeline} picker={picker} />;
  }

  return (
    <div className="wb">
      <header className="wb-top">
        <strong>视频工作台</strong>
        {projects && picker}
      </header>
      <main className="center-msg">
        {listError && <p className="error">{listError}</p>}
        {!listError && !projects && <p className="muted">读取作品列表…</p>}
        {projects && projects.length === 0 && <p className="muted">没有找到带 studio/studio.json 的作品。</p>}
        {projects && projects.length > 0 && !selected && <p className="muted">所有作品的配置都有问题，见下拉框里的说明。</p>}
        {selected && loaded.state === 'loading' && <p className="muted">读取作品…</p>}
        {selected && loaded.state === 'error' && <p className="error">{loaded.message}</p>}
      </main>
    </div>
  );
}
