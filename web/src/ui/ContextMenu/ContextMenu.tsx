import { ContextMenu as BaseContextMenu } from '@base-ui/react/context-menu';
import type { ReactNode } from 'react';
import { useOverlayHost } from '../OverlayHost.tsx';
import styles from './ContextMenu.module.css';

export type MenuEntry =
  | { kind?: 'item'; id: string; label: string; icon?: ReactNode; shortcut?: string; danger?: boolean; disabled?: boolean; onSelect: () => void }
  | { kind: 'separator'; id: string };

export function ContextMenu({
  items,
  children,
}: {
  items: MenuEntry[];
  children: ReactNode;
}) {
  const container = useOverlayHost();
  return (
    <BaseContextMenu.Root>
      <BaseContextMenu.Trigger render={<div style={{ display: 'contents' }} />}>
        {children}
      </BaseContextMenu.Trigger>
      <BaseContextMenu.Portal container={container}>
        <BaseContextMenu.Positioner style={{ zIndex: 80 }}>
          <BaseContextMenu.Popup className={styles.popup}>
            {items.map((entry) =>
              entry.kind === 'separator' ? (
                <BaseContextMenu.Separator key={entry.id} className={styles.separator} />
              ) : (
                <BaseContextMenu.Item
                  key={entry.id}
                  disabled={entry.disabled}
                  onClick={entry.onSelect}
                  className={entry.danger ? `${styles.item} ${styles.danger}` : styles.item}
                >
                  {entry.icon}
                  <span>{entry.label}</span>
                  {entry.shortcut && <span className={styles.shortcut}>{entry.shortcut}</span>}
                </BaseContextMenu.Item>
              ),
            )}
          </BaseContextMenu.Popup>
        </BaseContextMenu.Positioner>
      </BaseContextMenu.Portal>
    </BaseContextMenu.Root>
  );
}
