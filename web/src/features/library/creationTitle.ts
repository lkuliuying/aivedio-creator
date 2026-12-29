const graphemes = new Intl.Segmenter('zh-CN', { granularity: 'grapheme' });
const pause = /[，。、！？；：…,.!?;:\r\n]/u;

export function creationTitle(brief: string): string {
  const title: string[] = [];
  for (const { segment } of graphemes.segment(brief.trimStart())) {
    if (pause.test(segment)) {
      if (title.length) break;
      continue;
    }
    if (!title.length && !segment.trim()) continue;
    title.push(segment);
    if (title.length === 18) break;
  }
  return title.join('').trimEnd();
}
