export const MAX_CATEGORY_LENGTH = 32;
export const MAX_CATEGORIES = 50;
export const CATEGORY_ALL = 'all';
export const CATEGORY_UNCATEGORIZED = '__uncategorized__';
export const UNCATEGORIZED_LABEL = '未分类';

const RESERVED_NAMES = new Set(['全部', UNCATEGORIZED_LABEL, CATEGORY_ALL, CATEGORY_UNCATEGORIZED]);
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

export function normalizeCategoryName(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || CONTROL_CHARS.test(raw)) return undefined;
  return raw.replace(/\s+/g, ' ').trim() || undefined;
}

export function categoryKey(name: string): string {
  return name.trim().toLocaleLowerCase('zh-CN');
}

export function validateCategoryName(raw: unknown): string {
  if (typeof raw !== 'string') throw new Error('分类名称必须是字符串');
  if (CONTROL_CHARS.test(raw) || /[\u0085\u2028\u2029]/.test(raw)) {
    throw new Error('分类名称不能包含换行或控制字符');
  }
  const name = normalizeCategoryName(raw);
  if (!name) throw new Error('分类名称不能为空');
  if (name.length > MAX_CATEGORY_LENGTH) throw new Error(`分类名称不能超过 ${MAX_CATEGORY_LENGTH} 个字符`);
  if (RESERVED_NAMES.has(categoryKey(name))) throw new Error(`「${name}」是保留名称，不能用作分类`);
  return name;
}

function distinctCategories(items: readonly unknown[], limit = Infinity): string[] {
  const names = new Map<string, string>();
  for (const item of items) {
    if (typeof item !== 'string') continue;
    let name: string;
    try {
      name = validateCategoryName(item);
    } catch {
      continue;
    }
    const key = categoryKey(name);
    if (!names.has(key)) names.set(key, name);
    if (names.size === limit) break;
  }
  return [...names.values()];
}

export function sanitizeCategoryList(raw: unknown): string[] {
  return Array.isArray(raw) ? distinctCategories(raw, MAX_CATEGORIES) : [];
}

export function collectCategories(configured: readonly string[], projects: readonly { category?: string }[]): string[] {
  // 登记上限不应隐藏作品正在使用的其他分类。
  return distinctCategories([...configured, ...projects.map(p => p.category)]);
}
