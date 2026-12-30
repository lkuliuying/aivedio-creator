/** Each row owns one binding. Empty strings explicitly unbind a default. */
const scopes = {
  app: '应用内',
  library: '作品库',
  review: '审片工作区',
  annotation: '导演要求 · 有待存框选',
  composer: '导演要求 · 无待存框选',
};
export type ShortcutScope = keyof typeof scopes;

function command(name: string, group: string, key: string, scope: ShortcutScope = 'review', repeat = false) {
  return { name, group, key, scope, context: scopes[scope], repeat };
}

export const SHORTCUTS = {
  palette: command('打开命令面板', '应用与导航', 'Ctrl+K', 'app'),
  settings: command('打开设置中心', '应用与导航', 'Ctrl+,', 'app'),
  search: command('搜索作品', '应用与导航', '/', 'library'),
  library: command('返回作品库', '应用与导航', ''),
  desk: command('画面与对话', '审片视图', ''),
  board: command('分镜总览', '审片视图', ''),
  cinema: command('切换沉浸放映', '审片视图', 'F'),
  sidebar: command('展开或收起右栏', '审片视图', 'P'),
  play: command('播放 / 暂停', '播放与逐帧', 'Space'),
  mute: command('静音 / 恢复声音', '播放与逐帧', 'M'),
  loop: command('循环当前镜头 / 清除循环', '播放与逐帧', 'L'),
  replay: command('从头重播', '播放与逐帧', 'R'),
  previous: command('上一帧', '播放与逐帧', 'ArrowLeft', 'review', true),
  next: command('下一帧', '播放与逐帧', 'ArrowRight', 'review', true),
  'previous-alt': command('上一帧 · 备用', '播放与逐帧', ',', 'review', true),
  'next-alt': command('下一帧 · 备用', '播放与逐帧', '.', 'review', true),
  back: command('后退一秒', '播放与逐帧', 'Shift+ArrowLeft', 'review', true),
  forward: command('前进一秒', '播放与逐帧', 'Shift+ArrowRight', 'review', true),
  'zoom-in': command('放大时间轴', '播放与逐帧', '=', 'review', true),
  'zoom-out': command('缩小时间轴', '播放与逐帧', '-', 'review', true),
  'zoom-fit': command('时间轴适配全片', '播放与逐帧', 'Shift+Z', 'review'),
  'compare-a': command('单看当前版 A', '版本对比', '1'),
  'compare-b': command('单看对照版 B', '版本对比', '2'),
  peek: command('按住暂看 B', '版本对比', 'Q'),
  mark: command('框选批注', '批注与交办', 'D'),
  snapshot: command('截取当前画面', '批注与交办', ''),
  'save-mark': command('保存本地批注', '批注与交办', 'Ctrl+Enter', 'annotation'),
  send: command('按当前模式发送', '批注与交办', 'Ctrl+Enter', 'composer'),
};
export type ShortcutId = keyof typeof SHORTCUTS;
export type ShortcutOverrides = Partial<Record<ShortcutId, string>>;
export const SHORTCUT_IDS = Object.keys(SHORTCUTS) as ShortcutId[];

export function keyFor(bindings: ShortcutOverrides, id: ShortcutId) {
  return bindings[id] ?? SHORTCUTS[id].key;
}

const input = new Set<ShortcutScope>(['annotation', 'composer']);
function overlaps(a: ShortcutScope, b: ShortcutScope) {
  return a === b || a === 'app' || b === 'app';
}

export function conflicts(bindings: ShortcutOverrides, id: ShortcutId, key: string) {
  if (!key) return [];
  return SHORTCUT_IDS.filter(other => other !== id && keyFor(bindings, other) === key &&
    overlaps(SHORTCUTS[id].scope, SHORTCUTS[other].scope));
}

const namedKeys = new Set(['Space', 'Enter', 'Home', 'End', 'PageUp', 'PageDown', 'Insert', 'Delete',
  'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Backspace']);
const editing = new Set(['Ctrl+A', 'Ctrl+C', 'Ctrl+V', 'Ctrl+X', 'Ctrl+Z', 'Ctrl+Y', 'Ctrl+Shift+Z', 'Ctrl+Shift+V']);

export function bindingError(id: ShortcutId, chord: string): string | undefined {
  if (!chord) return;
  const key = chord.split('+').at(-1)!;
  if (!/^(Ctrl\+)?(Alt\+)?(Shift\+)?[^+]+$/.test(chord)
    || !(namedKeys.has(key) || /^[A-Z0-9]$|^F([1-9]|1[0-9]|2[0-4])$/.test(key)
      || (key.length === 1 && ",./;'[]\\-`=".includes(key)))) {
    return '请使用字母、数字、符号、功能键或方向键，可搭配 Ctrl、Alt、Shift。';
  }
  if (['Enter', 'Shift+Enter', 'Alt+F4', 'Ctrl+Alt+Delete'].includes(chord)) return '这个组合保留给换行或系统操作。';
  if (input.has(SHORTCUTS[id].scope)) {
    if (editing.has(chord)) return '请保留复制、粘贴、撤销等文本编辑组合。';
    if (!/^(Ctrl|Alt)\+/.test(chord) && !/^F\d+$/.test(key)) return '输入框内请用 Ctrl、Alt 组合或功能键，避免打字时误发。';
  }
}

/** Treat a replacement or swap as one transaction, including when resetting one action. */
export function changeShortcut(current: ShortcutOverrides, id: ShortcutId, key: string) {
  const previous = keyFor(current, id);
  const occupied = conflicts(current, id, key);
  const replace = { ...current };
  const set = (target: ShortcutId, value: string) => {
    if (value === SHORTCUTS[target].key) delete replace[target];
    else replace[target] = value;
  };
  const error = bindingError(id, key);
  if (error) return { error, occupied, replace: current, swap: undefined };
  set(id, key);
  for (const other of occupied) set(other, '');
  const [other] = occupied;
  let swap: ShortcutOverrides | undefined;
  if (occupied.length === 1 && previous && !bindingError(other, previous) && !conflicts(replace, other, previous).length) {
    swap = { ...replace };
    if (previous === SHORTCUTS[other].key) delete swap[other];
    else swap[other] = previous;
  }
  return { error, occupied, replace, swap };
}

/** Validate the whole effective set after overlays, so even cross-scope swaps are atomic. */
export function parseShortcuts(raw: unknown): ShortcutOverrides | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
  const clean: ShortcutOverrides = {};
  for (const [name, value] of Object.entries(raw)) {
    if (!Object.hasOwn(SHORTCUTS, name) || typeof value !== 'string' || value.length > 40) return;
    const id = name as ShortcutId;
    if (bindingError(id, value)) return;
    if (value !== SHORTCUTS[id].key) clean[id] = value;
  }
  if (SHORTCUT_IDS.some(id => conflicts(clean, id, keyFor(clean, id)).length)) return;
  return clean;
}

/** Read obsolete command names only from saved settings. Never restore a direct production key. */
export function restoreShortcuts(raw: unknown): ShortcutOverrides {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const { make: _make, discuss, ...current } = raw as Record<string, unknown>;
  if (!Object.hasOwn(current, 'send') && discuss !== undefined) current.send = discuss;
  // 已保存的自定义键优先于新增的默认键，不因升级丢失整组设置。
  for (const id of ['zoom-in', 'zoom-out', 'zoom-fit'] as const) {
    if (!Object.hasOwn(current, id) && conflicts(current as ShortcutOverrides, id, SHORTCUTS[id].key).length) {
      current[id] = '';
    }
  }
  return parseShortcuts(current) ?? {};
}
