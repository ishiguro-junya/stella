import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { PaneResizer } from './PaneResizer';

describe('PaneResizer', () => {
  it('converts pointer movement to a percentage when requested', () => {
    const onChange = vi.fn<(value: number) => void>();
    const { container } = render(
      <div>
        <PaneResizer
          label="Resize terminal sessions"
          value={50}
          valueUnit="percent"
          direction="growRight"
          min={10}
          max={90}
          onChange={onChange}
        />
      </div>,
    );
    vi.spyOn(container.firstElementChild!, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, 400, 0),
    );
    const separator = screen.getByRole('separator', { name: 'Resize terminal sessions' });
    Object.defineProperty(separator, 'setPointerCapture', {
      value: vi.fn<(pointerId: number) => void>(),
    });
    Object.defineProperty(separator, 'hasPointerCapture', {
      value: vi.fn<(pointerId: number) => boolean>(() => true),
    });

    fireEvent.pointerDown(separator, { pointerId: 1, clientX: 100 });
    fireEvent.pointerMove(separator, { pointerId: 1, clientX: 140 });

    expect(onChange).toHaveBeenCalledWith(60);
    expect(separator).toHaveAttribute('aria-valuetext', '50%');
  });

  it('uses only the adjacent panes for a percentage drag in a three-pane layout', () => {
    const onChange = vi.fn<(value: number) => void>();
    const { container } = render(
      <div>
        <div data-testid="first-pane" />
        <PaneResizer
          label="Resize adjacent terminal sessions"
          value={50}
          valueUnit="percent"
          direction="growRight"
          min={10}
          max={90}
          onChange={onChange}
        />
        <div data-testid="second-pane" />
        <div data-testid="third-pane" />
      </div>,
    );
    vi.spyOn(container.firstElementChild!, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, 600, 0),
    );
    vi.spyOn(screen.getByTestId('first-pane'), 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, 100, 0),
    );
    vi.spyOn(screen.getByTestId('second-pane'), 'getBoundingClientRect').mockReturnValue(
      new DOMRect(100, 0, 100, 0),
    );
    const separator = screen.getByRole('separator', { name: 'Resize adjacent terminal sessions' });
    Object.defineProperty(separator, 'setPointerCapture', {
      value: vi.fn<(pointerId: number) => void>(),
    });
    Object.defineProperty(separator, 'hasPointerCapture', {
      value: vi.fn<(pointerId: number) => boolean>(() => true),
    });

    fireEvent.pointerDown(separator, { pointerId: 1, clientX: 100 });
    fireEvent.pointerMove(separator, { pointerId: 1, clientX: 120 });

    expect(onChange).toHaveBeenCalledWith(60);
  });
});
