import type { ThemeId } from './desktop.ts';

export const THEME_ORDER: readonly ThemeId[] = ['studio-slate', 'daylight', 'darkroom'];

type Palette = {
  'bg-canvas': string; 'bg-sidebar': string; 'bg-surface': string; 'bg-elevated': string;
  'bg-popover': string; hover: string; active: string; groove: string;
  ink: string; 'ink-2': string; 'ink-3': string; 'ink-hover': string;
  primary: string; 'on-primary': string; locator: string; warn: string;
  cyan: string; emerald: string; crimson: string; 'crimson-hover': string;
  'border-subtle': string; border: string; 'border-strong': string;
};
const matte = '#101010';
const ivory = '#f3efe6';
const charcoal = '#171614';

function theme(id: ThemeId, name: string, desc: string, colors: Palette) {
  const source = id === 'daylight' ? 'light' as const : 'dark' as const;
  return {
    id, name, desc,
    chrome: { source, background: colors['bg-canvas'], overlay: colors['bg-sidebar'], symbol: colors['ink-2'] },
    preview: { canvas: colors['bg-canvas'], sidebar: colors['bg-sidebar'], surface: colors['bg-surface'],
      matte, accent: colors.locator, border: colors.border },
    colors: { ...colors, matte, 'on-matte': ivory, 'on-matte-2': '#c6c2b9', 'on-matte-3': '#a9a59d',
      'warn-on-matte': studio.warn, paper: '#ece6da', 'paper-warm': '#f4e8d6',
      'paper-ink': '#26241f', 'paper-secondary': '#625d54', 'paper-crease': '#afa99b' },
  };
}
export type ThemeSpec = ReturnType<typeof theme>;
export type ThemeChrome = ThemeSpec['chrome'];
export type ThemePreview = ThemeSpec['preview'];

const studio: Palette = {
  'bg-sidebar': charcoal, 'bg-canvas': '#1c1b19', 'bg-surface': '#252421',
  'bg-elevated': '#302e2a', 'bg-popover': '#2b2a27', groove: '#131210', hover: '#373530', active: '#403d37',
  ink: ivory, 'ink-2': '#b9b5ac', 'ink-3': '#a19e97', 'ink-hover': '#fffdf8',
  primary: ivory, 'on-primary': charcoal, locator: '#ff7043', warn: '#ffc162',
  cyan: '#8ac6cf', emerald: '#7bc89d', crimson: '#ff8982', 'crimson-hover': '#ffa59f',
  'border-subtle': 'rgb(255 252 242 / 8%)', border: 'rgb(255 252 242 / 13%)', 'border-strong': 'rgb(255 252 242 / 22%)',
};

export const THEME_SPECS: Record<ThemeId, ThemeSpec> = {
  'studio-slate': theme('studio-slate', '暖炭审片台', '暖炭工作台，银白按键与朱砂定位', studio),
  daylight: theme('daylight', '日光纸白', '明亮的纸面与深色墨迹', {
    'bg-sidebar': '#eeeae2', 'bg-canvas': '#f6f3ec', 'bg-surface': '#fffdf8',
    'bg-elevated': '#f5f1ea', 'bg-popover': '#fffefb', groove: '#e7e3db', hover: '#e9e5dc', active: '#dedad0',
    ink: '#211f1b', 'ink-2': '#514e48', 'ink-3': '#615e58', 'ink-hover': '#100f0e',
    primary: charcoal, 'on-primary': ivory, locator: '#b43d16', warn: '#874a05',
    cyan: '#17616b', emerald: '#166342', crimson: '#a72a26', 'crimson-hover': '#8a211b',
    'border-subtle': 'rgb(35 28 17 / 9%)', border: 'rgb(35 28 17 / 15%)', 'border-strong': 'rgb(35 28 17 / 24%)',
  }),
  darkroom: theme('darkroom', '深邃暗房', '低亮度中性背景，专注画面', {
    ...studio, 'bg-sidebar': '#0d0d0d', 'bg-canvas': '#141414', 'bg-surface': '#1c1c1c',
    'bg-elevated': '#272727', 'bg-popover': '#212121', groove: '#080808', hover: '#2e2e2e', active: '#363636',
    ink: '#e5e4e1', 'ink-2': '#b6b5b2', 'ink-3': '#a2a19f', primary: '#e5e4e1',
  }),
};

// 在构建时生成 CSS。窗口与设置预览使用同一份色板，切换主题仅需修改 data-theme。
export function themeCss() {
  return THEME_ORDER.map(id => {
    const { colors, chrome } = THEME_SPECS[id];
    const vars = Object.entries(colors).map(([key, value]) => '--vc-' + key + ':' + value).join(';');
    const fallback = id === 'studio-slate' ? ':root,' : '';
    return fallback + ':root[data-theme="' + id + '"]{color-scheme:' + chrome.source + ';' + vars + '}';
  }).join('\n');
}
