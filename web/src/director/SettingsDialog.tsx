import './settings.css';
import { useState } from 'react';
import { LayoutGroup, motion } from 'motion/react';
import {
  ArrowClockwise, Check, FolderOpen, Keyboard, Palette, Robot, WarningCircle,
} from '@phosphor-icons/react';
import {
  isCodexQuotaPolicy,
  type AgentId,
  type AgentInfo,
  type AppSettings,
  type CodexQuotaPolicy,
  type MotionMode,
  type Project,
} from '../../../shared/desktop.ts';
import { THEME_ORDER, THEME_SPECS } from '../../../shared/themes.ts';
import { ModelFields } from '../features/agents/MemberModels.tsx';
import { ShortcutEditor } from '../features/shortcuts/ShortcutEditor.tsx';
import { PANEL_VARIANTS } from '../lib/motion.ts';
import { SlideThumb } from '../lib/motionUi.tsx';
import { Dialog, DialogCloseButton } from './ui.tsx';
import type { Run } from './model.ts';

const studio = window.studio!;
type SectionId = 'appearance' | 'storage' | 'agents' | 'shortcuts';
export type SaveSettingsResult = { ok: true; settings: AppSettings } | { ok: false; error: string };
type SaveStatus = 'idle' | 'saving' | 'saved' | 'error';

const NAV_ITEMS: ReadonlyArray<{ id: SectionId; label: string; icon: typeof Palette }> = [
  { id: 'appearance', label: '外观与交互', icon: Palette },
  { id: 'storage', label: '存储与工作区', icon: FolderOpen },
  { id: 'agents', label: 'Agent 与模型', icon: Robot },
  { id: 'shortcuts', label: '快捷键', icon: Keyboard },
];

const MOTION_MODES: ReadonlyArray<{ id: MotionMode; label: string; desc: string }> = [
  { id: 'system', label: '跟随系统', desc: '自动尊重操作系统减弱动效设置' },
  { id: 'standard', label: '标准', desc: '完整保留滑轨、按压与弹层过渡' },
  { id: 'reduced', label: '减弱动效', desc: '移除位移与缩放，仅留柔和淡换' },
];

const QUOTA_HELP: Record<CodexQuotaPolicy, string> = {
  subscription: '只有确认订阅额度可用时，才会向 Codex 发送任务。',
  ask: '订阅额度不足或无法确认时，每次调用 Codex 前都会询问是否使用余额。',
  allow: '优先使用订阅额度。额度不足或无法确认时，Codex 可能直接扣减账户现有余额。',
};

