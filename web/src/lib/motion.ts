/**
 * Shared motion presets and accessibility helpers for VideoCut Studio.
 * Pure TypeScript only (zero JSX / runtime imports) so node --test can import directly.
 */

export const UI_EASE_OUT = [0.23, 1, 0.32, 1] as const;

export const INDICATOR_SPRING = {
  type: 'spring' as const,
  visualDuration: 0.22,
  bounce: 0.06,
};

export const TOAST_TRANSITION = {
  enter: { duration: 0.22, ease: 'easeOut' as const },
  exit: { duration: 0.15, ease: UI_EASE_OUT },
};

export const PANEL_VARIANTS = {
  hidden: { opacity: 0, y: 4 },
  visible: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.16, ease: UI_EASE_OUT },
  },
};

export const INLINE_REVEAL_VARIANTS = {
  hidden: { opacity: 0, y: -4 },
  visible: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.16, ease: UI_EASE_OUT },
  },
  exit: {
    opacity: 0,
    y: -3,
    transition: { duration: 0.12, ease: UI_EASE_OUT },
  },
};

export const TOAST_VARIANTS = {
  hidden: { opacity: 0, y: -8, scale: 0.97 },
  visible: {
    opacity: 1,
    y: 0,
    scale: 1,
    transition: TOAST_TRANSITION.enter,
  },
  exit: {
    opacity: 0,
    y: -6,
    scale: 0.97,
    transition: TOAST_TRANSITION.exit,
  },
};

export const TOAST_BOTTOM_VARIANTS = {
  hidden: { opacity: 0, y: 8, scale: 0.97 },
  visible: {
    opacity: 1,
    y: 0,
    scale: 1,
    transition: TOAST_TRANSITION.enter,
  },
  exit: {
    opacity: 0,
    y: 6,
    scale: 0.97,
    transition: TOAST_TRANSITION.exit,
  },
};

export const POPOVER_VARIANTS = {
  hidden: { opacity: 0, scale: 0.96 },
  visible: {
    opacity: 1,
    scale: 1,
    transition: { duration: 0.18, ease: UI_EASE_OUT },
  },
  exit: {
    opacity: 0,
    scale: 0.96,
    transition: { duration: 0.14, ease: UI_EASE_OUT },
  },
};

export const BACKDROP_VARIANTS = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: { duration: 0.22, ease: UI_EASE_OUT },
  },
  exit: {
    opacity: 0,
    transition: { duration: 0.15, ease: UI_EASE_OUT },
  },
};

export const MODAL_VARIANTS = {
  hidden: { opacity: 0, scale: 0.96 },
  visible: {
    opacity: 1,
    scale: 1,
    transition: { duration: 0.22, ease: UI_EASE_OUT },
  },
  exit: {
    opacity: 0,
    scale: 0.97,
    transition: { duration: 0.15, ease: UI_EASE_OUT },
  },
};

export const DIALOG_EXIT_MS = 160;
export const DIALOG_EXIT_REDUCED_MS = 80;

export type MotionPreference = 'system' | 'standard' | 'reduced';
export type EffectiveMotion = 'standard' | 'reduced';

/** Resolve a single canonical motion state from user preference and OS setting. */
export function resolveEffectiveMotion(mode: MotionPreference, systemReduced: boolean): EffectiveMotion {
  if (mode === 'reduced') return 'reduced';
  if (mode === 'standard') return 'standard';
  return systemReduced ? 'reduced' : 'standard';
}

/** Safely detect reduced-motion preference (prefers resolved app state, then user override, then OS media query). */
export function prefersReducedMotion(): boolean {
  if (typeof document !== 'undefined') {
    const effective = document.documentElement?.dataset?.effectiveMotion;
    if (effective === 'reduced') return true;
    if (effective === 'standard') return false;
    const mode = document.documentElement?.dataset?.motion;
    if (mode === 'reduced') return true;
    if (mode === 'standard') return false;
  }
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}
