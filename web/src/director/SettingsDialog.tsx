import './settings.css';
import { useState } from 'react';
import { LayoutGroup, motion } from 'motion/react';
import {
  ArrowClockwise, Check, FolderOpen, Keyboard, Palette, Robot, Sliders, X,
} from '@phosphor-icons/react';
import {
  AGENT_EFFORTS,
  EFFORT_LABELS,
  type AgentId,
  type AgentInfo,
  type AppSettings,
  type MotionMode,
  type Project,
  type ReasoningEffort,
  type ThemeId,
} from '../../../shared/desktop.ts';
import { PANEL_VARIANTS } from '../lib/motion.ts';
import { SlideThumb } from '../lib/motionUi.tsx';
import { Dialog, DialogCloseButton } from './ui.tsx';
import type { Run } from './model.ts';

const studio = window.studio!;
type SectionId = 'appearance' | 'storage' | 'agents' | 'shortcuts';

const NAV_ITEMS: ReadonlyArray<{ id: SectionId; label: string; icon: typeof Palette }> = [
  { id: 'appearance', label: '外观与交互', icon: Palette },
  { id: 'storage', label: '存储与工作区', icon: FolderOpen },
  { id: 'agents', label: 'Agent 与模型', icon: Robot },
  { id: 'shortcuts', label: '快捷键速查', icon: Keyboard },
];

const THEMES: ReadonlyArray<{
  id: ThemeId;
  name: string;
  desc: string;
  preview: { canvas: string; chrome: string; surface: string; matte: string; accent: string; line: string };
}> = [
  {
    id: 'studio-slate',
    name: '石墨工作室',
    desc: '通透中性深灰，默认推荐',
    preview: { canvas: '#1e222a', chrome: '#242933', surface: '#292f3b', matte: '#101216', accent: '#5e7ce2', line: '#454f63' },
  },
  {
    id: 'daylight',
    name: '清朗浅色',
    desc: '白天办公与文案改编友好',
    preview: { canvas: '#f3f5f8', chrome: '#e9edf3', surface: '#ffffff', matte: '#111317', accent: '#4965d6', line: '#cdd5e2' },
  },
  {
    id: 'darkroom',
    name: '深邃暗房',
    desc: '低亮度沉浸审片环境',
    preview: { canvas: '#16171a', chrome: '#1a1b1e', surface: '#1e2024', matte: '#0c0d0f', accent: '#4c8bf5', line: '#353841' },
  },
];

const MOTION_MODES: ReadonlyArray<{ id: MotionMode; label: string; desc: string }> = [
  { id: 'system', label: '跟随系统', desc: '自动尊重操作系统减弱动效设置' },
  { id: 'standard', label: '标准', desc: '完整保留滑轨、按压与弹层过渡' },
  { id: 'reduced', label: '减弱动效', desc: '移除位移与缩放，仅留柔和淡换' },
];

const SHORTCUT_GROUPS: ReadonlyArray<{ title: string; items: ReadonlyArray<readonly [string, string]> }> = [
  {
    title: '播放与帧控制',
    items: [
      ['空格', '播放 / 暂停'],
      ['← / →', '上一帧 / 下一帧'],
      ['Shift + ← / →', '后退 / 前进一秒'],
      ['M', '静音 / 取消静音'],
    ],
  },
  {
    title: '区间与 A/B 对比',
    items: [
      ['Shift + 拖动时间轴', '设置循环区间'],
      ['L', '循环当前镜头 / 清除'],
      ['R', '从选区或片头播放'],
      ['1 / 2 / 按住 Q', '单看 A / B / 暂看 B'],
    ],
  },
  {
    title: '批注与工作区',
    items: [
      ['D', '开启框选批注'],
      ['Ctrl + Enter', '保存批注或发送'],
      ['P', '收起 / 展开右侧栏'],
      ['F / Esc', '进入 / 退出沉浸放映'],
    ],
  },
];

