import { Fragment, useState, type RefObject } from 'react';
import { Select } from '@base-ui/react/select';
import { CaretDown, Check } from '@phosphor-icons/react';
import { EFFORT_LABELS, type ReasoningEffort } from '../../../../shared/desktop.ts';
import { useOverlayHost } from '../../ui/OverlayHost.tsx';
import styles from './EffortPicker.module.css';

type Props = {
  ariaLabel: string;
  levels: readonly ReasoningEffort[];
  value: ReasoningEffort | null;
  disabled?: boolean;
  unknown?: boolean;
  topBoundary?: RefObject<HTMLElement | null>;
  onChange: (level: ReasoningEffort) => void;
};

export function EffortPicker({ ariaLabel, levels, value, disabled, unknown, topBoundary, onChange }: Props) {
  const container = useOverlayHost();
  const [boundary, setBoundary] = useState<DOMRect>();
  const ungraded = value !== null && levels.length === 1 && levels[0] === 'default';
  return (
    <Select.Root<ReasoningEffort> modal={false}
      items={EFFORT_LABELS} value={value} disabled={disabled || ungraded}
      onValueChange={level => { if (level !== null) onChange(level); }}
      onOpenChange={open => {
        // Keep the dispatch controls visible even when the list flips above the trigger.
        if (open && topBoundary?.current) {
          const top = topBoundary.current.getBoundingClientRect().bottom;
          setBoundary(new DOMRect(0, top, window.innerWidth, window.innerHeight - top));
        }
      }}
    >
      <Select.Trigger className={styles.trigger} aria-label={ariaLabel} aria-invalid={value === null || undefined}>
        <Select.Value className={styles.value} placeholder="选择等级">
          {ungraded ? (unknown ? '未探测' : '不分级') : undefined}
        </Select.Value>
        <CaretDown className={styles.caret} size={12} aria-hidden="true" />
      </Select.Trigger>
      <Select.Portal container={container}>
        <Select.Positioner side="bottom" align="end" sideOffset={4} collisionPadding={8}
          alignItemWithTrigger={false} collisionBoundary={boundary ?? container} style={{ zIndex: 90 }}>
          <Select.Popup className={styles.popup}>
            <Select.List>
              {levels.map(level => (
                <Fragment key={level}>
                  <Select.Item className={styles.item} value={level} data-value={level} label={EFFORT_LABELS[level]}>
                    <Select.ItemText>{EFFORT_LABELS[level]}</Select.ItemText>
                    <Select.ItemIndicator className={styles.check}>
                      <Check size={12} weight="bold" aria-hidden="true" />
                    </Select.ItemIndicator>
                  </Select.Item>
                  {level === 'default' && levels.length > 1 && <Select.Separator className={styles.separator} />}
                </Fragment>
              ))}
            </Select.List>
          </Select.Popup>
        </Select.Positioner>
      </Select.Portal>
    </Select.Root>
  );
}
