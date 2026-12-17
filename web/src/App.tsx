// 应用外壳：作品下拉框 + 读取选中作品的详情和时间轴，交给工作台。
// P2：订阅所有作品的事件——下拉框计数实时更新；AI 标为已改时右上角提示（点了打开那条批注，必要时切换作品）；
// 当前作品的配置变化时静默重读，git 变化时更新版本号，都不卸载工作台（P2 设计稿 3.2、第 5 节）。
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ProjectDetail, ProjectSummary } from '../../shared/api.ts';
import type { TimelineData } from '../../shared/timeline.ts';
import { api, subscribeEvents } from './api.ts';
import { errText, useToasts } from './hooks.ts';
import { actorLabel, aiFixedEntry } from './lib/annotations.ts';
import { Workbench } from './Workbench.tsx';
import type { FocusRequest } from './Workbench.tsx';

const LAST_PROJECT_KEY = 'studio.lastProject';

type Loaded = { state: 'loading' } | { state: 'error'; message: string } | { state: 'ok'; project: ProjectDetail; timeline: TimelineData };

export function App() {
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' });
  const [focus, setFocus] = useState<FocusRequest | null>(null);
  const toasts = useToasts();
  const toast = toasts.push;

  const selectProject = useCallback((id: string) => {
    setSelected(id);
    localStorage.setItem(LAST_PROJECT_KEY, id);
  }, []);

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

  // ---------- 所有作品的事件 ----------
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const listTimer = useRef<number | null>(null);
  const notified = useRef(new Set<string>());

  /** 下拉框计数：批注一有变化就重读作品列表（合并 300 毫秒内的多次变化） */
  const refreshList = useCallback(() => {
    if (listTimer.current !== null) clearTimeout(listTimer.current);
    listTimer.current = window.setTimeout(() => {
      listTimer.current = null;
      api.projects().then(setProjects, () => { /* 下次再说 */ });
    }, 300);
  }, []);

  /** 配置变了：静默重读当前作品，不进入“加载中”，不卸载工作台 */
  const refreshProject = useCallback((id: string) => {
    Promise.all([api.project(id), api.timeline(id)]).then(
      ([project, timeline]) => {
        if (selectedRef.current !== id) return;
        setLoaded({ state: 'ok', project, timeline });
        toast('作品配置有变化，已重新读取');
      },
      (e: unknown) => {
        if (selectedRef.current === id) toast(`作品配置读取失败，继续使用之前的配置：${errText(e)}`, 'error');
      },
    );
    refreshList();
  }, [toast, refreshList]);

  useEffect(() => {
    let opened = false;
    return subscribeEvents(null, {
      onOpen: () => {
        if (opened) refreshList(); // 断线期间可能错过了变化
        opened = true;
      },
      onEvent: (ev) => {
        if (ev.type === 'annotation.changed') {
          refreshList();
          const entry = aiFixedEntry(ev.annotation);
          const key = `${ev.projectId}/${ev.annotation.id}/${ev.annotation.history.length}`;
          if (entry && !notified.current.has(key)) {
            notified.current.add(key);
            const a = ev.annotation;
            const where = ev.projectId === selectedRef.current ? '' : `（${ev.projectId}）`;
            const text = `${actorLabel(entry.actor)} 标为已改${where}：${a.text.trim().slice(0, 24)}${a.text.trim().length > 24 ? '…' : ''}`;
            toast(text, 'notice', () => {
              if (selectedRef.current !== ev.projectId) selectProject(ev.projectId);
              setFocus({ projectId: ev.projectId, annotationId: a.id, seq: Date.now() });
            });
          }
        } else if (ev.type === 'project.config_changed') {
          if (ev.projectId === selectedRef.current) refreshProject(ev.projectId);
          else refreshList();
        } else if (ev.type === 'project.git_changed') {
          if (ev.projectId !== selectedRef.current) return;
          setLoaded((cur) => {
            if (cur.state !== 'ok' || cur.project.id !== ev.projectId) return cur;
            const project = { ...cur.project };
            if (ev.git) project.git = ev.git;
            else delete project.git;
            return { ...cur, project };
          });
        }
      },
    });
  }, [refreshList, refreshProject, selectProject, toast]);

  const picker = (
    <select
      className="project-picker"
      value={selected ?? ''}
      onChange={(e) => {
        selectProject(e.target.value);
        e.target.blur();
      }}
    >
      {!selected && <option value="">选择作品…</option>}
      {projects?.map((p) => {
        const todo = p.counts.open + p.counts.returned;
        const review = p.counts.fixed;
        return (
          <option key={p.id} value={p.id} disabled={!!p.configError}>
            {p.title}
            {todo ? ` · ${todo} 条待处理` : ''}
            {review ? ` · ${review} 条待验收` : ''}
            {p.configError ? `（配置有误：${p.configError}）` : ''}
          </option>
        );
      })}
    </select>
  );

  const toastList = (
    <div className="toasts">
      {toasts.items.map((t) => (
        <div
          key={t.id}
          className={`toast ${t.kind}`}
          title={t.onClick ? '点击打开' : undefined}
          onClick={() => { t.onClick?.(); toasts.dismiss(t.id); }}
        >
          {t.text}
        </div>
      ))}
    </div>
  );

  if (selected && loaded.state === 'ok' && loaded.project.id === selected) {
    return (
      <>
        <Workbench
          key={selected}
          project={loaded.project}
          timeline={loaded.timeline}
          picker={picker}
          toast={toast}
          focus={focus?.projectId === selected ? focus : null}
        />
        {toastList}
      </>
    );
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
      {toastList}
    </div>
  );
}
