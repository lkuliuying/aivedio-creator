import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ArrowCounterClockwise, MagnifyingGlass, WarningCircle, X } from '@phosphor-icons/react';
import {
  changeShortcut, keyFor, SHORTCUT_IDS, SHORTCUTS, type ShortcutId, type ShortcutOverrides,
} from '../../../../shared/shortcuts.ts';
import { formatShortcut, shortcutChord } from '../../lib/shortcuts.ts';
import styles from './ShortcutEditor.module.css';

type Props = {
  bindings: ShortcutOverrides;
  saving: boolean;
  onChange: (next: ShortcutOverrides) => void;
};
type Decision = 'reset' | { id: ShortcutId; chord: string };
const compact = (text: string) => text.toLowerCase().replace(/\s/g, '');
const groups = [...new Set(SHORTCUT_IDS.map(id => SHORTCUTS[id].group))];

function Confirm({ decision, bindings, apply, close }: {
  decision: Decision;
  bindings: ShortcutOverrides;
  apply: Props['onChange'];
  close: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog ref={ref} className={styles.confirm} role="alertdialog" aria-labelledby="key-decision"
      onClick={e => { if (e.target === e.currentTarget) close(); }}
      onCancel={e => { e.preventDefault(); e.stopPropagation(); close(); }}>
      {decision === 'reset' ? (
        <div>
          <h2 id="key-decision">恢复全部默认快捷键？</h2>
          <p>将撤销本机的所有改键，并重新启用已清除的默认快捷键。</p>
          <div className={styles.actions}>
            <button onClick={close}>取消</button>
            <button className="dd-primary" onClick={() => apply({})}>确认恢复</button>
          </div>
        </div>
      ) : (
        <Conflict {...decision} bindings={bindings} apply={apply} close={close} />
      )}
    </dialog>
  );
}

function Conflict({ bindings, id, chord, apply, close }: {
  bindings: ShortcutOverrides;
  id: ShortcutId;
  chord: string;
  apply: Props['onChange'];
  close: () => void;
}) {
  const { occupied, replace, swap } = changeShortcut(bindings, id, chord);
  const previous = formatShortcut(keyFor(bindings, id));
  return (
    <div>
      <h2 id="key-decision"><WarningCircle size={20} />快捷键冲突</h2>
      <p>将 <kbd>{formatShortcut(chord)}</kbd> 用于「{SHORTCUTS[id].name}」会影响以下操作。</p>
      <div className={styles.affected}>
        {occupied.map(other => (
          <div key={other}>
            <span>{SHORTCUTS[other].name}</span><small>{SHORTCUTS[other].context}</small>
          </div>
        ))}
      </div>
      <p>{swap ? <>交换后，上方操作将改用 <kbd>{previous}</kbd>。</>
        : '无法安全地一对一交换。'}替换将解除上方操作的原绑定。</p>
      <div className={styles.actions}>
        <button onClick={close}>取消</button>
        <button disabled={!swap} onClick={() => swap && apply(swap)}>交换</button>
        <button onClick={() => apply(replace)}>替换</button>
      </div>
    </div>
  );
}

export function ShortcutEditor({ bindings, saving, onChange }: Props) {
  const [query, setQuery] = useState('');
  const [recording, record] = useState<ShortcutId>();
  const [error, setError] = useState('');
  const [decision, decide] = useState<Decision>();
  const results = SHORTCUT_IDS.filter(id => {
    const { name, group, context } = SHORTCUTS[id];
    const key = keyFor(bindings, id);
    return [name, group, context, key, formatShortcut(key) || '未绑定'].some(text => compact(text).includes(compact(query)));
  });

  function apply(next: ShortcutOverrides) {
    decide(undefined);
    record(undefined);
    onChange(next);
  }

  function change(id: ShortcutId, chord: string) {
    const { occupied, replace, error } = changeShortcut(bindings, id, chord);
    if (error) return setError(error);
    record(undefined);
    if (occupied.length) decide({ id, chord });
    else if (keyFor(bindings, id) !== chord) apply(replace);
  }

  function capture(e: KeyboardEvent<HTMLButtonElement>, id: ShortcutId) {
    if (recording !== id || e.key === 'Tab') return;
    e.stopPropagation();
    e.preventDefault();
    if (e.repeat || e.nativeEvent.isComposing) return;
    if (e.key === 'Escape') return record(undefined);
    const chord = shortcutChord(e);
    if (chord) change(id, chord);
    else if (e.metaKey) setError('请使用 Ctrl、Alt 或 Shift 组合。');
  }

  return (
    <section className={styles.editor} aria-label="快捷键设置">
      <div className={styles.tools}>
        <div>
          <MagnifyingGlass size={16} />
          <input type="search" value={query} aria-label="搜索快捷键" placeholder="搜索操作或按键，如静音、Ctrl+Enter"
            onChange={e => setQuery(e.target.value)} />
          {query && <button className="dd-icon" aria-label="清空搜索" onClick={() => setQuery('')}><X /></button>}
        </div>
        <button onClick={() => decide('reset')} disabled={saving || !Object.keys(bindings).length}>全部恢复默认</button>
      </div>
      <small>点按键位，再按下新组合。Esc 取消录入，Tab 移动焦点。</small>
      {groups.map(group => {
        const ids = results.filter(id => SHORTCUTS[id].group === group);
        return !!ids.length && <div key={group} className={styles.group}>
          <h3>{group}</h3>
          {ids.map(id => {
            const { name, context, key: initial } = SHORTCUTS[id];
            const key = keyFor(bindings, id);
            const active = recording === id;
            return (
              <div key={id} className={styles.row} data-shortcut={id}>
                <div className={styles.name}>
                  <span>{name}</span>
                  {key !== initial && <small>已修改</small>}
                  {group === '批注与交办' && <small className={styles.context}>{context}</small>}
                </div>
                <button data-record className={styles.key} aria-label={'修改快捷键 · ' + name} aria-pressed={active}
                  disabled={saving} onClick={() => { record(active ? undefined : id); setError(''); }}
                  onBlur={() => record(undefined)} onKeyDown={e => capture(e, id)}>
                  {active ? '请按下新组合…' : key ? <kbd>{formatShortcut(key)}</kbd> : '未绑定'}
                </button>
                <button data-clear className="dd-icon" disabled={saving || !key}
                  title="清除快捷键" aria-label={'清除快捷键 · ' + name} onClick={() => change(id, '')}><X /></button>
                <button data-reset className="dd-icon" disabled={saving || key === initial}
                  title={initial ? '恢复为 ' + formatShortcut(initial) : '恢复为未绑定'} aria-label={'恢复默认 · ' + name}
                  onClick={() => change(id, initial)}><ArrowCounterClockwise /></button>
                {active && error && <small role="alert" className={styles.error}>{error}</small>}
              </div>
            );
          })}
        </div>;
      })}
      {!results.length && <p role="status">没有匹配的操作或按键。</p>}
      {!query && <small>按住 Shift 拖动时间轴可设置循环区间。导演要求框中按 Enter 换行。</small>}
      {decision && <Confirm decision={decision} bindings={bindings} apply={apply} close={() => decide(undefined)} />}
    </section>
  );
}
