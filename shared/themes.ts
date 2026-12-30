import type { ThemeId } from './desktop.ts';

export const DEFAULT_THEME: ThemeId = 'daylight';
export const THEME_ORDER: readonly ThemeId[] = [DEFAULT_THEME, 'studio-slate', 'darkroom'];

type Palette = {
  'bg-canvas': string; 'bg-sidebar': string; 'bg-surface': string; 'bg-elevated': string;
  'bg-subtle': string; 'bg-popover': string; hover: string; active: string; groove: string;
  ink: string; 'ink-2': string; 'ink-3': string; 'ink-hover': string;
  primary: string; 'on-primary': string; locator: string; warn: string;
  cyan: string; emerald: string; crimson: string; 'crimson-hover': string;
  'border-subtle': string; border: string; 'border-strong': string;
};
const matte = '#101010';
const ivory = '#f3efe6';

function theme(id: ThemeId, name: string, desc: string, colors: Palette) {
  const source = id === 'daylight' ? 'light' as const : 'dark' as const;
  return {
    id, name, desc,
    chrome: { source, background: colors['bg-canvas'], overlay: colors['bg-canvas'], symbol: colors['ink-2'] },
    preview: { canvas: colors['bg-canvas'], sidebar: colors['bg-sidebar'], surface: colors['bg-surface'],
      matte, accent: colors.locator, border: colors.border },
    colors: { ...colors, matte, 'on-matte': ivory, 'on-matte-2': '#c6c2b9', 'on-matte-3': '#a9a59d',
      'warn-on-matte': studio.warn, paper: source === 'light' ? colors['bg-sidebar'] : colors['bg-surface'],
      'paper-warm': colors['bg-surface'], 'paper-ink': colors.ink,
      'paper-secondary': colors['ink-2'], 'paper-crease': colors['border-strong'] },
  };
}
export type ThemeSpec = ReturnType<typeof theme>;
export type ThemeChrome = ThemeSpec['chrome'];
export type ThemePreview = ThemeSpec['preview'];

const studio: Palette = {
  'bg-sidebar': '#161618', 'bg-canvas': '#1c1c1f', 'bg-surface': '#222226', 'bg-subtle': '#1f1f24',
  'bg-elevated': '#29292e', 'bg-popover': '#242429', groove: '#131316', hover: '#2c2c32', active: '#33333a',
  ink: '#ececef', 'ink-2': '#a8a8b3', 'ink-3': '#9b9ba7', 'ink-hover': '#ffffff',
  primary: '#f4f4f6', 'on-primary': '#141416', locator: '#f05252', warn: '#f59e0b',
  cyan: '#2dd4bf', emerald: '#34d399', crimson: '#f87171', 'crimson-hover': '#fca5a5',
  'border-subtle': '#24242a', border: '#2d2d34', 'border-strong': '#3e3e47',
};

export const THEME_SPECS: Record<ThemeId, ThemeSpec> = {
  daylight: theme('daylight', '清朗白', '纯白画布与浅灰侧栏', {
    'bg-sidebar': '#f7f7f8', 'bg-canvas': '#ffffff', 'bg-surface': '#ffffff', 'bg-subtle': '#f8f9fa',
    'bg-elevated': '#f3f4f6', 'bg-popover': '#ffffff', groove: '#f2f3f5', hover: '#eceef0', active: '#e6e8ec',
    ink: '#18181b', 'ink-2': '#52525b', 'ink-3': '#63636e', 'ink-hover': '#09090b',
    primary: '#18181b', 'on-primary': '#ffffff', locator: '#e5484d', warn: '#b45309',
    cyan: '#0f766e', emerald: '#15803d', crimson: '#b91c1c', 'crimson-hover': '#991b1b',
    'border-subtle': '#eceef2', border: '#e2e5ea', 'border-strong': '#cfd4dd',
  }),
  'studio-slate': theme('studio-slate', '专业暗', '中性深灰画布与浅色控件', studio),
  darkroom: theme('darkroom', '深邃暗房', '低亮度中性背景，专注画面', {
    ...studio, 'bg-sidebar': '#0c0c0e', 'bg-canvas': '#111113', 'bg-surface': '#18181b', 'bg-subtle': '#151519',
    'bg-elevated': '#212126', 'bg-popover': '#1d1d22', groove: '#08080a', hover: '#26262c', active: '#2f2f36',
    ink: '#e7e7eb', 'ink-2': '#a4a4ad', 'ink-3': '#9696a0', primary: '#eaeae8', 'on-primary': '#111113',
    'border-subtle': '#1e1e23', border: '#27272e', 'border-strong': '#383842',
  }),
};

// 在构建时生成 CSS。窗口与设置预览使用同一份色板，切换主题仅需修改 data-theme。
export function themeCss() {
  return THEME_ORDER.map(id => {
    const { colors, chrome } = THEME_SPECS[id];
    const vars = Object.entries(colors).map(([key, value]) => '--vc-' + key + ':' + value).join(';');
    const fallback = id === DEFAULT_THEME ? ':root,' : '';
    return fallback + ':root[data-theme="' + id + '"]{color-scheme:' + chrome.source + ';' + vars + '}';
  }).join('\n');
}
