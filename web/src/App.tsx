// 应用外壳：作品下拉框 + 读取选中作品的详情和时间轴，交给工作台。
// P2：订阅所有作品的事件——下拉框计数实时更新；AI 标为已改时右上角提示（点了打开那条批注，必要时切换作品）；
// 当前作品的配置变化时静默重读，git 变化时更新版本号，都不卸载工作台（P2 设计稿 3.2、第 5 节）。
import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { ProjectDetail, ProjectSummary } from '../../shared/api.ts';
import type { TimelineData } from '../../shared/timeline.ts';
import { api, subscribeEvents } from './api.ts';
import { errText, useToasts } from './hooks.ts';
import { actorLabel, aiFixedEntry } from './lib/annotations.ts';
import { TOAST_BOTTOM_VARIANTS } from './lib/motion.ts';
import { Workbench } from './Workbench.tsx';
import { Rehearsal } from './rehearsal/Rehearsal.tsx';
import type { FocusRequest } from './Workbench.tsx';

const LAST_PROJECT_KEY = 'studio.lastProject';

type Loaded = { state: 'loading' } | { state: 'error'; message: string } | { state: 'ok'; project: ProjectDetail; timeline: TimelineData };

export function App() {
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' });
  const [focus, setFocus] = useState<FocusRequest | null>(null);
  const [trialUpdate, setTrialUpdate] = useState(0);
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
        const last = new URLSearchParams(location.search).get('trial') ?? localStorage.getItem(LAST_PROJECT_KEY);
        const pick = list.find((p) => p.id === last && !p.configError) ?? list.find((p) => !p.configError);
        setSelected(pick?.id ?? null);
      },
      (e: unknown) => setListError(errText(e)),
    );
  }, []);

  /** 作品详情的请求序号：切换作品和静默重读共用，晚到的旧结果直接丢掉 */
  const loadSeq = useRef(0);

  useEffect(() => {
    if (!selected) return;
    const seq = ++loadSeq.current;
    setLoaded({ state: 'loading' });
    Promise.all([api.project(selected), api.timeline(selected)]).then(
      ([project, timeline]) => seq === loadSeq.current && setLoaded({ state: 'ok', project, timeline }),
      (e: unknown) => seq === loadSeq.current && setLoaded({ state: 'error', message: errText(e) }),
    );
  }, [selected]);

  // ---------- 所有作品的事件 ----------
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const listTimer = useRef<number | null>(null);
  const notified = useRef(new Set<string>());
  useEffect(() => () => { if (listTimer.current !== null) clearTimeout(listTimer.current); }, []);

  /** 下拉框计数：批注一有变化就重读作品列表（合并 300 毫秒内的多次变化） */
  const refreshList = useCallback(() => {
    if (listTimer.current !== null) clearTimeout(listTimer.current);
    listTimer.current = window.setTimeout(() => {
      listTimer.current = null;
      api.projects().then(setProjects, () => { /* 下次再说 */ });
    }, 300);
  }, []);

  /**
   * 静默重读当前作品，不进入“加载中”，不卸载工作台。
   * reason：config = 配置变了（提示一句）；reconnect = 断线重连后补读（没变化就不打扰）。
   */
  const refreshProject = useCallback((id: string, reason: 'config' | 'reconnect') => {
    const seq = ++loadSeq.current;
    Promise.all([api.project(id), api.timeline(id)]).then(
      ([project, timeline]) => {
        if (seq !== loadSeq.current || selectedRef.current !== id) return;
        setLoaded((cur) => {
          // 首次加载失败时显示的是错误页，重读成功就直接换上
          if (cur.state === 'ok' && cur.project.id === id && reason === 'reconnect' &&
              JSON.stringify(cur.project) === JSON.stringify(project) &&
              JSON.stringify(cur.timeline) === JSON.stringify(timeline)) return cur;
          return { state: 'ok', project, timeline };
        });
        if (reason === 'config') toast('作品配置有变化，已重新读取');
      },
      (e: unknown) => {
        if (seq !== loadSeq.current || selectedRef.current !== id) return;
        if (reason === 'config') toast(`作品配置读取失败，继续使用之前的配置：${errText(e)}`, 'error');
      },
    );
    refreshList();
  }, [toast, refreshList]);

  useEffect(() => {
    let opened = false;
    return subscribeEvents(null, {
      onOpen: () => {
        if (opened) {
          // 断线期间可能错过了变化：作品列表、当前作品的配置和 git 版本都重读
          const id = selectedRef.current;
          setTrialUpdate(n => n + 1);
          if (id) refreshProject(id, 'reconnect');
          else refreshList();
        }
        opened = true;
      },
      onEvent: (ev) => {
        if (ev.type === 'rehearsal.delivered') {
          if (ev.projectId === selectedRef.current) setTrialUpdate(n => n + 1);
        } else if (ev.type === 'annotation.changed') {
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
          if (ev.projectId === selectedRef.current) refreshProject(ev.projectId, 'config');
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

  // 打开过就清掉，否则切走再切回这个作品时又会自动跳到那条批注
  const onFocusHandled = useCallback((seq: number) => {
    setFocus((cur) => (cur?.seq === seq ? null : cur));
  }, []);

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
      <AnimatePresence mode="popLayout">
        {toasts.items.map((t) => (
          <motion.div
            key={t.id}
            layout="position"
            className={`toast ${t.kind}`}
            title={t.onClick ? '点击打开' : undefined}
            variants={TOAST_BOTTOM_VARIANTS}
            initial="hidden"
            animate="visible"
            exit="exit"
            onClick={() => { t.onClick?.(); toasts.dismiss(t.id); }}
          >
            {t.text}
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );

  if (selected && loaded.state === 'ok' && loaded.project.id === selected) {
    if (loaded.project.config.rehearsal) return <Rehearsal key={selected} project={selected} picker={picker} update={trialUpdate} />;
    return (
      <>
        <Workbench
          key={selected}
          project={loaded.project}
          projects={projects ?? []}
          onSelectProject={selectProject}
          timeline={loaded.timeline}
          picker={picker}
          toast={toast}
          focus={focus?.projectId === selected ? focus : null}
          onFocusHandled={onFocusHandled}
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
