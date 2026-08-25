/* oxlint-disable jsx-a11y/prefer-tag-over-role -- 調整可能なARIAセパレーターにはポインターとキーボード操作が必要。 */
import { useRef, type KeyboardEvent, type PointerEvent } from 'react';

export interface PaneResizerProps {
  label: string;
  value: number;
  direction: 'growRight' | 'growLeft';
  orientation?: 'vertical' | 'horizontal';
  min?: number;
  max?: number;
  valueUnit?: 'pixels' | 'percent';
  compact?: boolean;
  onChange: (value: number) => void;
}

function adjacentPaneExtent(
  element: HTMLElement,
  orientation: 'vertical' | 'horizontal',
): number | undefined {
  const previous = element.previousElementSibling;
  const next = element.nextElementSibling;
  if (!previous || !next) return undefined;
  const previousBounds = previous.getBoundingClientRect();
  const nextBounds = next.getBoundingClientRect();
  const extent =
    orientation === 'vertical'
      ? previousBounds.width + nextBounds.width
      : previousBounds.height + nextBounds.height;
  return extent > 0 ? extent : undefined;
}

export function PaneResizer({
  label,
  value,
  direction,
  orientation = 'vertical',
  min = 180,
  max = 520,
  valueUnit = 'pixels',
  compact = false,
  onChange,
}: PaneResizerProps) {
  const dragRef = useRef<{ pointer: number; value: number; extent: number } | null>(null);

  const clamp = (next: number): number => Math.min(max, Math.max(min, next));

  const startDrag = (event: PointerEvent<HTMLDivElement>): void => {
    const adjacentExtent =
      valueUnit === 'percent' ? adjacentPaneExtent(event.currentTarget, orientation) : undefined;
    const parentExtent =
      orientation === 'vertical'
        ? event.currentTarget.parentElement?.getBoundingClientRect().width
        : event.currentTarget.parentElement?.getBoundingClientRect().height;
    dragRef.current = {
      pointer: orientation === 'vertical' ? event.clientX : event.clientY,
      value,
      extent: adjacentExtent ?? (parentExtent || 1),
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const drag = (event: PointerEvent<HTMLDivElement>): void => {
    const start = dragRef.current;
    if (!start || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const delta = (orientation === 'vertical' ? event.clientX : event.clientY) - start.pointer;
    const scaledDelta = valueUnit === 'percent' ? (delta / start.extent) * 100 : delta;
    onChange(clamp(start.value + (direction === 'growRight' ? scaledDelta : -scaledDelta)));
  };

  const stopDrag = (event: PointerEvent<HTMLDivElement>): void => {
    dragRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);
  };

  const resizeWithKeyboard = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const step = valueUnit === 'percent' ? (event.shiftKey ? 10 : 2) : event.shiftKey ? 24 : 8;
    const directionMultiplier = direction === 'growRight' ? 1 : -1;
    const decrement = orientation === 'vertical' ? 'ArrowLeft' : 'ArrowUp';
    const increment = orientation === 'vertical' ? 'ArrowRight' : 'ArrowDown';
    if (event.key === decrement) {
      event.preventDefault();
      onChange(clamp(value - step * directionMultiplier));
    } else if (event.key === increment) {
      event.preventDefault();
      onChange(clamp(value + step * directionMultiplier));
    } else if (event.key === 'Home') {
      event.preventDefault();
      onChange(min);
    } else if (event.key === 'End') {
      event.preventDefault();
      onChange(max);
    }
  };

  return (
    <div
      role="separator"
      className={`pane-resizer${orientation === 'horizontal' ? ' is-horizontal' : ''}${compact ? ' is-compact' : ''}`}
      aria-label={label}
      aria-orientation={orientation}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={Math.round(value)}
      aria-valuetext={valueUnit === 'percent' ? `${Math.round(value)}%` : undefined}
      tabIndex={0}
      onKeyDown={resizeWithKeyboard}
      onPointerDown={startDrag}
      onPointerMove={drag}
      onPointerUp={stopDrag}
      onPointerCancel={stopDrag}
    />
  );
}
