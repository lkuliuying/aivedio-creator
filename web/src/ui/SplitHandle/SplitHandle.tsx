import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import styles from './SplitHandle.module.css';

export function SplitHandle({
  side,
  value,
  min,
  max,
  defaultValue,
  ariaLabel,
  onChange,
  onCommit,
  className = '',
}: {
  side: 'left' | 'right';
  value: number;
  min: number;
  max: number;
  defaultValue: number;
  ariaLabel: string;
  onChange: (next: number) => void;
  onCommit: (next: number) => void;
  className?: string;
}) {
  const [dragging, setDragging] = useState(false);
  const startRef = useRef<{ x: number; initial: number } | null>(null);
  const latestRef = useRef(value);
  latestRef.current = value;

  const clampValue = (n: number) => Math.max(min, Math.min(max, Math.round(n)));

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    startRef.current = { x: e.clientX, initial: value };
    setDragging(true);
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const start = startRef.current;
    if (!start) return;
    const dx = e.clientX - start.x;
    const next = clampValue(start.initial + (side === 'left' ? dx : -dx));
    latestRef.current = next;
    onChange(next);
  };

  const endDrag = () => {
    if (!startRef.current) return;
    startRef.current = null;
    setDragging(false);
    onCommit(latestRef.current);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 24 : 8;
    let delta = 0;
    if (e.key === 'ArrowLeft') delta = side === 'left' ? -step : step;
    else if (e.key === 'ArrowRight') delta = side === 'left' ? step : -step;
    else if (e.key === 'Home') {
      e.preventDefault();
      onChange(min);
      onCommit(min);
      return;
    } else if (e.key === 'End') {
      e.preventDefault();
      onChange(max);
      onCommit(max);
      return;
    } else return;
    e.preventDefault();
    const next = clampValue(value + delta);
    onChange(next);
    onCommit(next);
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={ariaLabel}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      tabIndex={0}
      title={`${ariaLabel}（双击恢复默认）`}
      data-dragging={dragging ? 'true' : undefined}
      className={className ? `${styles.handle} ${className}` : styles.handle}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onKeyDown={onKeyDown}
      onDoubleClick={() => {
        onChange(defaultValue);
        onCommit(defaultValue);
      }}
    />
  );
}
