import { ContextMenu as BaseContextMenu } from '@base-ui/react/context-menu';
import { Menu } from '@base-ui/react/menu';
import { CaretRight } from '@phosphor-icons/react';
import type { ReactElement, ReactNode } from 'react';
import { useOverlayHost } from '../OverlayHost.tsx';
import styles from './ContextMenu.module.css';

export type MenuEntry =
  | { kind?: 'item'; id: string; label: string; icon?: ReactNode; shortcut?: string; danger?: boolean; disabled?: boolean; onSelect: () => void }
  | { kind: 'submenu'; id: string; label: string; icon?: ReactNode; disabled?: boolean; items: MenuEntry[] }
  | { kind: 'separator'; id: string };

// Both Base UI roots share the same popup and submenu primitives.
function MenuPopup({ items, align, sideOffset }: {
  items: MenuEntry[];
  align?: 'start' | 'end';
  sideOffset?: number;
}) {
  const container = useOverlayHost();
  return (
    <Menu.Portal container={container}>
      <Menu.Positioner align={align} sideOffset={sideOffset} className={styles.positioner}>
        <Menu.Popup className={styles.popup}>
          {items.map(entry => {
            if (entry.kind === 'separator') return <Menu.Separator key={entry.id} className={styles.separator} />;
            const label = <span className={styles.label} title={entry.label}>{entry.label}</span>;
            if (entry.kind === 'submenu') return (
              <BaseContextMenu.SubmenuRoot key={entry.id}>
                <BaseContextMenu.SubmenuTrigger disabled={entry.disabled} className={styles.item}>
                  {entry.icon}{label}<CaretRight className={styles.caret} size={12} />
                </BaseContextMenu.SubmenuTrigger>
                <MenuPopup items={entry.items} sideOffset={4} />
              </BaseContextMenu.SubmenuRoot>
            );
            return (
              <Menu.Item key={entry.id} disabled={entry.disabled} onClick={entry.onSelect}
                className={entry.danger ? `${styles.item} ${styles.danger}` : styles.item}>
                {entry.icon}{label}
                {entry.shortcut && <span className={styles.shortcut}>{entry.shortcut}</span>}
              </Menu.Item>
            );
          })}
        </Menu.Popup>
      </Menu.Positioner>
    </Menu.Portal>
  );
}

export function ContextMenu({
  items,
  children,
}: {
  items: MenuEntry[];
  children: ReactNode;
}) {
  return (
    <BaseContextMenu.Root>
      <BaseContextMenu.Trigger render={<div style={{ display: 'contents' }} />}>
        {children}
      </BaseContextMenu.Trigger>
      <MenuPopup items={items} />
    </BaseContextMenu.Root>
  );
}

export function DropdownMenu({ items, children }: { items: MenuEntry[]; children: ReactElement }) {
  return (
    <Menu.Root>
      <Menu.Trigger render={children} />
      <MenuPopup items={items} align="end" sideOffset={4} />
    </Menu.Root>
  );
}
