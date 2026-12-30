import { useState } from 'react';
import { WarningCircle } from '@phosphor-icons/react';
import type { Project, RemoveProjectMode } from '../../../../shared/desktop.ts';
import { kinds, linked, message, running } from '../../director/model.ts';
import { Dialog, DialogCloseButton } from '../../director/ui.tsx';
import { activeCrew } from '../crew/dispatch.ts';
import styles from './DeleteProjectDialog.module.css';

const choices = [
  ['trash', '移入系统回收站', '将工作区文件夹移入系统回收站，可在回收站还原。'],
  ['unlink', '仅从作品库移除', '保留磁盘文件夹及全部文件，仅从帧匠作品列表中移除登记。'],
] as const;

export function DeleteProjectDialog({ project, close, onConfirm }: {
  project: Project;
  close: () => void;
  onConfirm: (project: Project, mode: RemoveProjectMode) => Promise<void>;
}) {
  const [mode, setMode] = useState<RemoveProjectMode>('trash');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const active = project.jobs.some(job => running(job) || activeCrew(job));

  async function confirm() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await onConfirm(project, mode);
    } catch (e) {
      setError(message(e));
      setBusy(false);
    }
  }

  return (
    <Dialog title="删除作品" close={close} busy={busy}>
      <div className="dd-form">
        <div className={styles.summary}>
          <h3>{project.title}</h3>
          <small>{[kinds[project.kind], `${project.versions.length} 个版本`, project.category].filter(Boolean).join(' · ')}</small>
          {project.location && <p className="dd-path" title="工作区目录">{project.location}</p>}
        </div>
        {active && (
          <p role="alert" className={styles.warning}>
            <WarningCircle size={16} weight="fill" aria-hidden="true" />
            当前有后台任务正在运行，确认删除将先中止这些任务。
          </p>
        )}
        {linked(project) && (
          <div className={styles.source}>
            <p>{mode === 'unlink' ? '仅移除作品库登记' : '仅移除帧匠工作区'}，<strong>不会删除你关联的原工程目录</strong>。</p>
            <p className="dd-path" title="关联的原工程目录">{project.source}</p>
          </div>
        )}
        {project.external === true ? (
          <div role="radiogroup" aria-label="移除方式" className={styles.choices}>
            {choices.map(([value, label, hint]) => (
              <label key={value}>
                <input type="radio" name="removeMode" aria-label={label} value={value} checked={mode === value}
                  disabled={busy} onChange={() => { setMode(value); setError(''); }} />
                <span>{label}<small>{hint}</small></span>
              </label>
            ))}
          </div>
        ) : (
          <p>帧匠工作区将移入系统回收站，可从系统回收站找回。</p>
        )}
        {error && <p role="alert" className="dd-warning">{error}</p>}
      </div>
      <footer>
        <DialogCloseButton disabled={busy}>取消</DialogCloseButton>
        <button type="button" className={'dd-danger-ghost ' + styles.confirm} disabled={busy} onClick={confirm}>
          {busy ? '正在处理…' : mode === 'unlink' ? '从作品库移除' : '移入回收站'}
        </button>
      </footer>
    </Dialog>
  );
}
