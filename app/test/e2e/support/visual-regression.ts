export interface TerminalRendererDiagnostics {
  renderer: string;
  webglLoading: boolean;
  font: string;
  displayScale: number;
  canvasCount: number;
  domRowCount: number;
  domTextLength: number;
}

export function terminalRenderersReady(renderers: readonly TerminalRendererDiagnostics[]): boolean {
  return (
    renderers.length > 0 &&
    renderers.every(({ renderer, canvasCount, domRowCount, domTextLength }) => {
      if (renderer === 'webgl') return canvasCount > 0;
      if (renderer === 'dom') return domRowCount > 0 && domTextLength > 0;
      return false;
    })
  );
}

export function terminalFrameIsStable({
  renderers,
  cropsMatch,
  dimensionsMatch,
  changedPixels,
  foregroundPixels,
}: {
  renderers: readonly TerminalRendererDiagnostics[];
  cropsMatch: boolean;
  dimensionsMatch: boolean;
  changedPixels: number;
  foregroundPixels: number;
}): boolean {
  return (
    terminalRenderersReady(renderers) &&
    cropsMatch &&
    dimensionsMatch &&
    changedPixels === 0 &&
    foregroundPixels > 0
  );
}

export function formatTerminalRendererDiagnostics(
  diagnostics: readonly TerminalRendererDiagnostics[],
): string {
  return diagnostics
    .map(
      (diagnostic, index) =>
        `host${index + 1}: renderer=${diagnostic.renderer}, webglLoading=${diagnostic.webglLoading}, font=${diagnostic.font}, displayScale=${diagnostic.displayScale}, canvasCount=${diagnostic.canvasCount}, domRowCount=${diagnostic.domRowCount}, domTextLength=${diagnostic.domTextLength}`,
    )
    .join('; ');
}
