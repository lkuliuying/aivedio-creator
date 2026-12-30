import {
  Clock, FileText, FilmSlate, FilmStrip, FolderOpen, GearSix, House, Lightbulb,
  MagnifyingGlass, Microphone, MonitorPlay, MusicNotes, Palette, PencilSimple, PushPin, Tag, Trash, type Icon,
} from '@phosphor-icons/react';
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { filterCommands, type CommandIconId, type CommandItem } from '../../lib/commands.ts';
import { formatShortcut, shortcutChord, useShortcuts } from '../../lib/shortcuts.ts';
import styles from './CommandPalette.module.css';

const commandIcons: Record<CommandIconId, Icon> = {
  music: MusicNotes,
  narration: Microphone,
  article: FileText,
  idea: Lightbulb,
  folder: FolderOpen,
  sample: FilmSlate,
  home: House,
  project: FilmStrip,
  tasks: Clock,
  settings: GearSix,
  theme: Palette,
  legacy: MonitorPlay,
  tag: Tag,
  edit: PencilSimple,
  pin: PushPin,
  trash: Trash,
};

/** Local navigation always takes priority over application shortcuts. */
export function CommandPalette({
  commands,
  onClose,
}: {
  commands: CommandItem[];
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const { label } = useShortcuts();
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const results = useMemo(() => filterCommands(commands, query), [commands, query]);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    setActiveIndex(0);
    listRef.current?.scrollTo({ top: 0 });
  }, [query]);

  const executeAt = (idx: number) => {
    const target = results[idx];
    if (!target) return;
    onClose();
    target.execute();
  };

  let lastGroup = '';

  return (
    <div
      className={styles.backdrop}
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={styles.panel}
        role="dialog"
        aria-modal="true"
        aria-label="命令面板"
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
          if (e.ctrlKey || e.altKey || e.metaKey) {
            const key = shortcutChord(e);
            if (e.key === 'Enter') e.preventDefault();
            if (key && formatShortcut(key) === label('palette')) {
              e.preventDefault();
              if (!e.repeat) onClose();
            }
          } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            onClose();
          } else if (e.key === 'Tab') {
            const first = inputRef.current;
            const last = e.currentTarget.querySelector<HTMLButtonElement>('[role="option"]:last-child') ?? first;
            if (e.target === (e.shiftKey ? first : last)) {
              e.preventDefault();
              (e.shiftKey ? last : first)?.focus();
            }
          } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            if (!results.length) return;
            const delta = e.key === 'ArrowDown' ? 1 : -1;
            const next = (activeIndex + delta + results.length) % results.length;
            setActiveIndex(next);
            if (next === 0) listRef.current?.scrollTo({ top: 0 });
            else listRef.current?.querySelectorAll('[role="option"]')[next]?.scrollIntoView({ block: 'nearest' });
          } else if (e.key === 'Enter') {
            e.preventDefault();
            if (!e.repeat && !e.shiftKey) executeAt(activeIndex);
          }
        }}
      >
        <div className={styles.searchRow}>
          <MagnifyingGlass size={16} />
          <input
            ref={inputRef}
            className={styles.input}
            type="text"
            value={query}
            placeholder="搜索工程、新建作品或执行命令…"
            aria-label="搜索命令"
            onChange={(e) => setQuery(e.target.value)}
          />
          <kbd className={styles.kbd}>Esc</kbd>
        </div>

        <div className={styles.list} role="listbox" ref={listRef}>
          {!results.length ? (
            <div className={styles.empty}>没有匹配的命令或工程</div>
          ) : (
            results.map((item, idx) => {
              const ItemIcon = item.icon && commandIcons[item.icon];
              const showGroup = item.group !== lastGroup;
              lastGroup = item.group;
              return (
                <Fragment key={item.id}>
                  {showGroup && <div className={styles.groupLabel}>{item.group}</div>}
                  <button
                    type="button"
                    role="option"
                    aria-selected={idx === activeIndex}
                    data-active={idx === activeIndex ? 'true' : undefined}
                    className={styles.item}
                    onMouseMove={() => setActiveIndex(idx)}
                    onFocus={() => setActiveIndex(idx)}
                    onClick={() => executeAt(idx)}
                  >
                    {ItemIcon && <ItemIcon className={styles.itemIcon} size={14} aria-hidden="true" />}
                    <span className={styles.itemMeta}>
                      <b>{item.label}</b>
                      {item.subtitle && <small>{item.subtitle}</small>}
                    </span>
                    {item.shortcut && <kbd className={styles.kbd}>{item.shortcut}</kbd>}
                  </button>
                </Fragment>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
