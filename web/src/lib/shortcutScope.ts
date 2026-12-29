const modal = 'dialog[open],[role="dialog"][aria-modal="true"],[role="alertdialog"][aria-modal="true"]';
const local = [
  'input', 'textarea', 'select', '[contenteditable]:not([contenteditable="false"])',
  '[role="textbox"]', '[role="dialog"]', '[role="option"]', '[role="listbox"]',
  '[role="menu"]', '[role="menuitem"]', '[role="combobox"]', '[role="separator"]',
].join(',');

/** Even if the focused input blurs, shortcuts never run behind a modal. */
export function modalOpen(root: Pick<Document, 'querySelector'> = document) {
  return !!root.querySelector(modal);
}

export function isShortcutBlocked(event: KeyboardEvent, root: Pick<Document, 'querySelector'> = document,
  scope: 'single' | 'review' | 'library' | 'app' = 'single') {
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.metaKey) return true;
  if (scope === 'single' && (event.altKey || event.ctrlKey)) return true;
  const target = event.target as Element | null;
  if (modalOpen(root)) return true;
  if (target?.closest?.(local)) {
    // Keep Ctrl+K and Ctrl+, available while drafting, but never take over text editing.
    return scope !== 'app' || !(event.ctrlKey || event.altKey)
      || !target.closest('textarea,input[type="search"],input[type="text"]')
      || (event.ctrlKey && ['a', 'c', 'x', 'v', 'z', 'y'].includes(event.key.toLowerCase()));
  }
  return event.key === ' ' && !!target?.closest?.('button,a[href],[role="button"]');
}