export function SettingsDialog({
  settings,
  onUpdateSettings,
  agents,
  checking,
  onDetect,
  project,
  projects,
  run,
  close,
}: {
  settings: AppSettings;
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<AppSettings | undefined>;
  agents: AgentInfo[];
  checking: boolean;
  onDetect: () => Promise<void>;
  project?: Project;
  projects: Project[];
  run: Run;
  close: () => void;
}) {
  const [section, setSection] = useState<SectionId>('appearance');
  const [modelDrafts, setModelDrafts] = useState<Partial<Record<AgentId, string>>>({});
  const [pickingRoot, setPickingRoot] = useState(false);

  const changeWorksRoot = async () => {
    setPickingRoot(true);
    try {
      const picked = await run(() => studio.pickFolder('选择默认作品保存目录', settings.worksRoot));
      if (picked) await onUpdateSettings({ worksRoot: picked });
    } finally {
      setPickingRoot(false);
    }
  };

  const updateAgentDefault = async (id: AgentId, next: { model?: string; effort?: ReasoningEffort }) => {
    await onUpdateSettings({
      agentDefaults: { [id]: next },
    });
    if (next.model !== undefined) {
      const submitted = next.model;
      setModelDrafts((drafts) => {
        if ((drafts[id]?.trim() ?? '') !== submitted) return drafts;
        const copy = { ...drafts };
        delete copy[id];
        return copy;
      });
    }
  };

  return (
    <Dialog
      title="设置中心"
      subtitle="外观主题、存储位置、本机 Agent 与快捷键"
      wide
      close={close}
    >
      <div className="fc-settings-shell">
        <LayoutGroup id="dd-settings-nav">
          <nav className="fc-settings-nav" aria-label="设置分类">
            {NAV_ITEMS.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                aria-pressed={section === id}
                onClick={() => setSection(id)}
              >
                {section === id && <SlideThumb layoutId="settings-nav-pill" className="fc-settings-nav-pill" />}
                <Icon weight={section === id ? 'fill' : 'regular'} size={15} />
                <span>{label}</span>
              </button>
            ))}
          </nav>
        </LayoutGroup>

        <div className="fc-settings-body">
          <motion.div
            key={section}
            className="fc-settings-pane"
            variants={PANEL_VARIANTS}
            initial="hidden"
            animate="visible"
          >
            {section === 'appearance' && (
              <>
                <section className="fc-set-group">
                  <div className="dd-card-head">
                    <h3>配色主题</h3>
                    <small>所有主题均保持视频监看幕布为深中性色，避免外围亮度干扰画面判断</small>
                  </div>
                  <div className="fc-theme-grid" role="group" aria-label="选择配色主题">
                    {THEMES.map((item) => {
                      const active = settings.theme === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          className="fc-theme-card"
                          aria-pressed={active}
                          onClick={() => void onUpdateSettings({ theme: item.id })}
                        >
                          <span
                            className="fc-theme-swatch"
                            style={{ background: item.preview.canvas, borderColor: item.preview.line }}
                            aria-hidden="true"
                          >
                            <span className="fc-sw-bar" style={{ background: item.preview.chrome, borderColor: item.preview.line }}>
                              <i style={{ background: item.preview.accent }} />
                            </span>
                            <span className="fc-sw-body">
                              <span className="fc-sw-side" style={{ background: item.preview.surface, borderColor: item.preview.line }} />
                              <span className="fc-sw-stage" style={{ background: item.preview.matte }}>
                                <b style={{ background: item.preview.accent }} />
                              </span>
                              <span className="fc-sw-side" style={{ background: item.preview.surface, borderColor: item.preview.line }} />
                            </span>
                          </span>
                          <span className="fc-theme-meta">
                            <b>
                              {item.name}
                              {active && <Check weight="bold" size={13} />}
                            </b>
                            <small>{item.desc}</small>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </section>

                <hr />

                <section className="fc-set-group">
                  <div className="dd-card-head">
                    <h3><Sliders size={14} /> 动效与过渡强度</h3>
                    <small>按压反馈、滑动指示条与弹层过渡偏好</small>
                  </div>
                  <div className="fc-motion-options" role="group" aria-label="动效偏好">
                    {MOTION_MODES.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        aria-pressed={settings.motion === m.id}
                        onClick={() => void onUpdateSettings({ motion: m.id })}
                      >
                        <b>{m.label}</b>
                        <small>{m.desc}</small>
                      </button>
                    ))}
                  </div>
                </section>
              </>
            )}

            {section === 'storage' && (
              <>
                <section className="fc-set-group">
                  <div className="dd-card-head">
                    <h3>默认作品保存位置</h3>
                    <small>新建作品时默认在该目录下创建以作品名命名的独立文件夹（重名自动追加 -2）</small>
                  </div>
                  <div className="fc-path-box">{settings.worksRoot}</div>
                  <div className="dd-row">
                    <button type="button" className="dd-primary" disabled={pickingRoot} onClick={() => void changeWorksRoot()}>
                      <FolderOpen />{pickingRoot ? '选择中…' : '更改默认目录'}
                    </button>
                    <button type="button" onClick={() => void run(() => studio.openPath(settings.worksRoot))}>
                      在资源管理器中打开
                    </button>
                    {(project || projects[0]) && (
                      <button type="button" className="dd-text" onClick={() => void run(() => studio.reveal((project ?? projects[0]).id))}>
                        打开{project ? '当前' : '最近'}作品目录
                      </button>
                    )}
                  </div>
                  <p className="dd-help">
                    更改默认位置不会移动或删除已有作品；此前保存在旧默认目录（如 VideoCut 试片室）及自定义路径下的作品仍会自动出现在作品库中。
                  </p>
                </section>

                <hr />

                <section className="fc-set-group">
                  <div className="dd-card-head">
                    <h3>作品目录结构与对话存储</h3>
                    <small>所有创作资产均保存在本地作品目录内，方便备份与归档</small>
                  </div>
                  <div className="fc-dir-guide">
                    <div><code>project.json</code><span>作品配置、分镜表、音轨混音与完整 Agent 对话记录</span></div>
                    <div><code>media/</code><span>导入的音视频、图片素材与封面缩略图</span></div>
                    <div><code>jobs/</code><span>各版本的制作副本、渲染成片与原始回复</span></div>
                    <div><code>discussions/</code><span>与各 Agent 对话的工作目录与多模态参考附件</span></div>
                  </div>
                </section>
              </>
            )}

            {section === 'agents' && (
              <section className="fc-set-group">
                <div className="dd-between">
                  <div className="dd-card-head">
                    <h3>本机 Agent 环境与默认偏好</h3>
                    <small>检测命令行客户端后，可在作品的「团队」面板分配职责</small>
                  </div>
                  <button type="button" className="dd-text" onClick={() => void onDetect()} disabled={checking}>
                    <ArrowClockwise className={checking ? 'dd-spin' : ''} />{checking ? '检测中…' : '重新检测'}
                  </button>
                </div>

                <div className="fc-agent-cards">
                  {agents.map((a) => {
                    const saved = settings.agentDefaults[a.id] ?? {};
                    const draftModel = modelDrafts[a.id] ?? saved.model ?? '';
                    const modelOptions = a.models ?? [];
                    const effectiveModelId = draftModel.trim() || a.defaultModel || '';
                    const matchedModel = modelOptions.find((m) => m.id === effectiveModelId);
                    const efforts: readonly ReasoningEffort[] = matchedModel?.efforts?.length
                      ? ['default', ...matchedModel.efforts.filter((e) => e !== 'default')]
                      : AGENT_EFFORTS[a.id];
                    const listId = `fc-models-${a.id}`;
                    const placeholder = a.defaultModel
                      ? `CLI 默认（${a.defaultModel}）`
                      : (checking ? '正在检测模型…' : '留空使用 CLI 默认，或手动输入');
                    return (
                      <div className="fc-agent-card" key={a.id}>
                        <div className="dd-between">
                          <div className="dd-agent-meta">
                            <span className={'dd-dot ' + (a.available ? 'ok' : 'off')} aria-hidden="true" />
                            <div>
                              <b>{a.name}</b>
                              <small>{a.version || a.error || '未找到可执行命令'}</small>
                            </div>
                          </div>
                          <span className={'dd-pill ' + (a.available ? 'ok' : 'muted')}>
                            {a.available ? '已检测到' : '未检测到'}
                          </span>
                        </div>
                        <div className="fc-agent-prefs">
                          <label>
                            <span>默认模型</span>
                            <div className="fc-model-wrap">
                              <input
                                type="text"
                                list={listId}
                                value={draftModel}
                                placeholder={placeholder}
                                maxLength={100}
                                onChange={(e) => setModelDrafts((prev) => ({ ...prev, [a.id]: e.target.value }))}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur();
                                }}
                                onBlur={() => {
                                  const trimmed = draftModel.trim();
                                  if (trimmed !== (saved.model ?? '')) {
                                    const nextId = trimmed || a.defaultModel || '';
                                    const nextMatched = modelOptions.find((m) => m.id === nextId);
                                    const nextEfforts: readonly ReasoningEffort[] = nextMatched?.efforts?.length
                                      ? ['default', ...nextMatched.efforts.filter((e) => e !== 'default')]
                                      : AGENT_EFFORTS[a.id];
                                    const curEffort = saved.effort ?? 'default';
                                    void updateAgentDefault(a.id, nextEfforts.includes(curEffort)
                                      ? { model: trimmed }
                                      : { model: trimmed, effort: 'default' });
                                  }
                                }}
                              />
                              {draftModel && (
                                <button
                                  type="button"
                                  className="fc-model-clear"
                                  aria-label={`清空 ${a.name} 默认模型`}
                                  title="清空以查看全部模型或恢复 CLI 默认"
                                  onClick={() => {
                                    setModelDrafts((prev) => ({ ...prev, [a.id]: '' }));
                                    const nextMatched = a.defaultModel
                                      ? modelOptions.find((m) => m.id === a.defaultModel)
                                      : undefined;
                                    const nextEfforts: readonly ReasoningEffort[] = nextMatched?.efforts?.length
                                      ? ['default', ...nextMatched.efforts.filter((e) => e !== 'default')]
                                      : AGENT_EFFORTS[a.id];
                                    const curEffort = saved.effort ?? 'default';
                                    void updateAgentDefault(a.id, nextEfforts.includes(curEffort)
                                      ? { model: '' }
                                      : { model: '', effort: 'default' });
                                  }}
                                >
                                  <X size={12} weight="bold" />
                                </button>
                              )}
                            </div>
                            <datalist id={listId}>
                              {modelOptions.map((opt) => (
                                <option key={opt.id} value={opt.id}>{opt.label || opt.id}</option>
                              ))}
                            </datalist>
                          </label>
                          <label>
                            <span>思考强度</span>
                            <select
                              value={efforts.includes(saved.effort ?? 'default') ? (saved.effort ?? 'default') : 'default'}
                              onChange={(e) => void updateAgentDefault(a.id, { effort: e.target.value as ReasoningEffort })}
                            >
                              {efforts.map((level) => (
                                <option key={level} value={level}>{EFFORT_LABELS[level]}</option>
                              ))}
                            </select>
                          </label>
                        </div>
                      </div>
                    );
                  })}
                </div>
                <p className="dd-help">
                  默认模型与思考强度将自动应用于对话与交办（也可在对话栏临时覆盖单轮参数）。具体可用模型以你当前订阅账号为准；应用仅复用你的订阅登录，不会修改全局 Agent 配置。
                </p>
              </section>
            )}

            {section === 'shortcuts' && (
              <section className="fc-set-group">
                <div className="dd-card-head">
                  <h3>审片快捷键速查</h3>
                  <small>快捷键均为 0ms 瞬时响应，输入框内打字时自动暂停触发</small>
                </div>
                <div className="fc-shortcut-groups">
                  {SHORTCUT_GROUPS.map((group) => (
                    <div className="fc-shortcut-card" key={group.title}>
                      <h4>{group.title}</h4>
                      {group.items.map(([key, action]) => (
                        <div className="dd-key-item" key={key}>
                          <span>{action}</span>
                          <kbd>{key}</kbd>
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              </section>
            )}
          </motion.div>
        </div>
      </div>
      <footer>
        <span className="dd-help" style={{ marginRight: 'auto' }}>设置项已自动保存</span>
        <DialogCloseButton className="dd-primary">完成</DialogCloseButton>
      </footer>
    </Dialog>
  );
}
