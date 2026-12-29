import { Popover as BasePopover } from '@base-ui/react/popover';
import type { ReactElement, ReactNode } from 'react';
import { useOverlayHost } from '../OverlayHost.tsx';
import styles from './Popover.module.css';

export type PopoverProps = {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  trigger: ReactElement;
  anchor?: BasePopover.Positioner.Props['anchor'];
  children: ReactNode;
  side?: 'top' | 'bottom' | 'left' | 'right';
  align?: 'start' | 'center' | 'end';
  sideOffset?: number;
  className?: string;
  triggerClassName?: string;
  ariaLabel?: string;
};

export function Popover({
  open,
  onOpenChange,
  trigger,
  anchor,
  children,
  side = 'bottom',
  align = 'start',
  sideOffset = 6,
  className = '',
  triggerClassName = '',
  ariaLabel,
}: PopoverProps) {
  const container = useOverlayHost();
  return (
    <BasePopover.Root open={open} onOpenChange={onOpenChange}>
      <BasePopover.Trigger className={triggerClassName || undefined} render={trigger} />
      <BasePopover.Portal container={container}>
        <BasePopover.Positioner anchor={anchor} side={side} align={align} sideOffset={sideOffset} collisionPadding={8} style={{ zIndex: 70 }}>
          <BasePopover.Popup
            aria-label={ariaLabel}
            className={className ? `${styles.popup} ${className}` : styles.popup}
          >
            {children}
          </BasePopover.Popup>
        </BasePopover.Positioner>
      </BasePopover.Portal>
    </BasePopover.Root>
  );
}
