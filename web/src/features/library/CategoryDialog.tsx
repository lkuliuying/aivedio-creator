import { useEffect, useRef, useState, type ClipboardEvent } from 'react';
import { categoryKey, collectCategories, MAX_CATEGORY_LENGTH, validateCategoryName } from '../../../../shared/categories.ts';
import type { Project } from '../../../../shared/desktop.ts';
import { message } from '../../director/model.ts';
import { Dialog, DialogCloseButton } from '../../director/ui.tsx';
import { categoryCounts } from './resolveLibraryTarget.ts';
import styles from './CategoryDialog.module.css';

type RowAction = 'rename' | 'delete';
type Change = { name: string; action: RowAction };

export function CategoryDialog({
  categories, projects, assignProject, focusCategory, action, onCreate, onRename, onDelete, close,
}: {
  categories: string[];
  projects: Project[];
  assignProject?: Project;
  focusCategory?: string;
  action?: RowAction;
  onCreate: (name: string) => Promise<boolean>;
  onRename: (from: string, to: string) => Promise<boolean>;
  onDelete: (name: string) => Promise<boolean>;
  close: () => void;
}) {
  const names = collectCategories(categories, projects);
  const counts = categoryCounts(projects);
  const [draft, setDraft] = useState('');
  const [row, setRow] = useState<Change | undefined>(focusCategory && action ? { name: focusCategory, action } : undefined);
  const [rename, setRename] = useState(focusCategory ?? '');
  const [error, setError] = useState<{ name?: string; text: string }>();
  const [busy, setBusy] = useState(false);
  const createInput = useRef<HTMLInputElement>(null);
  const renameInput = useRef<HTMLInputElement>(null);
  const cancelDelete = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (busy) return;
    const target = renameInput.current ?? cancelDelete.current ?? createInput.current;
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: row ? 'center' : 'nearest' });
    renameInput.current?.select();
  }, [row, busy]);

  function edit(name?: string, action?: RowAction) {
    setError(undefined);
    setRename(name ?? '');
    setRow(name && action ? { name, action } : undefined);
  }

  // A single-line input silently strips line breaks and truncates long pastes.
  function checkPaste(event: ClipboardEvent<HTMLInputElement>, name?: string) {
    const { value, selectionStart, selectionEnd } = event.currentTarget;
    const next = value.slice(0, selectionStart ?? 0) + event.clipboardData.getData('text') + value.slice(selectionEnd ?? 0);
    try {
      validateCategoryName(next);
    } catch (e) {
      event.preventDefault();
      setError({ name, text: message(e) });
    }
  }

  async function submit(change?: Change) {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      let saved: boolean;
      if (change?.action === 'delete') {
        saved = await onDelete(change.name);
      } else {
        const name = validateCategoryName(change ? rename : draft);
        if (names.some(item => item !== change?.name && categoryKey(item) === categoryKey(name))) {
          throw new Error(`分类「${name}」已存在`);
        }
        saved = change ? await onRename(change.name, name) : await onCreate(name);
      }
      if (!saved) throw new Error('分类操作未完成，请重试');
      if (!change) setDraft('');
      edit();
    } catch (e) {
      setError({ name: change?.name, text: message(e) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog title="管理作品分类" close={close} busy={busy} className={styles.dialog}
      subtitle={assignProject && `创建后将自动把《${assignProject.title}》移入新分类`}>
      <div className="dd-form">
        <form onSubmit={event => { event.preventDefault(); void submit(); }}>
          <div className={styles.line}>
            <input ref={createInput} aria-label="新分类名称" placeholder="输入新分类名称，例如：商业单、个人 MV"
              maxLength={MAX_CATEGORY_LENGTH} value={draft} disabled={busy} onPaste={event => checkPaste(event)}
              onFocus={() => { if (row) edit(); }}
              onChange={event => { setDraft(event.target.value); setError(undefined); }} />
            <button type="submit" className="dd-primary" disabled={busy}>新建分类</button>
          </div>
          {error && !error.name && <p role="alert" className="dd-warning">{error.text}</p>}
        </form>
        {names.length === 0 ? (
          <p className="dd-help">还没有自定义分类。新建分类后，左侧作品树会按分类分组显示，顶部也会出现快速分类切换栏。</p>
        ) : (
          <ul className={styles.list} aria-label="已有分类">
            {names.map(name => {
              const key = categoryKey(name);
              const count = counts.get(key) ?? 0;
              const current = row?.name === name ? row : undefined;
              return (
                <li key={key} onKeyDown={event => {
                  if (current && event.key === 'Escape' && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    event.stopPropagation();
                    if (!busy) edit();
                  }
                }}>
                  {current?.action === 'rename' ? (
                    <form className={styles.line} onSubmit={event => { event.preventDefault(); void submit(current); }}>
                      <input ref={renameInput} aria-label={`重命名分类「${name}」`} value={rename}
                        maxLength={MAX_CATEGORY_LENGTH} disabled={busy} onPaste={event => checkPaste(event, name)}
                        onChange={event => { setRename(event.target.value); setError(undefined); }} />
                      <button type="submit" className="dd-primary" disabled={busy}>保存</button>
                      <button type="button" disabled={busy} onClick={() => edit()}>取消</button>
                    </form>
                  ) : current ? (
                    <>
                      <p>确定删除分类「{name}」？{count > 0 && `该分类下的 ${count} 部作品将移回未分类。`}</p>
                      <div className={styles.line}>
                        <button type="button" ref={cancelDelete} disabled={busy} onClick={() => edit()}>取消</button>
                        <button type="button" className="dd-danger-ghost" disabled={busy}
                          onClick={() => void submit(current)}>确认删除</button>
                      </div>
                    </>
                  ) : (
                    <div className={styles.line}>
                      <span className={styles.name} title={name}>{name}</span>
                      <small>{count} 部</small>
                      <button type="button" className="dd-text" disabled={busy} onClick={() => edit(name, 'rename')}>重命名</button>
                      <button type="button" className="dd-danger-ghost" disabled={busy} onClick={() => edit(name, 'delete')}>删除</button>
                    </div>
                  )}
                  {error?.name === name && <p role="alert" className="dd-warning">{error.text}</p>}
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <footer><DialogCloseButton disabled={busy}>完成</DialogCloseButton></footer>
    </Dialog>
  );
}
