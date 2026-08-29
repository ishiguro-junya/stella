import { describe, expect, test } from 'vitest';

import {
  formatTerminalRendererDiagnostics,
  terminalFrameIsStable,
} from '../e2e/support/visual-regression';

describe('visual regression readiness', () => {
  test('does not treat identical frames as stable while the renderer is loading', () => {
    expect(
      terminalFrameIsStable({
        renderers: [
          {
            renderer: 'webgl',
            webglLoading: false,
            font: 'Menlo 13px',
            displayScale: 2,
            canvasCount: 1,
            domRowCount: 0,
            domTextLength: 0,
          },
          {
            renderer: 'loading',
            webglLoading: true,
            font: 'Menlo 13px',
            displayScale: 2,
            canvasCount: 1,
            domRowCount: 1,
            domTextLength: 20,
          },
        ],
        cropsMatch: true,
        dimensionsMatch: true,
        changedPixels: 0,
        foregroundPixels: 1,
      }),
    ).toBe(false);
  });

  test('treats stable frames as ready only after every DOM renderer has rows and text', () => {
    const stableFrame = {
      cropsMatch: true,
      dimensionsMatch: true,
      changedPixels: 0,
      foregroundPixels: 1,
    };
    expect(
      terminalFrameIsStable({
        ...stableFrame,
        renderers: [
          {
            renderer: 'dom',
            webglLoading: false,
            font: 'Menlo 13px',
            displayScale: 2,
            canvasCount: 0,
            domRowCount: 1,
            domTextLength: 20,
          },
          {
            renderer: 'loading',
            webglLoading: true,
            font: 'Menlo 13px',
            displayScale: 2,
            canvasCount: 0,
            domRowCount: 1,
            domTextLength: 20,
          },
        ],
      }),
    ).toBe(false);
    expect(
      terminalFrameIsStable({
        ...stableFrame,
        renderers: [
          {
            renderer: 'dom',
            webglLoading: false,
            font: 'Menlo 13px',
            displayScale: 2,
            canvasCount: 0,
            domRowCount: 1,
            domTextLength: 20,
          },
        ],
      }),
    ).toBe(true);
  });

  test('formats renderer diagnostics for wait failures', () => {
    expect(
      formatTerminalRendererDiagnostics([
        {
          renderer: 'loading',
          webglLoading: true,
          font: 'Menlo 13px',
          displayScale: 2,
          canvasCount: 1,
          domRowCount: 0,
          domTextLength: 0,
        },
      ]),
    ).toBe(
      'host1: renderer=loading, webglLoading=true, font=Menlo 13px, displayScale=2, canvasCount=1, domRowCount=0, domTextLength=0',
    );
  });
});
