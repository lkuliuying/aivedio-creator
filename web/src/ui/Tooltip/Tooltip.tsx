import { Tooltip as BaseTooltip } from '@base-ui/react/tooltip';
import type { ReactNode } from 'react';
import { useOverlayHost } from '../OverlayHost.tsx';
import styles from './Tooltip.module.css';

export function TooltipProvider({ children }: { children: ReactNode }) {
  return (
    <BaseTooltip.Provider delay={420} closeDelay={0}>
      {children}
    </BaseTooltip.Provider>
  );
}

export function Tooltip({
  label,
  shortcut,
  children,
  side = 'bottom',
  align = 'center',
}: {
  label: string;
  shortcut?: string;
  children: ReactNode;
  side?: 'top' | 'bottom' | 'left' | 'right';
  align?: 'start' | 'center' | 'end';
}) {
  const container = useOverlayHost();
  return (
    <BaseTooltip.Root>
      <BaseTooltip.Trigger
        render={<span style={{ display: 'inline-flex', alignItems: 'center' }} />}
      >
        {children}
      </BaseTooltip.Trigger>
      <BaseTooltip.Portal container={container}>
        <BaseTooltip.Positioner side={side} align={align} sideOffset={6} collisionPadding={8} style={{ zIndex: 90 }}>
          <BaseTooltip.Popup className={styles.popup}>
            <span>{label}</span>
            {shortcut && <kbd className={styles.kbd}>{shortcut}</kbd>}
          </BaseTooltip.Popup>
        </BaseTooltip.Positioner>
      </BaseTooltip.Portal>
    </BaseTooltip.Root>
  );
}
