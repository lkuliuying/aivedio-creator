import { motion } from 'motion/react';
import { INDICATOR_SPRING } from './motion.ts';

interface IndicatorProps {
  layoutId: string;
  className?: string;
}

/** Shared-layout sliding highlight pill placed inside a positioned, isolated button. */
export function SlideThumb({ layoutId, className }: IndicatorProps) {
  return (
    <motion.span
      aria-hidden="true"
      layoutId={layoutId}
      className={className ? `vc-slide-thumb ${className}` : 'vc-slide-thumb'}
      transition={INDICATOR_SPRING}
    />
  );
}

/** Shared-layout sliding bottom underline for panel tab rails. */
export function TabUnderline({ layoutId, className }: IndicatorProps) {
  return (
    <motion.span
      aria-hidden="true"
      layoutId={layoutId}
      className={className ? `vc-tab-underline ${className}` : 'vc-tab-underline'}
      transition={INDICATOR_SPRING}
    />
  );
}
