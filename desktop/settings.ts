import { mkdir, readFile } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { atomicWrite, serialized } from '../server/storage.ts';
import { parseShortcuts, restoreShortcuts } from '../shared/shortcuts.ts';
import { DEFAULT_THEME, THEME_ORDER } from '../shared/themes.ts';
import {
  AGENT_EFFORTS, DEFAULT_CODEX_QUOTA_POLICY, MODEL_NAME_RE, isCodexQuotaPolicy,
  type AgentDefaults, type AgentId, type AppSettings, type MotionMode, type ReasoningEffort, type ThemeId,
} from '../shared/desktop.ts';

export { MODEL_NAME_RE };

const THEMES = new Set(THEME_ORDER);
const MOTIONS = new Set<MotionMode>(['system', 'standard', 'reduced']);
const AGENT_IDS: AgentId[] = ['codex', 'claude', 'agy'];

function sanitizeAgentDefaults(raw: unknown): Partial<Record<AgentId, AgentDefaults>> {
  const result: Partial<Record<AgentId, AgentDefaults>> = {};
  if (!raw || typeof raw !== 'object') return result;
  const input = raw as Record<string, unknown>;
  for (const id of AGENT_IDS) {
    const entry = input[id];
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const clean: AgentDefaults = {};
    if (typeof obj.model === 'string') {
      const trimmed = obj.model.trim();
      if (trimmed && MODEL_NAME_RE.test(trimmed)) clean.model = trimmed;
    }
    if (typeof obj.effort === 'string' && AGENT_EFFORTS[id].includes(obj.effort as ReasoningEffort)) {
      clean.effort = obj.effort as ReasoningEffort;
    }
    if (clean.model || clean.effort) result[id] = clean;
  }
  return result;
}

function uniqueAbsolutePaths(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string' || !item.trim() || !isAbsolute(item)) continue;
    const normalized = resolve(item);
    const key = process.platform === 'win32' ? normalized.toLowerCase() : normalized;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(normalized);
  }
  return out;
}

export function normalizeSettings(raw: unknown, defaultWorksRoot: string): AppSettings {
  const fallbackRoot = resolve(defaultWorksRoot);
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const theme: ThemeId = typeof obj.theme === 'string' && THEMES.has(obj.theme as ThemeId)
    ? (obj.theme as ThemeId)
    : DEFAULT_THEME;
  const motion: MotionMode = typeof obj.motion === 'string' && MOTIONS.has(obj.motion as MotionMode)
    ? (obj.motion as MotionMode)
    : 'system';
  const worksRoot = typeof obj.worksRoot === 'string' && obj.worksRoot.trim() && isAbsolute(obj.worksRoot)
    ? resolve(obj.worksRoot)
    : fallbackRoot;
  const externalWorks = uniqueAbsolutePaths(obj.externalWorks);
  const agentDefaults = sanitizeAgentDefaults(obj.agentDefaults);
  const shortcuts = restoreShortcuts(obj.shortcuts);
  const codexQuotaPolicy = !Object.hasOwn(obj, 'codexQuotaPolicy') ? DEFAULT_CODEX_QUOTA_POLICY
    : isCodexQuotaPolicy(obj.codexQuotaPolicy) ? obj.codexQuotaPolicy : 'subscription';
  return { theme, motion, worksRoot, externalWorks, agentDefaults, shortcuts, codexQuotaPolicy };
}

/** Persistent desktop settings stored atomically and serialized under userData/settings.json. */
export class SettingsStore {
  readonly file: string;
  readonly defaultWorksRoot: string;
  private cache?: AppSettings;
  private historyRoots: string[] = [];

  constructor(userDataDir: string, defaultWorksRoot: string) {
    this.file = join(resolve(userDataDir), 'settings.json');
    this.defaultWorksRoot = resolve(defaultWorksRoot);
  }

  private async readDisk(): Promise<{ settings: AppSettings; historyRoots: string[] }> {
    // A damaged settings file must not silently enable spending an existing balance.
    let parsed: Record<string, unknown> = { codexQuotaPolicy: 'subscription' };
    try {
      const raw = JSON.parse(await readFile(this.file, 'utf8'));
      if (raw && typeof raw === 'object' && !Array.isArray(raw)) parsed = raw as Record<string, unknown>;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') parsed = {};
    }
    return {
      settings: normalizeSettings(parsed, this.defaultWorksRoot),
      historyRoots: uniqueAbsolutePaths(parsed.historyRoots),
    };
  }

