import { Autocomplete } from '@base-ui/react/autocomplete';
import { ArrowClockwise, CaretDown, X } from '@phosphor-icons/react';
import { useMemo, useState } from 'react';
import type { AgentModelOption } from '../../../../shared/desktop.ts';
import { useOverlayHost } from '../../ui/OverlayHost.tsx';
import styles from './ModelPicker.module.css';

export type ModelPickerProps = {
  value: string;
  onChange: (next: string) => void;
  onCommit?: (next: string) => void;
  options: readonly AgentModelOption[];
  defaultModel?: string;
  checking?: boolean;
  disabled?: boolean;
  invalid?: boolean;
  error?: string;
  ariaLabel?: string;
  onRetryDetect?: () => void;
};

/** Free-form model selector supporting both CLI-discovered options and custom manual model IDs. */
export function ModelPicker({
  value,
  onChange,
  onCommit,
  options,
  defaultModel,
  checking = false,
  disabled = false,
  invalid = false,
  error,
  ariaLabel = '选择或输入模型',
  onRetryDetect,
}: ModelPickerProps) {
  const container = useOverlayHost();
  const [open, setOpen] = useState(false);
  const items = useMemo(() => {
    const list = options.map(opt => opt.id);
    if (defaultModel && !list.includes(defaultModel)) list.unshift(defaultModel);
    return list;
  }, [options, defaultModel]);

  const placeholder = defaultModel
    ? `CLI 默认（${defaultModel}）`
    : checking
      ? '正在检测模型…'
      : '留空使用 CLI 默认，或输入模型 ID';

  return (
    <div>
      <Autocomplete.Root
        items={items}
        filter={items.includes(value) ? null : (id, query) => {
          const label = options.find(opt => opt.id === id)?.label ?? '';
          return (id + ' ' + label).toLowerCase().includes(query.toLowerCase());
        }}
        open={open}
        onOpenChange={setOpen}
        value={value}
        onValueChange={(nextValue, details) => {
          // Escape dismisses the popup. Base UI would also clear a focused input on close.
          if (details.reason === 'escape-key') {
            details.cancel();
            details.allowPropagation();
            return;
          }
          onChange(nextValue);
          if (details.reason === 'item-press') onCommit?.(nextValue.trim());
        }}
        openOnInputClick
        disabled={disabled}
      >
        <div className={styles.wrap} data-invalid={invalid || !!error ? 'true' : undefined}>
          <Autocomplete.Input
            className={styles.input}
            aria-label={ariaLabel}
            placeholder={placeholder}
            maxLength={100}
            onBlur={() => onCommit?.(value.trim())}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !open && !e.nativeEvent.isComposing) {
                onCommit?.(value.trim());
              }
            }}
          />
          <div className={styles.actions}>
            {value && !disabled && (
              <button
                type="button"
                className={styles.iconBtn}
                aria-label="清空模型"
                title="清空并恢复 CLI 默认"
                onMouseDown={e => e.preventDefault()}
                onClick={() => {
                  onChange('');
                  onCommit?.('');
                }}
              >
                <X size={12} weight="bold" />
              </button>
            )}
            <Autocomplete.Trigger className={styles.iconBtn} aria-label="展开模型列表">
              <CaretDown size={12} />
            </Autocomplete.Trigger>
          </div>
        </div>

        <Autocomplete.Portal container={container}>
          <Autocomplete.Positioner side="bottom" align="start" sideOffset={4} collisionPadding={8} style={{ zIndex: 80 }}>
            <Autocomplete.Popup className={styles.popup}>
              <Autocomplete.Empty className={styles.empty}>
                <span>
                  {checking ? '正在探测本机可用模型…' : value.trim() ? '将使用手动输入的自定义模型 ID' : '暂无可选模型列表'}
                </span>
                {onRetryDetect && !checking && (
                  <button type="button" className={styles.retryBtn} onClick={onRetryDetect}>
                    <ArrowClockwise size={12} /> 重新检测
                  </button>
                )}
              </Autocomplete.Empty>
              <Autocomplete.List>
                {(id: string) => (
                  <Autocomplete.Item
                    key={id}
                    value={id}
                    title={id}
                    className={styles.item}
                  >
                    <span className={styles.itemId}>{id}</span>
                    {(id === defaultModel || options.some(opt => opt.id === id && opt.isDefault))
                      && <span className={styles.itemTag}>默认</span>}
                  </Autocomplete.Item>
                )}
              </Autocomplete.List>
            </Autocomplete.Popup>
          </Autocomplete.Positioner>
        </Autocomplete.Portal>
      </Autocomplete.Root>
      {error && <div className={styles.errorText} role="alert">{error}</div>}
    </div>
  );
}