export function SettingsDialog({
  settings,
  onSaveSettings,
  agents,
  checking,
  onDetect,
  project,
  projects,
  run,
  close,
}: {
  settings: AppSettings;
  onSaveSettings: (patch: Partial<AppSettings>) => Promise<SaveSettingsResult>;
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
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<AgentId, string>>>({});
  const [saveState, setSaveState] = useState<SaveStatus>('idle');
  const [saveError, setSaveError] = useState('');
  const [pickingRoot, setPickingRoot] = useState(false);

  const commitPatch = async (patch: Partial<AppSettings>, agentId?: AgentId, submittedModel?: string) => {
    setSaveState('saving');
    setSaveError('');
    if (agentId && submittedModel !== undefined) {
      setFieldErrors((prev) => {
        if (!prev[agentId]) return prev;
        const next = { ...prev };
        delete next[agentId];
        return next;
      });
    }
    const res = await onSaveSettings(patch);
    if (!res.ok) {
      setSaveState('error');
      setSaveError(res.error);
      if (agentId && submittedModel !== undefined) {
        setFieldErrors((prev) => ({ ...prev, [agentId]: res.error }));
      }
      return res;
    }
    setSaveState('saved');
    if (agentId && submittedModel !== undefined) {
      setModelDrafts((drafts) => {
        if ((drafts[agentId]?.trim() ?? '') !== submittedModel) return drafts;
        const copy = { ...drafts };
        delete copy[agentId];
        return copy;
      });
    }
    return res;
  };

  const changeWorksRoot = async () => {
    setPickingRoot(true);
    try {
      const picked = await run(() => studio.pickFolder('选择默认作品保存目录', settings.worksRoot));
      if (picked) await commitPatch({ worksRoot: picked });
    } finally {
      setPickingRoot(false);
    }
  };

  const hasFieldErrors = Object.keys(fieldErrors).length > 0;
  const effectiveFooterState: SaveStatus = hasFieldErrors ? 'error' : saveState;
  const firstFieldError = Object.values(fieldErrors)[0];
  const footerText =
    effectiveFooterState === 'saving' ? '正在保存…'
      : effectiveFooterState === 'saved' ? '设置已保存'
        : effectiveFooterState === 'error' ? (firstFieldError || saveError || '保存失败，请检查提示')
          : '修改后自动保存';

  return (
    <Dialog
      title="设置中心"
      subtitle="外观主题、存储位置、本机 Agent 与快捷键"
      className="fc-settings"
      wide
      close={close}
    >
      <div className="fc-settings-shell" data-section={section}>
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

        <div key={section} className="fc-settings-body">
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
                    {THEME_ORDER.map((id) => {
                      const item = THEME_SPECS[id];
                      const active = settings.theme === id;
                      return (
                        <button
                          key={id}
                          type="button"
                          className="fc-theme-card"
                          aria-pressed={active}
                          onClick={() => void commitPatch({ theme: id })}
                        >
                          <span
                            className="fc-theme-swatch"
                            style={{ background: item.preview.canvas, borderColor: item.preview.border, color: item.colors['ink-3'] }}
                            aria-hidden="true"
                          >
                            <span className="fc-sw-bar" style={{ background: item.preview.sidebar, borderColor: item.preview.border }}>
                              <i style={{ background: item.colors.primary }} />
                            </span>
                            <span className="fc-sw-body">
                              <span className="fc-sw-side" style={{ background: item.preview.sidebar, borderColor: item.preview.border }} />
                              <span className="fc-sw-stage" style={{ background: item.preview.matte }}>
                                <b style={{ background: item.preview.accent }} />
                              </span>
                              <span className="fc-sw-side" style={{ background: item.preview.surface, borderColor: item.preview.border }} />
                            </span>
                          </span>
                          <span className="fc-theme-meta">
                            <b>
                              {item.name}
                              {active && <Check weight="bold" size={14} aria-hidden="true" />}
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
                    <h3>动效与过渡强度</h3>
                    <small>按压反馈、滑动指示条与弹层过渡偏好</small>
                  </div>
                  <div className="fc-motion-options" role="group" aria-label="动效偏好">
                    {MOTION_MODES.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        aria-pressed={settings.motion === m.id}
                        onClick={() => void commitPatch({ motion: m.id })}
                      >
                        <b>{m.label}{settings.motion === m.id && <Check weight="bold" size={14} aria-hidden="true" />}</b>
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
                    更改默认位置不会移动或删除已有作品；此前保存在旧默认目录及自定义路径下的作品仍会自动出现在作品库中。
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
                    <small>在这里设置全局默认值，也可在导演手记的「成员模型」中单独设置当前作品。</small>
                  </div>
                  <button type="button" className="dd-text" onClick={() => void onDetect()} disabled={checking}>
                    <ArrowClockwise className={checking ? 'dd-spin' : ''} />{checking ? '检测中…' : '重新检测'}
                  </button>
                </div>

                <div className="fc-codex-quota">
                  <h3><label htmlFor="codex-quota-policy">Codex 额度使用策略</label></h3>
                  <select
                    id="codex-quota-policy"
                    aria-describedby="codex-quota-help"
                    value={settings.codexQuotaPolicy}
                    disabled={saveState === 'saving'}
                    onChange={e => {
                      const value = e.currentTarget.value;
                      if (isCodexQuotaPolicy(value)) void commitPatch({ codexQuotaPolicy: value });
                    }}
                  >
                    <option value="subscription">仅使用订阅额度</option>
                    <option value="ask">额度不足时询问</option>
                    <option value="allow">允许使用额外余额</option>
                  </select>
                  <small id="codex-quota-help" aria-live="polite">
                    {QUOTA_HELP[settings.codexQuotaPolicy]}
                    <span>适用于本机所有作品。不会自动购买额度，也不会使用 API Key。</span>
                  </small>
                </div>

                <div className="fc-agent-cards">
                  {agents.map((a) => {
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
                            {a.available ? <><Check size={11} weight="bold" aria-hidden="true" />已检测到</> : '未检测到'}
                          </span>
                        </div>
                        <ModelFields
                          agent={a} value={settings.agentDefaults[a.id] ?? {}} draft={modelDrafts[a.id]}
                          error={fieldErrors[a.id]} checking={checking} disabled={saveState === 'saving'}
                          onRetryDetect={() => void onDetect()}
                          onDraft={(draft, error) => {
                            setModelDrafts(prev => ({ ...prev, [a.id]: draft }));
                            setFieldErrors(prev => {
                              const copy = { ...prev };
                              if (error) copy[a.id] = error;
                              else delete copy[a.id];
                              return copy;
                            });
                          }}
                          onCommit={(next, raw) => void commitPatch({ agentDefaults: { [a.id]: next } }, a.id, raw)}
                        />
                      </div>
                    );
                  })}
                </div>
                <p className="dd-help">
                  清空模型可恢复 CLI 默认。应用沿用本机登录，不会修改 Agent 的命令行配置。
                </p>
              </section>
            )}

            {section === 'shortcuts' && (
              <ShortcutEditor bindings={settings.shortcuts ?? {}} saving={saveState === 'saving'}
                onChange={shortcuts => void commitPatch({ shortcuts })} />
            )}
          </motion.div>
        </div>
      </div>
      <footer>
        <span
          className="dd-help fc-save-state"
          data-state={effectiveFooterState}
          role={effectiveFooterState === 'error' ? 'alert' : 'status'}
        >
          {effectiveFooterState === 'error' && <WarningCircle size={14} weight="fill" />}
          {effectiveFooterState === 'saved' && <Check size={13} weight="bold" />}
          <span>{footerText}</span>
        </span>
        <DialogCloseButton
          className="dd-primary"
          disabled={saveState === 'saving'}
          onClick={(e) => {
            if (hasFieldErrors || saveState === 'saving') {
              e.preventDefault();
              setSection('agents');
            }
          }}
        >
          完成
        </DialogCloseButton>
      </footer>
    </Dialog>
  );
}
