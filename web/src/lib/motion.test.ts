import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  BACKDROP_VARIANTS,
  DIALOG_EXIT_MS,
  DIALOG_EXIT_REDUCED_MS,
  INDICATOR_SPRING,
  INLINE_REVEAL_VARIANTS,
  MODAL_VARIANTS,
  PANEL_VARIANTS,
  POPOVER_VARIANTS,
  TOAST_BOTTOM_VARIANTS,
  TOAST_TRANSITION,
  TOAST_VARIANTS,
  UI_EASE_OUT,
  prefersReducedMotion,
  resolveEffectiveMotion,
} from './motion.ts';

describe('motion presets contract', () => {
  it('uses restrained spring and fast ease-out values', () => {
    assert.equal(INDICATOR_SPRING.type, 'spring');
    assert.ok(INDICATOR_SPRING.visualDuration <= 0.25);
    assert.ok(INDICATOR_SPRING.bounce >= 0 && INDICATOR_SPRING.bounce <= 0.15);
    assert.deepEqual([...UI_EASE_OUT], [0.23, 1, 0.32, 1]);
  });

  it('keeps exit transitions faster than entrances', () => {
    assert.ok(TOAST_TRANSITION.exit.duration < TOAST_TRANSITION.enter.duration);
    assert.ok(MODAL_VARIANTS.exit.transition.duration < MODAL_VARIANTS.visible.transition.duration);
    assert.ok(BACKDROP_VARIANTS.exit.transition.duration < BACKDROP_VARIANTS.visible.transition.duration);
    assert.ok(POPOVER_VARIANTS.exit.transition.duration < POPOVER_VARIANTS.visible.transition.duration);
    assert.ok(INLINE_REVEAL_VARIANTS.exit.transition.duration < INLINE_REVEAL_VARIANTS.visible.transition.duration);
    assert.ok(DIALOG_EXIT_REDUCED_MS < DIALOG_EXIT_MS);
  });

  it('never scales elements from zero', () => {
    const scales = [
      TOAST_VARIANTS.hidden.scale,
      TOAST_VARIANTS.exit.scale,
      TOAST_BOTTOM_VARIANTS.hidden.scale,
      TOAST_BOTTOM_VARIANTS.exit.scale,
      POPOVER_VARIANTS.hidden.scale,
      POPOVER_VARIANTS.exit.scale,
      MODAL_VARIANTS.hidden.scale,
      MODAL_VARIANTS.exit.scale,
    ];
    for (const value of scales) {
      assert.ok(value >= 0.9 && value < 1, `unexpected scale value: ${value}`);
    }
    assert.equal(PANEL_VARIANTS.visible.opacity, 1);
  });
});

describe('prefersReducedMotion', () => {
  it('returns false when window is unavailable', () => {
    assert.equal(prefersReducedMotion(), false);
  });

  it('reads matchMedia when available', () => {
    const prev = (globalThis as { window?: unknown }).window;
    try {
      (globalThis as { window?: unknown }).window = {
        matchMedia: (query: string) => ({ matches: query.includes('prefers-reduced-motion: reduce') }),
      };
      assert.equal(prefersReducedMotion(), true);

      (globalThis as { window?: unknown }).window = {
        matchMedia: () => ({ matches: false }),
      };
      assert.equal(prefersReducedMotion(), false);
    } finally {
      if (prev === undefined) delete (globalThis as { window?: unknown }).window;
      else (globalThis as { window?: unknown }).window = prev;
    }
  });
});

describe('resolveEffectiveMotion', () => {
  it('resolves all combinations of app preference and system reduced-motion', () => {
    assert.equal(resolveEffectiveMotion('system', false), 'standard');
    assert.equal(resolveEffectiveMotion('system', true), 'reduced');
    assert.equal(resolveEffectiveMotion('standard', false), 'standard');
    assert.equal(resolveEffectiveMotion('standard', true), 'standard');
    assert.equal(resolveEffectiveMotion('reduced', false), 'reduced');
    assert.equal(resolveEffectiveMotion('reduced', true), 'reduced');
  });
});