  async load(): Promise<AppSettings> {
    if (this.cache) return structuredClone(this.cache);
    const { settings, historyRoots } = await this.readDisk();
    this.cache = settings;
    this.historyRoots = historyRoots;
    return structuredClone(settings);
  }

  async getHistoryRoots(): Promise<string[]> {
    await this.load();
    return [...this.historyRoots];
  }

  private async mutate(
    fn: (current: AppSettings, historyRoots: string[]) => Promise<{ next: AppSettings; historyRoots: string[] }> | { next: AppSettings; historyRoots: string[] },
  ): Promise<AppSettings> {
    return serialized(this.file, async () => {
      let current: AppSettings;
      let history: string[];
      if (this.cache) {
        current = structuredClone(this.cache);
        history = [...this.historyRoots];
      } else {
        const disk = await this.readDisk();
        current = disk.settings;
        history = disk.historyRoots;
      }
      const result = await fn(current, history);
      const normalized = normalizeSettings(result.next, this.defaultWorksRoot);
      const nextHistory = uniqueAbsolutePaths(result.historyRoots);
      await atomicWrite(this.file, JSON.stringify({ ...normalized, historyRoots: nextHistory }, null, 2));
      this.cache = normalized;
      this.historyRoots = nextHistory;
      return structuredClone(normalized);
    });
  }

  async update(patch: Partial<AppSettings>): Promise<AppSettings> {
    return this.mutate(async (current, historyRoots) => {
      if (Object.hasOwn(patch, 'codexQuotaPolicy') && !isCodexQuotaPolicy(patch.codexQuotaPolicy)) {
        throw new Error('无效的 Codex 额度使用策略，请重新选择。');
      }
      const shortcuts = patch.shortcuts === undefined ? current.shortcuts : parseShortcuts(patch.shortcuts);
      if (!shortcuts) throw new Error('快捷键无效或存在冲突，请检查后再保存。');
      const nextHistory = [...historyRoots];
      if (patch.worksRoot !== undefined) {
        if (typeof patch.worksRoot !== 'string' || !patch.worksRoot.trim() || !isAbsolute(patch.worksRoot)) {
          throw new Error('默认作品保存位置必须是有效的本机绝对路径');
        }
        const target = resolve(patch.worksRoot);
        await mkdir(target, { recursive: true });
        if (target.toLowerCase() !== current.worksRoot.toLowerCase()) {
          nextHistory.push(current.worksRoot);
        }
      }
      let mergedAgentDefaults = current.agentDefaults;
      if (patch.agentDefaults && typeof patch.agentDefaults === 'object') {
        mergedAgentDefaults = { ...current.agentDefaults };
        for (const id of AGENT_IDS) {
          const entry = patch.agentDefaults[id];
          if (!entry) continue;
          if (entry.model && entry.model.trim() && !MODEL_NAME_RE.test(entry.model.trim())) {
            throw new Error(`模型名称格式无效：${entry.model}`);
          }
          if (entry.effort !== undefined && !AGENT_EFFORTS[id].includes(entry.effort)) {
            throw new Error(`${id} 不支持所选思考强度：${entry.effort}`);
          }
          const prev = current.agentDefaults[id] ?? {};
          mergedAgentDefaults[id] = {
            ...prev,
            ...(entry.model !== undefined ? { model: entry.model } : {}),
            ...(entry.effort !== undefined ? { effort: entry.effort } : {}),
          };
        }
      }
      const next: AppSettings = {
        ...current,
        shortcuts,
        codexQuotaPolicy: patch.codexQuotaPolicy ?? current.codexQuotaPolicy,
        ...(patch.theme !== undefined ? { theme: patch.theme } : {}),
        ...(patch.motion !== undefined ? { motion: patch.motion } : {}),
        ...(patch.worksRoot !== undefined ? { worksRoot: resolve(patch.worksRoot) } : {}),
        ...(patch.externalWorks !== undefined ? { externalWorks: patch.externalWorks } : {}),
        agentDefaults: mergedAgentDefaults,
      };
      return { next, historyRoots: nextHistory };
    });
  }

  async addExternalWork(dir: string): Promise<AppSettings> {
    return this.mutate((current, historyRoots) => ({
      next: { ...current, externalWorks: [...current.externalWorks, dir] },
      historyRoots,
    }));
  }
}
