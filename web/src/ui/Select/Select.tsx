import { Select as BaseSelect } from '@base-ui/react/select';
import { CaretDown, Check } from '@phosphor-icons/react';
import { useOverlayHost } from '../OverlayHost.tsx';
import styles from './Select.module.css';

export type SelectOption<T extends string = string> = {
  value: T;
  label: string;
  disabled?: boolean;
};

export type SelectProps<T extends string = string> = {
  value: T;
  options: readonly SelectOption<T>[];
  onChange: (value: T) => void;
  ariaLabel: string;
  title?: string;
  placeholder?: string;
  disabled?: boolean;
  size?: 'sm' | 'md';
  align?: 'start' | 'end';
  className?: string;
};

export function Select<T extends string>({
  value, options, onChange, ariaLabel, title, placeholder, disabled, size = 'md', align = 'start', className,
}: SelectProps<T>) {
  const container = useOverlayHost();
  // Empty strings are valid options, even when Base UI marks the value as a placeholder.
  const selectedLabel = options.find(option => option.value === value)?.label ?? placeholder;
  return (
    <BaseSelect.Root<T> modal={false} items={options} value={value} disabled={disabled}
      onValueChange={next => { if (next !== null) onChange(next); }}>
      <BaseSelect.Trigger className={[styles.trigger, className].filter(Boolean).join(' ')}
        aria-label={ariaLabel} title={title} data-size={size} data-own-focus>
        <BaseSelect.Value className={styles.value}>{() => selectedLabel}</BaseSelect.Value>
        <CaretDown className={styles.caret} size={12} aria-hidden="true" />
      </BaseSelect.Trigger>
      <BaseSelect.Portal container={container}>
        <BaseSelect.Positioner className={styles.positioner} alignItemWithTrigger={false}
          side="bottom" align={align} sideOffset={4} collisionPadding={8} collisionBoundary={container}>
          <BaseSelect.Popup className={styles.popup}>
            <BaseSelect.List className={styles.list}>
              {options.map(option => (
                <BaseSelect.Item key={option.value} className={styles.item} value={option.value}
                  label={option.label} disabled={option.disabled} data-own-focus>
                  <BaseSelect.ItemText className={styles.value}>{option.label}</BaseSelect.ItemText>
                  <BaseSelect.ItemIndicator className={styles.check}>
                    <Check size={12} weight="bold" aria-hidden="true" />
                  </BaseSelect.ItemIndicator>
                </BaseSelect.Item>
              ))}
            </BaseSelect.List>
          </BaseSelect.Popup>
        </BaseSelect.Positioner>
      </BaseSelect.Portal>
    </BaseSelect.Root>
  );
}
