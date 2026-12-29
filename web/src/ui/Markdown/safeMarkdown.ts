import { marked, type Token } from 'marked';

/** Allow only safe navigation schemes; reject javascript:, data:, vbscript:, etc. */
export function safeLinkHref(href: string | undefined): string | null {
  if (!href) return null;
  const trimmed = href.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('#') || trimmed.startsWith('/')) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'mailto:') {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}

export function parseMarkdownTokens(source: string): Token[] {
  if (!source) return [];
  return marked.lexer(source, { gfm: true, breaks: true });
}
