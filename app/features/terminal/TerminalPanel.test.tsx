import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { I18nProvider } from '../../i18n/i18n';
import type {
  PersistedRepositoryTerminal,
  TerminalDisplay,
  TerminalPreferences,
} from '../../persistence/preferences';
import { AppearanceProvider, type Appearance } from '../../theme/appearance';

const mocks = vi.hoisted(() => ({
  channels: [] as Array<{ onmessage?: (value: unknown) => void }>,
  dropListeners: [] as Array<
    (event: {
      payload: { paths: string[]; position: { x: number; y: number }; type: string };
    }) => void
  >,
  inputHandlers: [] as Array<(data: string) => void>,
  keyEventHandlers: [] as Array<(event: KeyboardEvent) => boolean>,
  onTerminalConstruct: undefined as (() => void) | undefined,
  onWebglImport: undefined as (() => void) | undefined,
  onWebglLoad: undefined as (() => void) | undefined,
  webglContextLossHandlers: [] as Array<() => void>,
  webglImportPromise: undefined as Promise<void> | undefined,
  webglLoadError: undefined as Error | undefined,
  webglAddons: [] as Array<{ dispose: ReturnType<typeof vi.fn> }>,
  invoke: vi.fn<(command: string, arguments_: Record<string, unknown>) => Promise<unknown>>(),
  isTauri: vi.fn<() => boolean>(),
  fitDimensions: { cols: 80, rows: 24 } as { cols: number; rows: number } | undefined,
  fitAddons: [] as Array<{
    fit: ReturnType<typeof vi.fn>;
    proposeDimensions: ReturnType<typeof vi.fn>;
  }>,
  autoRender: true,
  renderHandlers: [] as Array<(event: { end: number; start: number }) => void>,
  startResolvers: new Map<string, (sessionId: string) => void>(),
  titleHandlers: [] as Array<(title: string) => void>,
  terminals: [] as Array<{
    cols: number;
    attachCustomKeyEventHandler: ReturnType<typeof vi.fn>;
    dispose: ReturnType<typeof vi.fn>;
    element?: HTMLDivElement;
    loadAddon: ReturnType<typeof vi.fn>;
    onData: ReturnType<typeof vi.fn>;
    onRender: ReturnType<typeof vi.fn>;
    onTitleChange: ReturnType<typeof vi.fn>;
    options: Record<string, unknown>;
    refresh: ReturnType<typeof vi.fn>;
    resize: ReturnType<typeof vi.fn>;
    rows: number;
    write: ReturnType<typeof vi.fn>;
  }>,
}));
const terminalPreferences = {
  openOnRepositoryOpen: true,
  position: 'bottom' as const,
  shell: '/bin/zsh',
  startupScript: '',
  scrollback: 10000 as const,
};
const rightTerminalPreferences = { ...terminalPreferences, position: 'right' as const };

vi.mock('@tauri-apps/api/core', () => ({
  Channel: class {
    onmessage?: (value: unknown) => void;

    constructor() {
      mocks.channels.push(this);
    }
  },
  invoke: mocks.invoke,
  isTauri: mocks.isTauri,
}));
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: vi.fn<
    () => {
      onDragDropEvent: (
        listener: (event: {
          payload: { paths: string[]; position: { x: number; y: number }; type: string };
        }) => void,
      ) => Promise<() => void>;
    }
  >(() => ({
    onDragDropEvent: vi.fn<
      (
        listener: (event: {
          payload: { paths: string[]; position: { x: number; y: number }; type: string };
        }) => void,
      ) => Promise<() => void>
    >((listener) => {
      mocks.dropListeners.push(listener);
      return Promise.resolve(() => undefined);
    }),
  })),
}));
vi.mock('@xterm/xterm/css/xterm.css', () => ({}));
vi.mock('@xterm/xterm', () => ({
  Terminal: class {
    cols = 80;
    element?: HTMLDivElement;
    options = {};
    rows = 24;

    constructor() {
      mocks.terminals.push(this);
      mocks.onTerminalConstruct?.();
    }

    dispose = vi.fn<() => void>();
    attachCustomKeyEventHandler = vi.fn<(handler: (event: KeyboardEvent) => boolean) => void>(
      (handler) => {
        mocks.keyEventHandlers.push(handler);
      },
    );
    focus = vi.fn<() => void>();
    loadAddon = vi.fn<(addon: unknown) => void>((addon) => {
      if (
        typeof addon === 'object' &&
        addon !== null &&
        'isWebglAddon' in addon &&
        addon.isWebglAddon === true
      ) {
        if (mocks.webglLoadError) throw mocks.webglLoadError;
        mocks.onWebglLoad?.();
      }
    });
    onData = vi.fn<(handler: (data: string) => void) => void>((handler) => {
      mocks.inputHandlers.push(handler);
    });
    onRender = vi.fn<
      (handler: (event: { end: number; start: number }) => void) => { dispose: () => void }
    >((handler) => {
      mocks.renderHandlers.push(handler);
      return {
        dispose: () => {
          const index = mocks.renderHandlers.indexOf(handler);
          if (index >= 0) mocks.renderHandlers.splice(index, 1);
        },
      };
    });
    onTitleChange = vi.fn<(handler: (title: string) => void) => { dispose: () => void }>(
      (handler) => {
        mocks.titleHandlers.push(handler);
        return {
          dispose: () => {
            const index = mocks.titleHandlers.indexOf(handler);
            if (index >= 0) mocks.titleHandlers.splice(index, 1);
          },
        };
      },
    );
    open(host: HTMLElement) {
      this.element = document.createElement('div');
      host.append(this.element);
    }
    reset = vi.fn<() => void>();
    resize = vi.fn<(columns: number, rows: number) => void>((columns, rows) => {
      this.cols = columns;
      this.rows = rows;
    });
    refresh = vi.fn<(start: number, end: number) => void>(() => {
      if (!mocks.autoRender) return;
      queueMicrotask(() => {
        for (const handler of mocks.renderHandlers.slice())
          handler({ start: 0, end: this.rows - 1 });
      });
    });
    write = vi.fn<(value: string, complete?: () => void) => void>((_value, complete) =>
      complete?.(),
    );
  },
}));
vi.mock('@xterm/addon-fit', () => ({
  FitAddon: class {
    fit = vi.fn<() => void>(() => {
      const dimensions = mocks.fitDimensions;
      const terminal = mocks.terminals.at(-1);
      if (!dimensions || !terminal) return;
      terminal.rows = dimensions.rows;
      terminal.cols = dimensions.cols;
    });
    proposeDimensions = vi.fn<() => { cols: number; rows: number } | undefined>(
      () => mocks.fitDimensions,
    );

    constructor() {
      mocks.fitAddons.push(this);
    }
  },
}));
vi.mock('@xterm/addon-web-links', () => ({
  WebLinksAddon: class {
    handler: unknown;

    constructor(handler: unknown) {
      this.handler = handler;
    }
  },
}));
vi.mock('@xterm/addon-webgl', async () => {
  mocks.onWebglImport?.();
  await mocks.webglImportPromise;
  return {
    WebglAddon: class {
      dispose = vi.fn<() => void>();
      isWebglAddon = true;
      onContextLoss = vi.fn<(listener: () => void) => void>((listener) => {
        mocks.webglContextLossHandlers.push(listener);
      });

      constructor() {
        mocks.webglAddons.push(this);
      }
    },
  };
});
vi.mock('../../ui/RowActionMenu', () => ({
  RowActionMenu: ({
    items,
    onAction,
  }: {
    items: Array<{ action: string; label: string }>;
    onAction: (action: string) => void;
  }) => (
    <div>
      {items.map((item) => (
        <button key={item.action} type="button" onClick={() => onAction(item.action)}>
          {item.label}
        </button>
      ))}
    </div>
  ),
}));

import {
  discardTerminalRuntimes,
  stopRunningTerminals,
  stopTerminalsForRepository,
  TerminalPanel,
  type TerminalMetadataChange,
} from './TerminalPanel';

function Harness(props: {
  terminalId: string;
  terminalIds?: string[];
  display?: TerminalDisplay;
  applyMetadataChanges?: boolean;
  onMetadataChange?: TerminalMetadataChange;
  onHide?: () => void;
  codeFont?: 'sfMono' | 'menlo' | 'monaco';
  fontSize?: 80 | 90 | 100 | 110 | 120;
  appearance?: Appearance;
  position?: 'bottom' | 'right';
  repoId?: string;
  startupScript?: string;
}) {
  const {
    terminalId,
    terminalIds,
    display = 'single',
    applyMetadataChanges = true,
    onMetadataChange,
    onHide = () => undefined,
    codeFont = 'sfMono',
    fontSize = 100,
    appearance = 'system',
    position = 'bottom',
    repoId = 'repo',
    startupScript = '',
  } = props;
  const sessionIds = terminalIds ?? [terminalId];
  const [preferences, setPreferences] = useState<TerminalPreferences>({
    ...(position === 'right' ? rightTerminalPreferences : terminalPreferences),
    display,
    startupScript,
  });
  const [metadata, setMetadata] = useState<PersistedRepositoryTerminal>({
    sessions: sessionIds.map((sessionId) => ({ terminalId: sessionId })),
    selectedTerminalId: terminalId,
    bottomHeight: 240,
    rightWidth: 420,
    splitRatios: {},
  });
  const [maximized, setMaximized] = useState(false);
  return (
    <I18nProvider language="en">
      <AppearanceProvider appearance={appearance}>
        <TerminalPanel
          repoId={repoId}
          metadata={metadata}
          preferences={preferences}
          codeFont={codeFont}
          fontSize={fontSize}
          maximized={maximized}
          position={position}
          onMetadataChange={(next) => {
            onMetadataChange?.(next);
            if (typeof next === 'function') {
              if (applyMetadataChanges) setMetadata((current) => next(current) ?? current);
            } else if (
              next &&
              (applyMetadataChanges || next.selectedTerminalId !== metadata.selectedTerminalId)
            )
              setMetadata(next);
          }}
          onPreferencesChange={setPreferences}
          onSizeChange={() => undefined}
          onMaximizedChange={setMaximized}
          onHide={onHide}
        />
      </AppearanceProvider>
    </I18nProvider>
  );
}

function HiddenTerminalPanelHarness({ terminalId }: { terminalId: string }) {
  const [metadata, setMetadata] = useState<PersistedRepositoryTerminal>({
    sessions: [{ terminalId }, { terminalId: `${terminalId}-second` }],
    selectedTerminalId: terminalId,
    bottomHeight: 380,
    rightWidth: 560,
    splitRatios: { [terminalId]: 1.5 },
  });
  const [visible, setVisible] = useState(true);
  return (
    <I18nProvider language="en">
      <AppearanceProvider appearance="system">
        <button
          type="button"
          onClick={() => {
            setVisible(false);
            setMetadata((current) => ({
              ...current,
              bottomHeight: 240,
              rightWidth: 420,
              splitRatios: {},
            }));
          }}
        >
          Hide and reset
        </button>
        {visible ? (
          <TerminalPanel
            repoId="hidden-repo"
            metadata={metadata}
            preferences={{ ...terminalPreferences, display: 'split' }}
            maximized={false}
            position="bottom"
            onMetadataChange={(next) =>
              setMetadata((current) => {
                const nextMetadata = typeof next === 'function' ? next(current) : next;
                return nextMetadata ?? current;
              })
            }
            onPreferencesChange={() => undefined}
            onSizeChange={() => undefined}
            onMaximizedChange={() => undefined}
            onHide={() => undefined}
          />
        ) : null}
        <output data-testid="persisted-terminal">{JSON.stringify(metadata)}</output>
      </AppearanceProvider>
    </I18nProvider>
  );
}

interface StartedTerminal {
  lifecycle: { onmessage?: (value: unknown) => void };
  resolveStart: (sessionId: string) => void;
}

async function startTerminal(terminalId: string, onHide?: () => void): Promise<StartedTerminal> {
  render(<Harness terminalId={terminalId} {...(onHide ? { onHide } : {})} />);
  await waitFor(() =>
    expect(mocks.invoke).toHaveBeenCalledWith(
      'terminal_start',
      expect.objectContaining({ terminalId }),
    ),
  );
  const lifecycle = mocks.channels.at(-1);
  const resolveStart = mocks.startResolvers.get(terminalId);
  if (!lifecycle || !resolveStart) throw new Error('Terminal start was not prepared');
  act(() => lifecycle.onmessage?.({ event: 'started' }));
  return { lifecycle, resolveStart };
}

async function expectCloseAfterStart(terminalId: string, start: StartedTerminal): Promise<void> {
  await Promise.resolve();
  expect(mocks.invoke).not.toHaveBeenCalledWith('terminal_close', expect.anything());

  act(() => start.resolveStart(`${terminalId}-session`));
  await waitFor(() =>
    expect(mocks.invoke).toHaveBeenCalledWith('terminal_close', {
      repoId: 'repo',
      terminalId,
      sessionId: `${terminalId}-session`,
    }),
  );
}

function end(start: StartedTerminal): void {
  act(() => start.lifecycle.onmessage?.({ event: 'exited' }));
}

afterEach(() => {
  cleanup();
  mocks.channels.length = 0;
  mocks.dropListeners.length = 0;
  mocks.inputHandlers.length = 0;
  mocks.keyEventHandlers.length = 0;
  mocks.onTerminalConstruct = undefined;
  mocks.onWebglImport = undefined;
  mocks.onWebglLoad = undefined;
  mocks.webglContextLossHandlers.length = 0;
  mocks.webglImportPromise = undefined;
  mocks.webglLoadError = undefined;
  mocks.webglAddons.length = 0;
  mocks.invoke.mockReset();
  mocks.isTauri.mockReset();
  mocks.fitDimensions = { cols: 80, rows: 24 };
  mocks.fitAddons.length = 0;
  mocks.autoRender = true;
  mocks.renderHandlers.length = 0;
  mocks.startResolvers.clear();
  mocks.titleHandlers.length = 0;
  mocks.terminals.length = 0;
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('TerminalPanel', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        disconnect = vi.fn<() => void>();
        observe = vi.fn<(element: Element) => void>();
      },
    );
  });

  it('loads WebGL for a replacement host while the old host import is pending', async () => {
    const terminalId = `replacement-webgl-${crypto.randomUUID()}`;
    const replacement = document.createElement('div');
    const get = Reflect.get(Map.prototype, 'get') as (
      this: Map<unknown, unknown>,
      key: unknown,
    ) => unknown;
    let hostReplaced = false;
    let resolveWebglImport: (() => void) | undefined;
    mocks.webglImportPromise = new Promise((resolve) => {
      resolveWebglImport = resolve;
    });
    mocks.onWebglImport = () => {
      hostReplaced = true;
    };
    mocks.isTauri.mockReturnValue(true);
    mocks.invoke.mockResolvedValue(`${terminalId}-session`);
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      queueMicrotask(() => callback(0));
      return 1;
    });
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    vi.spyOn(Map.prototype, 'get').mockImplementation(function (this: Map<unknown, unknown>, key) {
      const value = get.call(this, key);
      return hostReplaced && key === terminalId && value instanceof HTMLDivElement
        ? replacement
        : value;
    });

    const { rerender } = render(<Harness terminalId={terminalId} />);
    await waitFor(() => expect(hostReplaced).toBe(true));
    rerender(<Harness terminalId={terminalId} fontSize={110} />);
    await waitFor(() => expect(replacement).toHaveAttribute('data-terminal-renderer', 'loading'));
    act(() => resolveWebglImport?.());

    await waitFor(() => expect(mocks.terminals[0]?.loadAddon).toHaveBeenCalledTimes(3));
    expect(replacement).toHaveAttribute('data-terminal-renderer', 'webgl');
    const lifecycle = mocks.channels.at(-1);
    if (!lifecycle) throw new Error('Terminal lifecycle was not prepared.');
    act(() => lifecycle.onmessage?.({ event: 'exited' }));
  });

  it('keeps VRT terminals on the DOM renderer without importing WebGL', async () => {
    const terminalId = `vrt-dom-${crypto.randomUUID()}`;
    const onWebglImport = vi.fn<() => void>();
    mocks.onWebglImport = onWebglImport;
    mocks.isTauri.mockReturnValue(true);
    mocks.invoke.mockResolvedValue(`${terminalId}-session`);
    vi.stubEnv('VITE_VISUAL_REGRESSION', 'true');
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      queueMicrotask(() => callback(0));
      return 1;
    });
    vi.stubGlobal('cancelAnimationFrame', () => undefined);

    render(<Harness terminalId={terminalId} />);
    const host = document.querySelector<HTMLDivElement>('.terminal-host');
    if (!host) throw new Error('The terminal host was not rendered.');
    await waitFor(() => expect(host).toHaveAttribute('data-terminal-renderer', 'dom'));
    expect(onWebglImport).not.toHaveBeenCalled();
    expect(mocks.terminals[0]?.loadAddon).toHaveBeenCalledTimes(2);
    const lifecycle = mocks.channels.at(-1);
    if (!lifecycle) throw new Error('Terminal lifecycle was not prepared.');
    act(() => lifecycle.onmessage?.({ event: 'exited' }));
  });

  it('falls back to the DOM renderer when WebGL loading fails or loses its context', async () => {
    const terminalId = `renderer-fallback-${crypto.randomUUID()}`;
    mocks.isTauri.mockReturnValue(true);
    mocks.webglLoadError = new Error('WebGL is unavailable');
    mocks.invoke.mockResolvedValue(`${terminalId}-session`);
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      queueMicrotask(() => callback(0));
      return 1;
    });
    vi.stubGlobal('cancelAnimationFrame', () => undefined);

    const { rerender } = render(<Harness terminalId={terminalId} />);
    const host = document.querySelector<HTMLDivElement>('.terminal-host');
    if (!host) throw new Error('The terminal host was not rendered.');
    await waitFor(() => expect(host).toHaveAttribute('data-terminal-renderer', 'dom'));

    mocks.webglLoadError = undefined;
    rerender(<Harness terminalId={terminalId} fontSize={110} />);
    await waitFor(() => expect(host).toHaveAttribute('data-terminal-renderer', 'webgl'));
    act(() => mocks.webglContextLossHandlers.at(-1)?.());
    await waitFor(() => expect(host).toHaveAttribute('data-terminal-renderer', 'dom'));
    const lifecycle = mocks.channels.at(-1);
    if (!lifecycle) throw new Error('Terminal lifecycle was not prepared.');
    act(() => lifecycle.onmessage?.({ event: 'exited' }));
  });

  it('starts after first render and stable fitting', async () => {
    const terminalId = `first-render-${crypto.randomUUID()}`;
    const frames: FrameRequestCallback[] = [];
    mocks.isTauri.mockReturnValue(true);
    mocks.autoRender = false;
    mocks.fitDimensions = { cols: 101, rows: 31 };
    mocks.invoke.mockResolvedValue(`${terminalId}-session`);
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });
    vi.stubGlobal('cancelAnimationFrame', () => undefined);

    render(<Harness terminalId={terminalId} />);

    await waitFor(() => expect(mocks.terminals[0]?.onRender).toHaveBeenCalledOnce());
    expect(mocks.terminals[0]?.refresh).toHaveBeenCalledWith(0, 23);
    expect(mocks.invoke).not.toHaveBeenCalledWith('terminal_start', expect.anything());

    act(() => mocks.renderHandlers[0]?.({ start: 0, end: 23 }));
    await waitFor(() => expect(frames).toHaveLength(1));
    expect(mocks.invoke).not.toHaveBeenCalledWith('terminal_start', expect.anything());

    act(() => frames.shift()?.(0));
    await waitFor(() => expect(frames).toHaveLength(1));
    act(() => frames.shift()?.(0));
    await waitFor(() => expect(frames).toHaveLength(1));
    act(() => frames.shift()?.(0));
    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith(
        'terminal_start',
        expect.objectContaining({ columns: 101, rows: 31, terminalId }),
      ),
    );
    const lifecycle = mocks.channels.at(-1);
    if (!lifecycle) throw new Error('Terminal lifecycle was not prepared');
    act(() => lifecycle.onmessage?.({ event: 'exited' }));
  });

  it('does not attach an async terminal to a host replaced while it initializes', async () => {
    const terminalId = `replaced-host-${crypto.randomUUID()}`;
    const replacement = document.createElement('div');
    const get = Reflect.get(Map.prototype, 'get') as (
      this: Map<unknown, unknown>,
      key: unknown,
    ) => unknown;
    let hostReplaced = false;
    mocks.isTauri.mockReturnValue(true);
    mocks.invoke.mockResolvedValue(`${terminalId}-session`);
    mocks.onTerminalConstruct = () => {
      hostReplaced = true;
    };
    vi.spyOn(Map.prototype, 'get').mockImplementation(function (this: Map<unknown, unknown>, key) {
      const value = get.call(this, key);
      return hostReplaced && key === terminalId && value instanceof HTMLDivElement
        ? replacement
        : value;
    });

    render(<Harness terminalId={terminalId} />);
    const host = document.querySelector<HTMLDivElement>('.terminal-host');
    if (!host) throw new Error('The initial terminal host was not rendered.');

    await waitFor(() => expect(mocks.terminals).toHaveLength(1));
    expect(mocks.terminals[0]?.element?.parentElement).not.toBe(host);
  });

  it('refits the current terminal after WebGL loading updates its cell dimensions', async () => {
    const terminalId = `webgl-refit-${crypto.randomUUID()}`;
    const frames: FrameRequestCallback[] = [];
    mocks.isTauri.mockReturnValue(true);
    mocks.fitDimensions = { cols: 94, rows: 13 };
    mocks.invoke.mockImplementation((command) =>
      Promise.resolve(command === 'terminal_start' ? `${terminalId}-session` : undefined),
    );
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });
    vi.stubGlobal('cancelAnimationFrame', () => undefined);

    render(<Harness terminalId={terminalId} />);

    await waitFor(() => expect(mocks.terminals[0]?.onRender).toHaveBeenCalledOnce());
    await waitFor(() => expect(frames).toHaveLength(1));
    act(() => frames.shift()?.(0));
    await waitFor(() => expect(frames).toHaveLength(1));
    act(() => frames.shift()?.(0));
    await waitFor(() => expect(frames).toHaveLength(1));
    act(() => frames.shift()?.(0));
    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith(
        'terminal_start',
        expect.objectContaining({ terminalId }),
      ),
    );
    await waitFor(() => expect(frames.length).toBeGreaterThan(0));
    act(() => frames.shift()?.(0));
    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith('terminal_resize', {
        repoId: 'repo',
        terminalId,
        sessionId: `${terminalId}-session`,
        rows: 13,
        columns: 94,
      }),
    );
    await waitFor(() => expect(mocks.terminals[0]?.loadAddon).toHaveBeenCalledTimes(3));
    mocks.fitDimensions = { cols: 98, rows: 13 };
    await waitFor(() => expect(frames.length).toBeGreaterThan(0));
    act(() => frames.shift()?.(0));
    await waitFor(() => expect(frames.length).toBeGreaterThan(0));
    act(() => frames.shift()?.(0));
    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith('terminal_resize', {
        repoId: 'repo',
        terminalId,
        sessionId: `${terminalId}-session`,
        rows: 13,
        columns: 98,
      }),
    );
    const lifecycle = mocks.channels.at(-1);
    if (!lifecycle) throw new Error('Terminal lifecycle was not prepared');
    act(() => lifecycle.onmessage?.({ event: 'exited' }));
  });

  it('retains the WebGL addon and terminal DOM across a temporary remount', async () => {
    const terminalId = `retain-webgl-${crypto.randomUUID()}`;
    const frames: FrameRequestCallback[] = [];
    let resolveResize: (() => void) | undefined;
    mocks.isTauri.mockReturnValue(true);
    mocks.invoke.mockImplementation((command) =>
      Promise.resolve(command === 'terminal_start' ? `${terminalId}-session` : undefined),
    );
    const first = render(<Harness terminalId={terminalId} position="right" />);
    await waitFor(() => expect(mocks.terminals[0]?.loadAddon).toHaveBeenCalledTimes(3));
    const terminal = mocks.terminals[0];
    const lifecycle = mocks.channels.at(-1);
    const webgl = mocks.webglAddons[0];
    const output = mocks.channels.at(-2);
    const element = terminal?.element;
    if (!terminal || !lifecycle || !output || !webgl || !element)
      throw new Error('Terminal startup was incomplete.');
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

    first.unmount();
    mocks.invoke.mockClear();
    mocks.invoke.mockImplementation((command) => {
      if (command !== 'terminal_resize') return Promise.resolve(undefined);
      return new Promise((resolve) => {
        resolveResize = () => resolve(undefined);
      });
    });
    terminal.refresh.mockClear();
    terminal.write.mockClear();
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    const second = render(<Harness terminalId={terminalId} position="bottom" />);
    await waitFor(() => expect(element.parentElement).not.toBeNull());
    await waitFor(() => expect(frames).toHaveLength(1));
    act(() => frames.shift()?.(0));
    await waitFor(() => expect(resolveResize).toBeTypeOf('function'));
    act(() => output.onmessage?.([65]));
    expect(terminal.refresh).not.toHaveBeenCalled();
    expect(terminal.write).not.toHaveBeenCalled();

    act(() => resolveResize?.());
    await waitFor(() => expect(terminal.refresh).toHaveBeenCalledWith(0, terminal.rows - 1));
    await waitFor(() => expect(terminal.write).toHaveBeenCalledWith('A', expect.any(Function)));

    expect(mocks.terminals).toHaveLength(1);
    expect(terminal.element).toBe(element);
    expect(terminal.loadAddon).toHaveBeenCalledTimes(3);
    expect(mocks.webglAddons).toHaveLength(1);
    expect(webgl.dispose).not.toHaveBeenCalled();
    expect(terminal.refresh).toHaveBeenCalledOnce();
    expect(terminal.refresh.mock.invocationCallOrder[0]).toBeLessThan(
      terminal.write.mock.invocationCallOrder[0]!,
    );
    second.unmount();

    terminal.refresh.mockClear();
    mocks.invoke.mockClear();
    mocks.invoke.mockImplementation((command) =>
      command === 'terminal_resize'
        ? Promise.reject(new Error('resize failed'))
        : Promise.resolve(undefined),
    );
    const failed = render(<Harness terminalId={terminalId} position="right" />);
    await waitFor(() => expect(frames).toHaveLength(1));
    act(() => frames.shift()?.(0));
    await waitFor(() =>
      expect(
        mocks.invoke.mock.calls.filter(([command]) => command === 'terminal_resize'),
      ).toHaveLength(1),
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(terminal.refresh).not.toHaveBeenCalled();
    failed.unmount();

    mocks.invoke.mockClear();
    mocks.invoke.mockImplementation((command) => {
      if (command !== 'terminal_resize') return Promise.resolve(undefined);
      return new Promise((resolve) => {
        resolveResize = () => resolve(undefined);
      });
    });
    resolveResize = undefined;
    const third = render(<Harness terminalId={terminalId} position="right" />);
    await waitFor(() => expect(frames).toHaveLength(1));
    act(() => frames.shift()?.(0));
    await waitFor(() => expect(resolveResize).toBeTypeOf('function'));
    discardTerminalRuntimes([terminalId]);
    act(() => resolveResize?.());
    await act(async () => {
      await Promise.resolve();
    });
    expect(terminal.refresh).not.toHaveBeenCalled();
    expect(terminal.dispose).toHaveBeenCalledOnce();
    third.unmount();
    act(() => lifecycle.onmessage?.({ event: 'exited' }));
  });

  it('does not refit after the terminal is disposed while WebGL loading completes', async () => {
    const terminalId = `disposed-webgl-${crypto.randomUUID()}`;
    const frames: FrameRequestCallback[] = [];
    mocks.isTauri.mockReturnValue(true);
    mocks.fitDimensions = { cols: 94, rows: 13 };
    mocks.invoke.mockImplementation((command) =>
      Promise.resolve(command === 'terminal_start' ? `${terminalId}-session` : undefined),
    );
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });
    vi.stubGlobal('cancelAnimationFrame', () => undefined);

    const view = render(<Harness terminalId={terminalId} />);
    await waitFor(() => expect(mocks.terminals[0]?.onRender).toHaveBeenCalledOnce());
    for (let index = 0; index < 3; index += 1) {
      // oxlint-disable-next-line no-await-in-loop -- 次の初期化フレームは前の処理完了後に実行する。
      await waitFor(() => expect(frames).toHaveLength(1));
      act(() => frames.shift()?.(0));
    }
    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith(
        'terminal_start',
        expect.objectContaining({ terminalId }),
      ),
    );
    await waitFor(() => expect(frames.length).toBeGreaterThan(0));
    act(() => frames.shift()?.(0));
    await waitFor(() =>
      expect(
        mocks.invoke.mock.calls.filter(([command]) => command === 'terminal_resize'),
      ).toHaveLength(1),
    );
    await waitFor(() => expect(mocks.terminals[0]?.loadAddon).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(frames.length).toBeGreaterThan(0));

    view.unmount();
    discardTerminalRuntimes([terminalId]);
    act(() => frames.shift()?.(0));
    await act(async () => {
      await Promise.resolve();
    });
    expect(
      mocks.invoke.mock.calls.filter(([command]) => command === 'terminal_resize'),
    ).toHaveLength(1);
    expect(mocks.terminals[0]?.dispose).toHaveBeenCalledOnce();
  });

  it('acknowledges output processed before terminal_start resolves', async () => {
    const terminalId = `early-output-${crypto.randomUUID()}`;
    mocks.isTauri.mockReturnValue(true);
    mocks.invoke.mockImplementation((command, arguments_) => {
      if (command !== 'terminal_start') return Promise.resolve(undefined);
      return new Promise((resolve) =>
        mocks.startResolvers.set(String(arguments_.terminalId), resolve),
      );
    });
    render(<Harness terminalId={terminalId} />);

    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith(
        'terminal_start',
        expect.objectContaining({ terminalId }),
      ),
    );
    const output = mocks.channels.at(-2);
    const lifecycle = mocks.channels.at(-1);
    const resolveStart = mocks.startResolvers.get(terminalId);
    if (!output || !lifecycle || !resolveStart) throw new Error('Terminal start was not prepared');

    act(() => output.onmessage?.([65, 66]));
    await waitFor(() => expect(mocks.terminals[0]?.write).toHaveBeenCalled());
    expect(mocks.invoke).not.toHaveBeenCalledWith('terminal_ack', expect.anything());

    act(() => {
      lifecycle.onmessage?.({ event: 'started' });
      resolveStart(`${terminalId}-session`);
    });
    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith('terminal_ack', {
        repoId: 'repo',
        terminalId,
        sessionId: `${terminalId}-session`,
        processedBytes: 2,
      }),
    );
    act(() => lifecycle.onmessage?.({ event: 'exited' }));
  });

  it('fits xterm before the PTY resize and flushes output after it completes', async () => {
    const terminalId = `resize-output-${crypto.randomUUID()}`;
    mocks.isTauri.mockReturnValue(true);
    mocks.invoke.mockImplementation((command) =>
      Promise.resolve(command === 'terminal_start' ? `${terminalId}-session` : undefined),
    );
    const { rerender } = render(<Harness terminalId={terminalId} position="right" />);
    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith(
        'terminal_start',
        expect.objectContaining({ terminalId }),
      ),
    );
    const output = mocks.channels.at(-2);
    const lifecycle = mocks.channels.at(-1);
    const terminal = mocks.terminals[0];
    const fit = mocks.fitAddons[0]?.fit;
    if (!output || !lifecycle || !terminal || !fit)
      throw new Error('Terminal startup was incomplete.');
    act(() => lifecycle.onmessage?.({ event: 'started' }));
    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith(
        'terminal_resize',
        expect.objectContaining({ sessionId: `${terminalId}-session` }),
      ),
    );

    let resolveResize: (() => void) | undefined;
    const frames: FrameRequestCallback[] = [];
    mocks.invoke.mockClear();
    mocks.invoke.mockImplementation((command) => {
      if (command !== 'terminal_resize') return Promise.resolve(undefined);
      return new Promise((resolve) => {
        resolveResize = () => resolve(undefined);
      });
    });
    mocks.fitDimensions = { cols: 119, rows: 13 };
    terminal.write.mockClear();
    fit.mockClear();
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });
    vi.stubGlobal('cancelAnimationFrame', () => undefined);

    rerender(<Harness terminalId={terminalId} position="bottom" />);
    await waitFor(() => expect(frames).toHaveLength(1));
    act(() => frames.shift()?.(0));
    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith('terminal_resize', {
        repoId: 'repo',
        terminalId,
        sessionId: `${terminalId}-session`,
        rows: 13,
        columns: 119,
      }),
    );
    expect(fit).toHaveBeenCalledOnce();

    act(() => {
      output.onmessage?.([0xe3]);
      output.onmessage?.([0x81, 0x82]);
    });
    expect(terminal.write).not.toHaveBeenCalled();

    act(() => resolveResize?.());
    await waitFor(() => expect(fit).toHaveBeenCalledOnce());
    await waitFor(() =>
      expect(terminal.write.mock.calls).toEqual([
        ['', expect.any(Function)],
        ['あ', expect.any(Function)],
      ]),
    );
    expect(fit.mock.invocationCallOrder[0]).toBeLessThan(mocks.invoke.mock.invocationCallOrder[0]!);
    expect(mocks.invoke.mock.invocationCallOrder[0]).toBeLessThan(
      terminal.write.mock.invocationCallOrder[0]!,
    );
    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenLastCalledWith('terminal_ack', {
        repoId: 'repo',
        terminalId,
        sessionId: `${terminalId}-session`,
        processedBytes: 3,
      }),
    );
    act(() => lifecycle.onmessage?.({ event: 'exited' }));
  });

  it('holds output until the final consecutive PTY resize completes', async () => {
    const terminalId = `consecutive-resize-${crypto.randomUUID()}`;
    mocks.isTauri.mockReturnValue(true);
    mocks.invoke.mockImplementation((command) =>
      Promise.resolve(command === 'terminal_start' ? `${terminalId}-session` : undefined),
    );
    const { rerender } = render(<Harness terminalId={terminalId} />);
    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith(
        'terminal_start',
        expect.objectContaining({ terminalId }),
      ),
    );
    const output = mocks.channels.at(-2);
    const lifecycle = mocks.channels.at(-1);
    const terminal = mocks.terminals[0];
    if (!output || !lifecycle || !terminal) throw new Error('Terminal startup was incomplete.');
    act(() => lifecycle.onmessage?.({ event: 'started' }));
    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith(
        'terminal_resize',
        expect.objectContaining({ sessionId: `${terminalId}-session` }),
      ),
    );
    await waitFor(() => expect(terminal.loadAddon).toHaveBeenCalledTimes(3));
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

    const resizeResolvers: Array<() => void> = [];
    const frames: FrameRequestCallback[] = [];
    mocks.invoke.mockClear();
    mocks.invoke.mockImplementation((command) => {
      if (command !== 'terminal_resize') return Promise.resolve(undefined);
      return new Promise((resolve) => {
        resizeResolvers.push(() => resolve(undefined));
      });
    });
    terminal.write.mockClear();
    mocks.fitDimensions = { cols: 119, rows: 13 };
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });
    vi.stubGlobal('cancelAnimationFrame', () => undefined);

    rerender(<Harness terminalId={terminalId} fontSize={110} />);
    await waitFor(() => expect(frames).toHaveLength(1));
    act(() => frames.shift()?.(0));
    await waitFor(() => expect(resizeResolvers).toHaveLength(1));
    act(() => {
      output.onmessage?.([0xe3]);
      output.onmessage?.([0x81, 0x82]);
      mocks.fitDimensions = { cols: 120, rows: 12 };
    });
    rerender(<Harness terminalId={terminalId} fontSize={120} />);
    expect(terminal.write).not.toHaveBeenCalled();

    act(() => resizeResolvers.shift()?.());
    await waitFor(() => expect(frames).toHaveLength(1));
    expect(terminal.write).not.toHaveBeenCalled();
    act(() => frames.shift()?.(0));
    await waitFor(() => expect(resizeResolvers).toHaveLength(1));
    expect(mocks.invoke).toHaveBeenCalledWith('terminal_resize', {
      repoId: 'repo',
      terminalId,
      sessionId: `${terminalId}-session`,
      rows: 12,
      columns: 120,
    });
    expect(terminal.write).not.toHaveBeenCalled();

    act(() => resizeResolvers.shift()?.());
    await waitFor(() =>
      expect(terminal.write.mock.calls).toEqual([
        ['', expect.any(Function)],
        ['あ', expect.any(Function)],
      ]),
    );
    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenLastCalledWith('terminal_ack', {
        repoId: 'repo',
        terminalId,
        sessionId: `${terminalId}-session`,
        processedBytes: 3,
      }),
    );
    act(() => lifecycle.onmessage?.({ event: 'exited' }));
  });

  it('retries the same PTY size after a resize failure', async () => {
    const terminalId = `retry-resize-${crypto.randomUUID()}`;
    mocks.isTauri.mockReturnValue(true);
    mocks.invoke.mockImplementation((command) =>
      Promise.resolve(command === 'terminal_start' ? `${terminalId}-session` : undefined),
    );
    const { rerender } = render(<Harness terminalId={terminalId} />);
    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith(
        'terminal_start',
        expect.objectContaining({ terminalId }),
      ),
    );
    const lifecycle = mocks.channels.at(-1);
    const fit = mocks.fitAddons[0]?.fit;
    if (!lifecycle || !fit) throw new Error('Terminal startup was incomplete.');
    act(() => lifecycle.onmessage?.({ event: 'started' }));
    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith(
        'terminal_resize',
        expect.objectContaining({ sessionId: `${terminalId}-session` }),
      ),
    );

    let attempts = 0;
    const frames: FrameRequestCallback[] = [];
    mocks.invoke.mockClear();
    mocks.invoke.mockImplementation((command) => {
      if (command !== 'terminal_resize') return Promise.resolve(undefined);
      attempts += 1;
      return attempts === 1
        ? Promise.reject(new Error('resize failed'))
        : Promise.resolve(undefined);
    });
    mocks.fitDimensions = { cols: 119, rows: 13 };
    fit.mockClear();
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });
    vi.stubGlobal('cancelAnimationFrame', () => undefined);

    rerender(<Harness terminalId={terminalId} fontSize={110} />);
    await waitFor(() => expect(frames).toHaveLength(1));
    act(() => frames.shift()?.(0));
    await waitFor(() => expect(fit).toHaveBeenCalledOnce());

    rerender(<Harness terminalId={terminalId} fontSize={120} />);
    await waitFor(() => expect(frames).toHaveLength(1));
    act(() => frames.shift()?.(0));
    await waitFor(() =>
      expect(
        mocks.invoke.mock.calls.filter(([command]) => command === 'terminal_resize'),
      ).toHaveLength(2),
    );
    act(() => lifecycle.onmessage?.({ event: 'exited' }));
  });

  it.each(['exited', 'error'] as const)(
    'discards pending resize work on %s lifecycle events',
    async (event) => {
      const terminalId = `discard-resize-${event}-${crypto.randomUUID()}`;
      mocks.isTauri.mockReturnValue(true);
      mocks.invoke.mockImplementation((command) =>
        Promise.resolve(command === 'terminal_start' ? `${terminalId}-session` : undefined),
      );
      const { rerender } = render(<Harness terminalId={terminalId} />);
      await waitFor(() =>
        expect(mocks.invoke).toHaveBeenCalledWith(
          'terminal_start',
          expect.objectContaining({ terminalId }),
        ),
      );
      const output = mocks.channels.at(-2);
      const lifecycle = mocks.channels.at(-1);
      const terminal = mocks.terminals[0];
      const fit = mocks.fitAddons[0]?.fit;
      if (!output || !lifecycle || !terminal || !fit)
        throw new Error('Terminal startup was incomplete.');
      act(() => lifecycle.onmessage?.({ event: 'started' }));
      await waitFor(() =>
        expect(mocks.invoke).toHaveBeenCalledWith(
          'terminal_resize',
          expect.objectContaining({ sessionId: `${terminalId}-session` }),
        ),
      );

      let resolveResize: (() => void) | undefined;
      const frames: FrameRequestCallback[] = [];
      mocks.invoke.mockClear();
      mocks.invoke.mockImplementation((command) => {
        if (command !== 'terminal_resize') return Promise.resolve(undefined);
        return new Promise((resolve) => {
          resolveResize = () => resolve(undefined);
        });
      });
      mocks.fitDimensions = { cols: 119, rows: 13 };
      terminal.write.mockClear();
      fit.mockClear();
      vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
        frames.push(callback);
        return frames.length;
      });
      vi.stubGlobal('cancelAnimationFrame', () => undefined);

      rerender(<Harness terminalId={terminalId} fontSize={110} />);
      await waitFor(() => expect(frames).toHaveLength(1));
      act(() => frames.shift()?.(0));
      await waitFor(() =>
        expect(mocks.invoke).toHaveBeenCalledWith('terminal_resize', {
          repoId: 'repo',
          terminalId,
          sessionId: `${terminalId}-session`,
          rows: 13,
          columns: 119,
        }),
      );
      act(() => output.onmessage?.([65]));
      rerender(<Harness terminalId={terminalId} fontSize={120} />);
      act(() =>
        lifecycle.onmessage?.(
          event === 'error' ? { event, message: 'terminal failed' } : { event },
        ),
      );
      act(() => resolveResize?.());
      await act(async () => {
        await Promise.resolve();
      });

      expect(fit).toHaveBeenCalledOnce();
      expect(terminal.write).not.toHaveBeenCalled();
      expect(
        mocks.invoke.mock.calls.filter(([command]) => command === 'terminal_resize'),
      ).toHaveLength(1);
    },
  );

  it('prioritizes OSC titles over process titles and returns to the shell name when unavailable', async () => {
    const terminalId = `title-${crypto.randomUUID()}`;
    mocks.isTauri.mockReturnValue(true);
    mocks.invoke.mockImplementation((command) =>
      Promise.resolve(command === 'terminal_start' ? `${terminalId}-session` : undefined),
    );
    render(<Harness terminalId={terminalId} />);

    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith(
        'terminal_start',
        expect.objectContaining({ terminalId }),
      ),
    );
    const lifecycle = mocks.channels.at(-1);
    if (!lifecycle) throw new Error('Terminal lifecycle was not prepared');
    const terminal = mocks.terminals[0];
    if (!terminal) throw new Error('Terminal was not created');
    act(() => {
      lifecycle.onmessage?.({ event: 'started' });
      lifecycle.onmessage?.({ event: 'title', title: 'codex' });
    });

    expect(await screen.findByRole('tab', { name: 'codex, 1 of 1' })).toHaveTextContent('codex');
    act(() => mocks.titleHandlers[0]?.('Claude Code'));
    expect(await screen.findByRole('tab', { name: 'Claude Code, 1 of 1' })).toHaveTextContent(
      'Claude Code',
    );

    act(() => lifecycle.onmessage?.({ event: 'title', title: 'node' }));
    expect(await screen.findByRole('tab', { name: 'Claude Code, 1 of 1' })).toHaveTextContent(
      'Claude Code',
    );
    act(() => mocks.titleHandlers[0]?.(''));
    expect(await screen.findByRole('tab', { name: 'node, 1 of 1' })).toHaveTextContent('node');
    act(() => mocks.titleHandlers[0]?.('claude\n'));
    expect(await screen.findByRole('tab', { name: 'node, 1 of 1' })).toHaveTextContent('node');
    act(() => mocks.titleHandlers[0]?.(`claude${'x'.repeat(1024)}`));
    expect(await screen.findByRole('tab', { name: 'node, 1 of 1' })).toHaveTextContent('node');
    act(() => lifecycle.onmessage?.({ event: 'title', title: null }));
    expect(await screen.findByRole('tab', { name: 'zsh, 1 of 1' })).toHaveTextContent('zsh');
    expect(mocks.terminals[0]).toBe(terminal);
    expect(screen.queryByRole('button', { name: 'Rename terminal' })).not.toBeInTheDocument();

    act(() => lifecycle.onmessage?.({ event: 'error', message: 'failed' }));
    expect(await screen.findByRole('tab', { name: 'zsh, 1 of 1' })).toHaveTextContent('zsh');
  });

  it('reuses the existing xterm when the system appearance changes', async () => {
    const terminalId = `system-appearance-${crypto.randomUUID()}`;
    const listeners = new Set<() => void>();
    let dark = false;
    vi.stubGlobal('matchMedia', () => ({
      get matches() {
        return dark;
      },
      addEventListener: (_event: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_event: string, listener: () => void) => listeners.delete(listener),
    }));
    mocks.isTauri.mockReturnValue(true);
    mocks.invoke.mockResolvedValue(`${terminalId}-session`);
    render(<Harness terminalId={terminalId} appearance="system" />);

    await waitFor(() => expect(mocks.terminals).toHaveLength(1));
    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith(
        'terminal_start',
        expect.objectContaining({ terminalId }),
      ),
    );
    const terminal = mocks.terminals[0];
    if (!terminal) throw new Error('Terminal was not created');
    const optionsBefore = terminal.options;
    dark = true;
    act(() => listeners.forEach((listener) => listener()));

    await waitFor(() => expect(terminal.options).not.toBe(optionsBefore));
    expect(mocks.terminals).toEqual([terminal]);
    expect(
      mocks.invoke.mock.calls.filter(([command]) => command === 'terminal_start'),
    ).toHaveLength(1);
    const lifecycle = mocks.channels.at(-1);
    if (!lifecycle) throw new Error('Terminal lifecycle was not prepared');
    act(() => lifecycle.onmessage?.({ event: 'exited' }));
  });

  it('refits the existing terminal after its typography changes', async () => {
    const terminalId = `terminal-typography-${crypto.randomUUID()}`;
    mocks.isTauri.mockReturnValue(true);
    mocks.invoke.mockResolvedValue(`${terminalId}-session`);
    const { rerender } = render(<Harness terminalId={terminalId} />);
    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith(
        'terminal_start',
        expect.objectContaining({ terminalId }),
      ),
    );
    const fit = mocks.fitAddons[0]?.fit;
    if (!fit) throw new Error('FitAddon was not created');
    const fitCalls = fit.mock.calls.length;
    rerender(<Harness terminalId={terminalId} fontSize={110} />);

    await waitFor(() => expect(fit.mock.calls.length).toBeGreaterThan(fitCalls));
    expect(mocks.terminals).toHaveLength(1);
    const lifecycle = mocks.channels.at(-1);
    if (!lifecycle) throw new Error('Terminal lifecycle was not prepared');
    act(() => lifecycle.onmessage?.({ event: 'exited' }));
  });

  it('uses a one-pixel overview ruler without disabling scrollback', async () => {
    const terminalId = `terminal-overview-ruler-${crypto.randomUUID()}`;
    mocks.isTauri.mockReturnValue(true);
    mocks.invoke.mockResolvedValue(`${terminalId}-session`);
    render(<Harness terminalId={terminalId} />);

    await waitFor(() => expect(mocks.terminals).toHaveLength(1));
    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith(
        'terminal_start',
        expect.objectContaining({ terminalId }),
      ),
    );
    expect(mocks.terminals[0]?.options).toMatchObject({
      overviewRuler: { width: 1 },
      scrollback: 10000,
    });
    const lifecycle = mocks.channels.at(-1);
    if (!lifecycle) throw new Error('Terminal lifecycle was not prepared');
    act(() => lifecycle.onmessage?.({ event: 'exited' }));
  });

  it('restarts a saved terminal after a lifecycle error and a settings change', async () => {
    const terminalId = `retry-lifecycle-error-${crypto.randomUUID()}`;
    mocks.isTauri.mockReturnValue(true);
    mocks.invoke.mockImplementation((command, arguments_) =>
      Promise.resolve(
        command === 'terminal_start' ? `${String(arguments_.terminalId)}-session` : undefined,
      ),
    );
    const { rerender } = render(<Harness terminalId={terminalId} />);
    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith(
        'terminal_start',
        expect.objectContaining({ terminalId }),
      ),
    );
    const lifecycle = mocks.channels.at(-1);
    if (!lifecycle) throw new Error('Terminal lifecycle was not prepared');
    act(() => lifecycle.onmessage?.({ event: 'error', message: 'failed' }));
    rerender(<Harness terminalId={terminalId} fontSize={110} />);

    await waitFor(() =>
      expect(
        mocks.invoke.mock.calls.filter(
          ([command, arguments_]) =>
            command === 'terminal_start' && arguments_.terminalId === terminalId,
        ),
      ).toHaveLength(2),
    );
    const retryLifecycle = mocks.channels.at(-1);
    if (!retryLifecycle) throw new Error('Retry lifecycle was not prepared');
    act(() => retryLifecycle.onmessage?.({ event: 'exited' }));
  });

  it('cancels the initial render wait without starting the PTY', async () => {
    const terminalId = `cancel-first-render-${crypto.randomUUID()}`;
    const frames: FrameRequestCallback[] = [];
    mocks.isTauri.mockReturnValue(true);
    mocks.autoRender = false;
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });
    vi.stubGlobal('cancelAnimationFrame', () => undefined);

    const view = render(<Harness terminalId={terminalId} />);
    await waitFor(() => expect(mocks.terminals[0]?.onRender).toHaveBeenCalledOnce());
    view.unmount();
    act(() => frames.shift()?.(0));

    await waitFor(() => expect(mocks.renderHandlers).toHaveLength(0));
    expect(mocks.invoke).not.toHaveBeenCalledWith('terminal_start', expect.anything());
  });

  it.each([
    ['stops every running terminal', () => stopRunningTerminals()],
    ['stops the running terminals for one repository', () => stopTerminalsForRepository('repo')],
  ])('%s after terminal_start returns', async (_name, stop) => {
    const terminalId = `global-${crypto.randomUUID()}`;
    mocks.isTauri.mockReturnValue(true);
    mocks.invoke.mockImplementation((command, arguments_) => {
      if (command !== 'terminal_start') return Promise.resolve(undefined);
      const requestedTerminalId = arguments_.terminalId;
      if (typeof requestedTerminalId !== 'string')
        return Promise.reject(new Error('terminalId is missing'));
      return new Promise((resolve) => mocks.startResolvers.set(requestedTerminalId, resolve));
    });

    const started = await startTerminal(terminalId);
    let completed = false;
    const stopping = stop().then(() => {
      completed = true;
    });
    await expectCloseAfterStart(terminalId, started);
    expect(completed).toBe(false);
    end(started);
    await stopping;
    expect(completed).toBe(true);
  });

  it('keeps focus on the tab selected with arrow keys', async () => {
    mocks.isTauri.mockReturnValue(false);
    render(
      <Harness terminalId="keyboard-first" terminalIds={['keyboard-first', 'keyboard-second']} />,
    );

    const first = screen.getByRole('tab', { name: 'zsh, 1 of 2' });
    const second = screen.getByRole('tab', { name: 'zsh, 2 of 2' });
    first.focus();
    fireEvent.keyDown(first, { key: 'ArrowRight' });

    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

    expect(second).toHaveFocus();
    expect(second).toHaveAttribute('aria-selected', 'true');
  });

  it('does not consume modified arrow shortcuts from a terminal tab', () => {
    mocks.isTauri.mockReturnValue(false);
    render(
      <Harness terminalId="keyboard-first" terminalIds={['keyboard-first', 'keyboard-second']} />,
    );

    const first = screen.getByRole('tab', { name: 'zsh, 1 of 2' });
    const receivedByApp = vi.fn<(event: KeyboardEvent) => void>();
    window.addEventListener('keydown', receivedByApp);
    const event = new KeyboardEvent('keydown', {
      key: 'ArrowRight',
      metaKey: true,
      bubbles: true,
      cancelable: true,
    });
    first.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(false);
    expect(receivedByApp).toHaveBeenCalledOnce();
    expect(first).toHaveAttribute('aria-selected', 'true');
    window.removeEventListener('keydown', receivedByApp);
  });

  it('shows the shell name without a generated terminal number', async () => {
    mocks.isTauri.mockReturnValue(false);
    render(<Harness terminalId="label" />);

    const tab = screen.getByRole('tab', { name: 'zsh, 1 of 1' });
    expect(tab).toHaveTextContent('zsh');
    expect(tab).not.toHaveTextContent('Terminal 1');
    expect(tab).not.toHaveTextContent('Not started');
    tab.focus();
    await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent('zsh'));
  });

  it('links all tabs to their panes in split display', () => {
    mocks.isTauri.mockReturnValue(false);
    render(
      <Harness terminalId="first" terminalIds={['first', 'second', 'third']} display="split" />,
    );

    const first = screen.getByRole('tab', { name: 'zsh, 1 of 3' });
    const second = screen.getByRole('tab', { name: 'zsh, 2 of 3' });
    const third = screen.getByRole('tab', { name: 'zsh, 3 of 3' });
    expect(first).toHaveAttribute('aria-controls', 'terminal-pane-first');
    expect(second).toHaveAttribute('aria-controls', 'terminal-pane-second');
    expect(third).toHaveAttribute('aria-controls', 'terminal-pane-third');
    expect(document.getElementById('terminal-pane-first')).toHaveAttribute(
      'aria-labelledby',
      'terminal-tab-first',
    );
    expect(document.getElementById('terminal-pane-second')).toHaveAttribute(
      'aria-labelledby',
      'terminal-tab-second',
    );
  });

  it('persists an adjacent terminal split resize as session ratios', () => {
    const onMetadataChange = vi.fn<TerminalMetadataChange>();
    mocks.isTauri.mockReturnValue(false);
    render(
      <Harness
        terminalId="first"
        terminalIds={['first', 'second', 'third']}
        display="split"
        onMetadataChange={onMetadataChange}
      />,
    );

    const sessionResizer = screen
      .getAllByRole('separator')
      .find((separator) => separator.getAttribute('aria-orientation') === 'vertical');
    if (!sessionResizer) throw new Error('Terminal session separator was not rendered');
    fireEvent.keyDown(sessionResizer, { key: 'ArrowRight' });

    expect(onMetadataChange).toHaveBeenLastCalledWith(
      expect.objectContaining({
        splitRatios: expect.objectContaining({ first: 1.04, second: 0.96 }),
      }),
    );
  });

  it('offers only the alternative display format from terminal actions and closes only the panel', async () => {
    mocks.isTauri.mockReturnValue(false);
    render(<Harness terminalId="first" terminalIds={['first', 'second']} />);

    expect(screen.queryByRole('button', { name: 'Show all terminals' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Single' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Stop terminal' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Restart terminal' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Split' }));
    await waitFor(() => expect(document.querySelectorAll('.terminal-pane')).toHaveLength(2));
    expect(screen.getByRole('button', { name: 'Single' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Split' })).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Close terminal' }).querySelector('.lucide-x'),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Maximize terminal' }));
    expect(
      screen.getByRole('button', { name: 'Minimize terminal' }).querySelector('.lucide-shrink'),
    ).toBeInTheDocument();
  });

  it('closes the panel without confirming or stopping a running terminal', async () => {
    const terminalId = `panel-close-${crypto.randomUUID()}`;
    const onHide = vi.fn<() => void>();
    mocks.isTauri.mockReturnValue(true);
    mocks.invoke.mockImplementation((command, arguments_) => {
      if (command !== 'terminal_start') return Promise.resolve(undefined);
      const requestedTerminalId = arguments_.terminalId;
      if (typeof requestedTerminalId !== 'string')
        return Promise.reject(new Error('terminalId is missing'));
      return new Promise((resolve) => mocks.startResolvers.set(requestedTerminalId, resolve));
    });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const started = await startTerminal(terminalId, onHide);
    act(() => started.lifecycle.onmessage?.({ event: 'started' }));

    fireEvent.click(screen.getByRole('button', { name: 'Close terminal' }));

    expect(onHide).toHaveBeenCalledOnce();
    expect(confirm).not.toHaveBeenCalled();
    expect(mocks.invoke).not.toHaveBeenCalledWith('terminal_close', expect.anything());
  });

  it('shows split sessions without duplicating their terminal hosts', async () => {
    render(
      <Harness terminalId="first" terminalIds={['first', 'second', 'third']} display="split" />,
    );

    await waitFor(() => expect(document.querySelectorAll('.terminal-pane')).toHaveLength(3));
    expect(document.querySelectorAll('.terminal-host')).toHaveLength(3);
    const first = screen.getByRole('tab', { name: 'zsh, 1 of 3' });
    const second = screen.getByRole('tab', { name: 'zsh, 2 of 3' });
    expect(first.closest('.terminal-tab-group')).toHaveClass('is-visible');
    expect(first.closest('.terminal-tab-group')).toHaveClass('is-selected');
    expect(second).toHaveAccessibleName('zsh, 2 of 3');
    expect(second.closest('.terminal-tab-group')).toHaveClass('is-visible');
    expect(document.querySelector('.terminal-pane-header')).not.toBeInTheDocument();
    expect(document.querySelectorAll('.terminal-panes > .pane-resizer')).toHaveLength(2);
  });

  it('starts a deferred restored terminal after tab selection with stable preferences', async () => {
    const firstId = `restored-first-${crypto.randomUUID()}`;
    const secondId = `restored-second-${crypto.randomUUID()}`;
    mocks.isTauri.mockReturnValue(true);
    mocks.invoke.mockImplementation((command, arguments_) =>
      Promise.resolve(
        command === 'terminal_start' ? `${String(arguments_.terminalId)}-session` : undefined,
      ),
    );

    render(<Harness terminalId={firstId} terminalIds={[firstId, secondId]} display="split" />);

    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith(
        'terminal_start',
        expect.objectContaining({ terminalId: firstId }),
      ),
    );
    expect(mocks.invoke).not.toHaveBeenCalledWith(
      'terminal_start',
      expect.objectContaining({ terminalId: secondId }),
    );
    expect(mocks.terminals).toHaveLength(1);

    fireEvent.click(screen.getByRole('tab', { name: 'zsh, 2 of 2' }));

    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith(
        'terminal_start',
        expect.objectContaining({ terminalId: secondId }),
      ),
    );
    expect(mocks.terminals).toHaveLength(2);
  });

  it('keeps restored terminals deferred when switching from single to split display', async () => {
    const firstId = `restored-single-first-${crypto.randomUUID()}`;
    const secondId = `restored-single-second-${crypto.randomUUID()}`;
    mocks.isTauri.mockReturnValue(true);
    mocks.invoke.mockImplementation((command, arguments_) =>
      Promise.resolve(
        command === 'terminal_start' ? `${String(arguments_.terminalId)}-session` : undefined,
      ),
    );
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      queueMicrotask(() => callback(0));
      return 1;
    });
    vi.stubGlobal('cancelAnimationFrame', () => undefined);

    render(<Harness terminalId={firstId} terminalIds={[firstId, secondId]} />);

    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith(
        'terminal_start',
        expect.objectContaining({ terminalId: firstId }),
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Split' }));

    await waitFor(() => expect(document.querySelectorAll('.terminal-pane')).toHaveLength(2));
    await act(async () => {
      for (let index = 0; index < 8; index += 1) {
        // oxlint-disable-next-line no-await-in-loop -- 描画キューを順にフラッシュする。
        await Promise.resolve();
      }
    });
    expect(mocks.invoke).not.toHaveBeenCalledWith(
      'terminal_start',
      expect.objectContaining({ terminalId: secondId }),
    );

    fireEvent.click(screen.getByRole('tab', { name: 'zsh, 2 of 2' }));

    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith(
        'terminal_start',
        expect.objectContaining({ terminalId: secondId }),
      ),
    );
  });

  it('restarts a stopped saved terminal after selecting it again', async () => {
    const firstId = `restart-first-${crypto.randomUUID()}`;
    const secondId = `restart-second-${crypto.randomUUID()}`;
    const repoId = `restart-${crypto.randomUUID()}`;
    mocks.isTauri.mockReturnValue(true);
    mocks.invoke.mockImplementation((command, arguments_) =>
      Promise.resolve(
        command === 'terminal_start' ? `${String(arguments_.terminalId)}-session` : undefined,
      ),
    );
    render(<Harness terminalId={firstId} terminalIds={[firstId, secondId]} repoId={repoId} />);

    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith(
        'terminal_start',
        expect.objectContaining({ terminalId: firstId }),
      ),
    );
    const lifecycle = mocks.channels.at(-1);
    if (!lifecycle) throw new Error('Terminal lifecycle was not prepared');
    act(() => lifecycle.onmessage?.({ event: 'started' }));

    const stopping = stopTerminalsForRepository(repoId);
    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith('terminal_close', {
        repoId,
        terminalId: firstId,
        sessionId: `${firstId}-session`,
      }),
    );
    act(() => lifecycle.onmessage?.({ event: 'exited' }));
    await stopping;

    fireEvent.click(screen.getByRole('tab', { name: 'zsh, 2 of 2' }));
    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith(
        'terminal_start',
        expect.objectContaining({ terminalId: secondId }),
      ),
    );
    fireEvent.click(screen.getByRole('tab', { name: 'zsh, 1 of 2' }));

    await waitFor(() =>
      expect(
        mocks.invoke.mock.calls.filter(
          ([command, arguments_]) =>
            command === 'terminal_start' && arguments_.terminalId === firstId,
        ),
      ).toHaveLength(2),
    );
  });

  it('restarts a saved terminal stopped after its lifecycle ends during startup', async () => {
    const firstId = `restart-ended-first-${crypto.randomUUID()}`;
    const secondId = `restart-ended-second-${crypto.randomUUID()}`;
    const repoId = `restart-ended-${crypto.randomUUID()}`;
    mocks.isTauri.mockReturnValue(true);
    mocks.invoke.mockImplementation((command, arguments_) => {
      if (command !== 'terminal_start') return Promise.resolve(undefined);
      const requestedTerminalId = arguments_.terminalId;
      if (typeof requestedTerminalId !== 'string')
        return Promise.reject(new Error('terminalId is missing'));
      return new Promise((resolve) => mocks.startResolvers.set(requestedTerminalId, resolve));
    });
    render(<Harness terminalId={firstId} terminalIds={[firstId, secondId]} repoId={repoId} />);

    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith(
        'terminal_start',
        expect.objectContaining({ terminalId: firstId }),
      ),
    );
    const lifecycle = mocks.channels.at(-1);
    const resolveStart = mocks.startResolvers.get(firstId);
    if (!lifecycle || !resolveStart) throw new Error('The first terminal start was not prepared.');

    const stopping = stopTerminalsForRepository(repoId);
    await Promise.resolve();
    act(() => lifecycle.onmessage?.({ event: 'exited' }));
    act(() => resolveStart(`${firstId}-session`));
    await stopping;

    fireEvent.click(screen.getByRole('tab', { name: 'zsh, 2 of 2' }));
    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith(
        'terminal_start',
        expect.objectContaining({ terminalId: secondId }),
      ),
    );
    fireEvent.click(screen.getByRole('tab', { name: 'zsh, 1 of 2' }));

    await waitFor(() =>
      expect(
        mocks.invoke.mock.calls.filter(
          ([command, arguments_]) =>
            command === 'terminal_start' && arguments_.terminalId === firstId,
        ),
      ).toHaveLength(2),
    );
  });

  it('retries a saved terminal after terminal_start fails and terminal settings change', async () => {
    const terminalId = `retry-start-${crypto.randomUUID()}`;
    mocks.isTauri.mockReturnValue(true);
    let attempts = 0;
    mocks.invoke.mockImplementation((command, arguments_) => {
      if (command !== 'terminal_start') return Promise.resolve(undefined);
      attempts += 1;
      return attempts === 1
        ? Promise.reject(new Error('The terminal could not start'))
        : Promise.resolve(`${String(arguments_.terminalId)}-session`);
    });
    const { rerender } = render(<Harness terminalId={terminalId} />);

    await waitFor(() =>
      expect(
        mocks.invoke.mock.calls.filter(
          ([command, arguments_]) =>
            command === 'terminal_start' && arguments_.terminalId === terminalId,
        ),
      ).toHaveLength(1),
    );

    rerender(<Harness terminalId={terminalId} codeFont="menlo" />);

    await waitFor(() =>
      expect(
        mocks.invoke.mock.calls.filter(
          ([command, arguments_]) =>
            command === 'terminal_start' && arguments_.terminalId === terminalId,
        ),
      ).toHaveLength(2),
    );
  });

  it('starts a newly selected session immediately in split display', async () => {
    const firstId = `split-first-${crypto.randomUUID()}`;
    const secondId = `split-second-${crypto.randomUUID()}`;
    mocks.isTauri.mockReturnValue(true);
    mocks.invoke.mockImplementation((command, arguments_) =>
      Promise.resolve(
        command === 'terminal_start' ? `${String(arguments_.terminalId)}-session` : undefined,
      ),
    );

    render(<Harness terminalId={firstId} terminalIds={[firstId, secondId]} display="split" />);
    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith(
        'terminal_start',
        expect.objectContaining({ terminalId: firstId }),
      ),
    );

    fireEvent.click(screen.getByRole('tab', { name: 'zsh, 2 of 2' }));

    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith(
        'terminal_start',
        expect.objectContaining({ terminalId: secondId }),
      ),
    );
  });

  it('reuses PTYs, xterms, and output across display, selection, and reorder changes', async () => {
    const firstId = `reuse-first-${crypto.randomUUID()}`;
    const secondId = `reuse-second-${crypto.randomUUID()}`;
    mocks.isTauri.mockReturnValue(true);
    mocks.invoke.mockImplementation((command, arguments_) =>
      Promise.resolve(
        command === 'terminal_start' ? `${String(arguments_.terminalId)}-session` : undefined,
      ),
    );

    render(<Harness terminalId={firstId} terminalIds={[firstId, secondId]} />);

    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith(
        'terminal_start',
        expect.objectContaining({ terminalId: firstId }),
      ),
    );
    const firstTerminal = mocks.terminals[0];
    const firstOutput = mocks.channels[0];
    if (!firstTerminal || !firstOutput) throw new Error('The first terminal was not prepared.');
    act(() => firstOutput.onmessage?.([65]));
    await waitFor(() =>
      expect(firstTerminal.write).toHaveBeenCalledWith('A', expect.any(Function)),
    );

    fireEvent.click(screen.getByRole('tab', { name: 'zsh, 2 of 2' }));
    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith(
        'terminal_start',
        expect.objectContaining({ terminalId: secondId }),
      ),
    );
    const secondTerminal = mocks.terminals[1];
    if (!secondTerminal) throw new Error('The second terminal was not prepared.');

    expect(document.querySelectorAll('.terminal-host')).toHaveLength(1);
    fireEvent.click(screen.getByRole('tab', { name: 'zsh, 1 of 2' }));
    fireEvent.click(screen.getByRole('button', { name: 'Move next' }));

    await waitFor(() =>
      expect([...document.querySelectorAll('[role="tab"]')].map((tab) => tab.id)).toEqual([
        `terminal-tab-${secondId}`,
        `terminal-tab-${firstId}`,
      ]),
    );
    expect(mocks.terminals).toEqual([firstTerminal, secondTerminal]);
    expect(
      mocks.invoke.mock.calls.filter(([command]) => command === 'terminal_start'),
    ).toHaveLength(2);

    act(() => firstOutput.onmessage?.([66]));
    await waitFor(() =>
      expect(firstTerminal.write).toHaveBeenLastCalledWith('B', expect.any(Function)),
    );
  });

  it('removes a naturally exited terminal from the latest remounted metadata', async () => {
    const firstId = `remount-first-${crypto.randomUUID()}`;
    const secondId = `remount-second-${crypto.randomUUID()}`;
    mocks.isTauri.mockReturnValue(true);
    mocks.invoke.mockImplementation((command, arguments_) =>
      Promise.resolve(
        command === 'terminal_start' ? `${String(arguments_.terminalId)}-session` : undefined,
      ),
    );
    const firstMount = render(
      <Harness terminalId={firstId} terminalIds={[firstId, secondId]} display="split" />,
    );

    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith(
        'terminal_start',
        expect.objectContaining({ terminalId: firstId }),
      ),
    );
    const firstLifecycle = mocks.channels.at(-1);
    if (!firstLifecycle) throw new Error('The first terminal lifecycle was not prepared.');
    act(() => firstLifecycle.onmessage?.({ event: 'started' }));
    fireEvent.click(screen.getByRole('tab', { name: 'zsh, 2 of 2' }));
    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith(
        'terminal_start',
        expect.objectContaining({ terminalId: secondId }),
      ),
    );
    const secondLifecycle = mocks.channels.at(-1);
    if (!secondLifecycle) throw new Error('The second terminal lifecycle was not prepared.');
    act(() => secondLifecycle.onmessage?.({ event: 'started' }));

    firstMount.unmount();
    render(<Harness terminalId={secondId} terminalIds={[firstId, secondId]} display="split" />);
    fireEvent.click(screen.getByRole('button', { name: 'Move previous' }));

    act(() => firstLifecycle.onmessage?.({ event: 'exited' }));

    await waitFor(() =>
      expect(screen.queryByRole('tab', { name: 'zsh, 2 of 2' })).not.toBeInTheDocument(),
    );
    expect(screen.getByRole('tab', { name: 'zsh, 1 of 1' })).toBeInTheDocument();
  });

  it('removes a naturally exited terminal while the panel is hidden', async () => {
    const terminalId = `hidden-exit-${crypto.randomUUID()}`;
    const changes: Array<PersistedRepositoryTerminal | undefined> = [];
    mocks.isTauri.mockReturnValue(true);
    mocks.invoke.mockImplementation((command) =>
      Promise.resolve(command === 'terminal_start' ? `${terminalId}-session` : undefined),
    );
    const mounted = render(
      <Harness
        terminalId={terminalId}
        onMetadataChange={(next) =>
          changes.push(
            typeof next === 'function'
              ? next({
                  sessions: [{ terminalId }],
                  selectedTerminalId: terminalId,
                  bottomHeight: 240,
                  rightWidth: 420,
                  splitRatios: {},
                })
              : next,
          )
        }
      />,
    );

    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith(
        'terminal_start',
        expect.objectContaining({ terminalId }),
      ),
    );
    const lifecycle = mocks.channels.at(-1);
    if (!lifecycle) throw new Error('The terminal lifecycle was not prepared.');
    act(() => lifecycle.onmessage?.({ event: 'started' }));

    mounted.unmount();
    act(() => lifecycle.onmessage?.({ event: 'exited' }));

    await waitFor(() => expect(changes).toEqual([undefined]));
  });

  it('selects the displayed terminal receiving a file drop', async () => {
    const firstId = `drop-first-${crypto.randomUUID()}`;
    const secondId = `drop-second-${crypto.randomUUID()}`;
    mocks.isTauri.mockReturnValue(true);
    vi.spyOn(window, 'devicePixelRatio', 'get').mockReturnValue(2);
    const changes: PersistedRepositoryTerminal[] = [];
    render(
      <Harness
        terminalId={firstId}
        terminalIds={[firstId, secondId]}
        display="split"
        onMetadataChange={(next) => {
          if (next && typeof next !== 'function') changes.push(next);
        }}
      />,
    );

    await waitFor(() => expect(mocks.dropListeners).toHaveLength(1));
    const hosts = [...document.querySelectorAll<HTMLElement>('.terminal-host')];
    const first = hosts[0];
    const target = hosts[1];
    if (!first) throw new Error('The first terminal host was not found.');
    if (!target) throw new Error('The second terminal host was not found.');
    vi.spyOn(first, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 100, 100));
    vi.spyOn(target, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 0, 100, 100));

    act(() =>
      mocks.dropListeners[0]?.({
        payload: { paths: ['/tmp/file with space'], position: { x: 150, y: 50 }, type: 'drop' },
      }),
    );

    await waitFor(() =>
      expect(screen.getByRole('tab', { name: 'zsh, 2 of 2' })).toHaveAttribute(
        'aria-selected',
        'true',
      ),
    );
    expect(changes.at(-1)?.selectedTerminalId).toBe(secondId);

    const changeCount = changes.length;
    act(() =>
      mocks.dropListeners[0]?.({
        payload: { paths: ['relative-path'], position: { x: 150, y: 50 }, type: 'drop' },
      }),
    );
    expect(changes).toHaveLength(changeCount);
  });

  it('delivers a dropped path once after starting a deferred restored pane', async () => {
    const firstId = `drop-started-first-${crypto.randomUUID()}`;
    const secondId = `drop-started-second-${crypto.randomUUID()}`;
    mocks.isTauri.mockReturnValue(true);
    mocks.invoke.mockImplementation((command, arguments_) => {
      if (command !== 'terminal_start') return Promise.resolve(undefined);
      const terminalId = arguments_.terminalId;
      if (typeof terminalId !== 'string') return Promise.reject(new Error('terminalId is missing'));
      return new Promise((resolve) => mocks.startResolvers.set(terminalId, resolve));
    });
    render(<Harness terminalId={firstId} terminalIds={[firstId, secondId]} display="split" />);

    await waitFor(() => expect(mocks.dropListeners).toHaveLength(1));
    const hosts = [...document.querySelectorAll<HTMLElement>('.terminal-host')];
    const target = hosts[1];
    if (!target) throw new Error('The deferred terminal host was not found.');
    vi.spyOn(target, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 0, 100, 100));

    act(() =>
      mocks.dropListeners[0]?.({
        payload: { paths: ['/tmp/file with space'], position: { x: 150, y: 50 }, type: 'drop' },
      }),
    );

    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith(
        'terminal_start',
        expect.objectContaining({ terminalId: secondId }),
      ),
    );
    const lifecycle = mocks.channels.at(-1);
    const resolveStart = mocks.startResolvers.get(secondId);
    if (!lifecycle || !resolveStart)
      throw new Error('The deferred terminal start was not prepared.');
    act(() => lifecycle.onmessage?.({ event: 'started' }));
    act(() => resolveStart(`${secondId}-session`));

    const data = Array.from(new TextEncoder().encode("'/tmp/file with space'"));
    await waitFor(() =>
      expect(mocks.invoke.mock.calls.filter(([command]) => command === 'terminal_write')).toEqual([
        [
          'terminal_write',
          { repoId: 'repo', terminalId: secondId, sessionId: `${secondId}-session`, data },
        ],
      ]),
    );
  });

  it('keeps all terminal renderers attached when the active tab changes', async () => {
    mocks.isTauri.mockReturnValue(false);
    render(
      <Harness
        terminalId="visible-first"
        terminalIds={['visible-first', 'visible-second']}
        display="split"
      />,
    );

    const hosts = [...document.querySelectorAll('.terminal-host')];
    fireEvent.click(screen.getByRole('tab', { name: 'zsh, 2 of 2' }));

    await waitFor(() =>
      expect(screen.getByRole('tab', { name: 'zsh, 2 of 2' })).toHaveAttribute(
        'aria-selected',
        'true',
      ),
    );
    expect([...document.querySelectorAll('.terminal-host')]).toEqual(hosts);
  });

  it('closes an unselected session without changing the selection', () => {
    mocks.isTauri.mockReturnValue(false);
    render(<Harness terminalId="first" terminalIds={['first', 'second']} />);

    fireEvent.click(screen.getByRole('button', { name: 'Close zsh, 2 of 2' }));

    expect(screen.queryByRole('tab', { name: 'zsh, 2 of 2' })).not.toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'zsh, 1 of 1' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  it('focuses the newly selected tab after closing the selected one', async () => {
    mocks.isTauri.mockReturnValue(false);
    render(<Harness terminalId="first" terminalIds={['first', 'second']} />);

    fireEvent.click(screen.getByRole('button', { name: 'Close zsh, 1 of 2' }));
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

    expect(screen.getByRole('tab', { name: 'zsh, 1 of 1' })).toHaveFocus();
  });

  it('updates the existing xterm with the app code font and text scale', async () => {
    const terminalId = `appearance-${crypto.randomUUID()}`;
    mocks.isTauri.mockReturnValue(true);
    mocks.invoke.mockResolvedValue(`${terminalId}-session`);
    const { rerender } = render(<Harness terminalId={terminalId} appearance="light" />);

    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith(
        'terminal_start',
        expect.objectContaining({ terminalId }),
      ),
    );
    const terminal = mocks.terminals[0]!;
    expect(terminal.options).toMatchObject({ fontSize: 13 });

    rerender(
      <Harness terminalId={terminalId} appearance="dark" codeFont="monaco" fontSize={120} />,
    );

    await waitFor(() =>
      expect(terminal.options).toMatchObject({
        fontFamily: 'Monaco, Menlo, monospace',
        fontSize: 15.6,
        theme: {
          background: getComputedStyle(document.querySelector('.terminal-host')!).backgroundColor,
          foreground: getComputedStyle(document.querySelector('.terminal-host')!).color,
        },
      }),
    );
    expect(mocks.terminals).toEqual([terminal]);
  });

  it('waits for stable xterm dimensions before starting the PTY', async () => {
    const terminalId = `initial-fit-${crypto.randomUUID()}`;
    const frames: FrameRequestCallback[] = [];
    mocks.isTauri.mockReturnValue(true);
    mocks.fitDimensions = { cols: 20, rows: 1 };
    mocks.invoke.mockResolvedValue(`${terminalId}-session`);
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });
    vi.stubGlobal('cancelAnimationFrame', () => undefined);

    render(<Harness terminalId={terminalId} />);

    await waitFor(() => expect(mocks.terminals).toHaveLength(1));
    expect(mocks.invoke).not.toHaveBeenCalledWith('terminal_start', expect.anything());
    expect(frames).toHaveLength(1);

    act(() => frames.shift()?.(0));
    await waitFor(() => expect(frames).toHaveLength(1));
    expect(mocks.fitAddons[0]?.proposeDimensions).not.toHaveBeenCalled();
    act(() => frames.shift()?.(0));
    await waitFor(() => expect(mocks.fitAddons[0]?.proposeDimensions).toHaveBeenCalledOnce());
    expect(mocks.invoke).not.toHaveBeenCalledWith('terminal_start', expect.anything());
    await waitFor(() => expect(frames).toHaveLength(1));

    mocks.fitDimensions = { cols: 101, rows: 31 };
    act(() => frames.shift()?.(0));
    await waitFor(() => expect(mocks.fitAddons[0]?.proposeDimensions).toHaveBeenCalledTimes(2));
    expect(mocks.invoke).not.toHaveBeenCalledWith('terminal_start', expect.anything());
    await waitFor(() => expect(frames).toHaveLength(1));

    act(() => frames.shift()?.(0));

    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith('terminal_start', {
        repoId: 'repo',
        terminalId,
        rows: 31,
        columns: 101,
        shellPath: '/bin/zsh',
        onOutput: expect.anything(),
        onLifecycle: expect.anything(),
      }),
    );
    expect(mocks.fitAddons[0]?.proposeDimensions).toHaveBeenCalledTimes(3);
    expect(mocks.fitAddons[0]?.fit).toHaveBeenCalledTimes(3);
  });

  it('starts after available xterm dimensions remain stable for two frames', async () => {
    const terminalId = `initial-dimensions-${crypto.randomUUID()}`;
    const frames: FrameRequestCallback[] = [];
    let resolveStart: ((sessionId: string) => void) | undefined;
    mocks.isTauri.mockReturnValue(true);
    mocks.fitDimensions = { cols: 101, rows: 31 };
    mocks.invoke.mockImplementation((command) => {
      if (command !== 'terminal_start') return Promise.resolve(undefined);
      return new Promise((resolve) => {
        resolveStart = resolve;
      });
    });
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });
    vi.stubGlobal('cancelAnimationFrame', () => undefined);

    render(<Harness terminalId={terminalId} />);

    await waitFor(() => expect(frames).toHaveLength(1));
    act(() => frames.shift()?.(0));
    await waitFor(() => expect(frames).toHaveLength(1));
    expect(mocks.invoke).not.toHaveBeenCalledWith('terminal_start', expect.anything());
    act(() => frames.shift()?.(0));
    await waitFor(() => expect(frames).toHaveLength(1));
    act(() => frames.shift()?.(0));

    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith(
        'terminal_start',
        expect.objectContaining({ columns: 101, rows: 31, terminalId }),
      ),
    );
    await waitFor(() => expect(frames).toHaveLength(1));
    act(() => frames.shift()?.(0));

    const lifecycle = mocks.channels.at(-1);
    if (!lifecycle || !resolveStart) throw new Error('Terminal start was not prepared');
    act(() => lifecycle.onmessage?.({ event: 'exited' }));
    act(() => resolveStart?.(`${terminalId}-session`));
  });

  it('writes xterm input to the started terminal session', async () => {
    const terminalId = `input-${crypto.randomUUID()}`;
    mocks.isTauri.mockReturnValue(true);
    mocks.invoke.mockImplementation((command) =>
      Promise.resolve(command === 'terminal_start' ? `${terminalId}-session` : undefined),
    );
    render(<Harness terminalId={terminalId} />);

    await waitFor(() => expect(mocks.inputHandlers).toHaveLength(1));
    await waitFor(() => {
      mocks.inputHandlers[0]?.('exit\r');
      expect(mocks.invoke).toHaveBeenCalledWith('terminal_write', {
        repoId: 'repo',
        terminalId,
        sessionId: `${terminalId}-session`,
        data: [101, 120, 105, 116, 13],
      });
    });
  });

  it('sends LF to the terminal session for Shift+Enter', async () => {
    const terminalId = `shift-enter-${crypto.randomUUID()}`;
    mocks.isTauri.mockReturnValue(true);
    mocks.invoke.mockImplementation((command) =>
      Promise.resolve(command === 'terminal_start' ? `${terminalId}-session` : undefined),
    );
    render(<Harness terminalId={terminalId} />);

    await waitFor(() => expect(mocks.keyEventHandlers).toHaveLength(1));
    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith(
        'terminal_start',
        expect.objectContaining({ terminalId }),
      ),
    );
    const event = new KeyboardEvent('keydown', { cancelable: true, key: 'Enter', shiftKey: true });
    expect(mocks.keyEventHandlers[0]?.(event)).toBe(false);
    expect(event.defaultPrevented).toBe(true);
    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith('terminal_write', {
        repoId: 'repo',
        terminalId,
        sessionId: `${terminalId}-session`,
        data: [10],
      }),
    );
    expect(
      mocks.invoke.mock.calls.filter(([command]) => command === 'terminal_write'),
    ).toHaveLength(1);
  });

  it('passes non-Shift+Enter and composing key events to xterm', async () => {
    const terminalId = `other-key-${crypto.randomUUID()}`;
    mocks.isTauri.mockReturnValue(true);
    mocks.invoke.mockImplementation((command) =>
      Promise.resolve(command === 'terminal_start' ? `${terminalId}-session` : undefined),
    );
    render(<Harness terminalId={terminalId} />);

    await waitFor(() => expect(mocks.keyEventHandlers).toHaveLength(1));
    const handler = mocks.keyEventHandlers[0];
    if (!handler) throw new Error('Terminal key event handler was not prepared');
    const legacyCompositionEvent = new KeyboardEvent('keydown', {
      cancelable: true,
      key: 'Enter',
      shiftKey: true,
    });
    Object.defineProperty(legacyCompositionEvent, 'keyCode', { value: 229 });
    const events = [
      new KeyboardEvent('keydown', { cancelable: true, key: 'Enter' }),
      new KeyboardEvent('keyup', { cancelable: true, key: 'Enter', shiftKey: true }),
      new KeyboardEvent('keypress', { cancelable: true, key: 'Enter', shiftKey: true }),
      new KeyboardEvent('keydown', {
        cancelable: true,
        isComposing: true,
        key: 'Enter',
        shiftKey: true,
      }),
      legacyCompositionEvent,
      new KeyboardEvent('keydown', {
        cancelable: true,
        ctrlKey: true,
        key: 'Enter',
        shiftKey: true,
      }),
      new KeyboardEvent('keydown', {
        altKey: true,
        cancelable: true,
        key: 'Enter',
        shiftKey: true,
      }),
      new KeyboardEvent('keydown', {
        cancelable: true,
        key: 'Enter',
        metaKey: true,
        shiftKey: true,
      }),
      new KeyboardEvent('keydown', { cancelable: true, key: 'a', shiftKey: true }),
    ];

    for (const event of events) {
      expect(handler(event)).toBe(true);
      expect(event.defaultPrevented).toBe(false);
    }
    expect(mocks.invoke).not.toHaveBeenCalledWith('terminal_write', expect.anything());
  });

  it('queues the startup script before terminal input received during startup', async () => {
    const terminalId = `initial-response-${crypto.randomUUID()}`;
    let resolveStart: ((sessionId: string) => void) | undefined;
    mocks.isTauri.mockReturnValue(true);
    mocks.invoke.mockImplementation((command) => {
      if (command !== 'terminal_start') return Promise.resolve(undefined);
      return new Promise((resolve) => {
        resolveStart = resolve;
      });
    });
    render(<Harness terminalId={terminalId} startupScript="source .envrc" />);

    await waitFor(() => expect(mocks.channels).toHaveLength(2));
    const lifecycle = mocks.channels.at(-1);
    if (!lifecycle) throw new Error('Terminal lifecycle was not prepared');
    act(() => lifecycle.onmessage?.({ event: 'started' }));
    act(() => mocks.inputHandlers[0]?.('\u001B[1;1R'));
    act(() => mocks.inputHandlers[0]?.('echo ready\r'));
    expect(mocks.invoke).not.toHaveBeenCalledWith(
      'terminal_write',
      expect.objectContaining({ sessionId: `${terminalId}-session` }),
    );

    const start = resolveStart;
    if (!start) throw new Error('Terminal start was not prepared');
    act(() => start(`${terminalId}-session`));
    await waitFor(() =>
      expect(mocks.invoke.mock.calls.filter(([command]) => command === 'terminal_write')).toEqual([
        [
          'terminal_write',
          {
            repoId: 'repo',
            terminalId,
            sessionId: `${terminalId}-session`,
            data: [115, 111, 117, 114, 99, 101, 32, 46, 101, 110, 118, 114, 99, 10],
          },
        ],
        [
          'terminal_write',
          {
            repoId: 'repo',
            terminalId,
            sessionId: `${terminalId}-session`,
            data: [27, 91, 49, 59, 49, 82],
          },
        ],
        [
          'terminal_write',
          {
            repoId: 'repo',
            terminalId,
            sessionId: `${terminalId}-session`,
            data: [101, 99, 104, 111, 32, 114, 101, 97, 100, 121, 13],
          },
        ],
      ]),
    );
  });

  it('hides a running terminal immediately while its lifecycle closes in the background', async () => {
    const terminalId = `delete-${crypto.randomUUID()}`;
    const onHide = vi.fn<() => void>();
    mocks.isTauri.mockReturnValue(true);
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    mocks.invoke.mockImplementation((command, arguments_) => {
      if (command !== 'terminal_start') return Promise.resolve(undefined);
      const requestedTerminalId = arguments_.terminalId;
      if (typeof requestedTerminalId !== 'string')
        return Promise.reject(new Error('terminalId is missing'));
      return new Promise((resolve) => mocks.startResolvers.set(requestedTerminalId, resolve));
    });

    const started = await startTerminal(terminalId, onHide);
    fireEvent.click(screen.getByRole('button', { name: 'Delete terminal' }));
    expect(screen.queryByRole('tab', { name: 'zsh, 1 of 1' })).not.toBeInTheDocument();
    expect(onHide).not.toHaveBeenCalled();
    await expectCloseAfterStart(terminalId, started);
    end(started);
    await waitFor(() => expect(onHide).toHaveBeenCalledOnce());
    expect(onHide).toHaveBeenCalledOnce();
  });

  it('restores a failed terminal close without recreating its runtime', async () => {
    const terminalId = `restore-${crypto.randomUUID()}`;
    mocks.isTauri.mockReturnValue(true);
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    vi.spyOn(window, 'alert').mockImplementation(() => undefined);
    let rejectClose: ((error: Error) => void) | undefined;
    mocks.invoke.mockImplementation((command, arguments_) => {
      if (command === 'terminal_start') {
        const requestedTerminalId = arguments_.terminalId;
        if (typeof requestedTerminalId !== 'string')
          return Promise.reject(new Error('terminalId is missing'));
        return Promise.resolve(`${requestedTerminalId}-session`);
      }
      if (command === 'terminal_close')
        return new Promise((_, reject) => {
          rejectClose = reject;
        });
      return Promise.resolve(undefined);
    });
    render(<Harness terminalId={terminalId} />);

    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith(
        'terminal_start',
        expect.objectContaining({ terminalId }),
      ),
    );
    const lifecycle = mocks.channels.at(-1);
    if (!lifecycle) throw new Error('The terminal lifecycle was not prepared');
    act(() => lifecycle.onmessage?.({ event: 'started' }));
    const runtimeTerminal = mocks.terminals[0];
    fireEvent.click(screen.getByRole('button', { name: 'Delete terminal' }));

    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
    rejectClose?.(new Error('close failed'));
    await waitFor(() => expect(screen.getByRole('tab', { name: 'zsh, 1 of 1' })).toBeVisible());
    expect(window.alert).toHaveBeenCalledWith('Could not stop the terminal.');
    expect(mocks.terminals).toEqual([runtimeTerminal]);
  });

  it('removes a naturally exited terminal after terminal_start resolves', async () => {
    const terminalId = `natural-exit-${crypto.randomUUID()}`;
    const onHide = vi.fn<() => void>();
    mocks.isTauri.mockReturnValue(true);
    mocks.invoke.mockImplementation((command, arguments_) => {
      if (command !== 'terminal_start') return Promise.resolve(undefined);
      const requestedTerminalId = arguments_.terminalId;
      if (typeof requestedTerminalId !== 'string')
        return Promise.reject(new Error('terminalId is missing'));
      return new Promise((resolve) => mocks.startResolvers.set(requestedTerminalId, resolve));
    });

    const started = await startTerminal(terminalId, onHide);
    end(started);
    expect(onHide).not.toHaveBeenCalled();

    act(() => started.resolveStart(`${terminalId}-session`));
    await waitFor(() => expect(onHide).toHaveBeenCalledOnce());
    expect(mocks.invoke).not.toHaveBeenCalledWith('terminal_close', expect.anything());
    expect(mocks.terminals[0]?.dispose).toHaveBeenCalledOnce();
  });

  it('removes a hidden naturally exited terminal from the latest saved metadata', async () => {
    const terminalId = `hidden-exit-${crypto.randomUUID()}`;
    mocks.isTauri.mockReturnValue(true);
    mocks.invoke.mockImplementation((command) =>
      Promise.resolve(command === 'terminal_start' ? `${terminalId}-session` : undefined),
    );
    render(<HiddenTerminalPanelHarness terminalId={terminalId} />);

    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith(
        'terminal_start',
        expect.objectContaining({ terminalId }),
      ),
    );
    const lifecycle = mocks.channels.at(-1);
    if (!lifecycle) throw new Error('Terminal lifecycle was not prepared');

    fireEvent.click(screen.getByRole('button', { name: 'Hide and reset' }));
    act(() => lifecycle.onmessage?.({ event: 'exited' }));

    await waitFor(() =>
      expect(JSON.parse(screen.getByTestId('persisted-terminal').textContent ?? '{}')).toEqual({
        sessions: [{ terminalId: `${terminalId}-second` }],
        selectedTerminalId: `${terminalId}-second`,
        bottomHeight: 240,
        rightWidth: 420,
        splitRatios: {},
      }),
    );
  });

  it('removes every simultaneously exited terminal from the latest metadata', async () => {
    const firstId = `simultaneous-first-${crypto.randomUUID()}`;
    const secondId = `simultaneous-second-${crypto.randomUUID()}`;
    const onHide = vi.fn<() => void>();
    const changes: Array<PersistedRepositoryTerminal | undefined> = [];
    let latest: PersistedRepositoryTerminal | undefined = {
      sessions: [{ terminalId: firstId }, { terminalId: secondId }],
      selectedTerminalId: firstId,
      bottomHeight: 240,
      rightWidth: 420,
      splitRatios: {},
    };
    mocks.isTauri.mockReturnValue(true);
    mocks.invoke.mockImplementation((command, arguments_) => {
      if (command !== 'terminal_start') return Promise.resolve(undefined);
      const terminalId = arguments_.terminalId;
      if (typeof terminalId !== 'string') return Promise.reject(new Error('terminalId is missing'));
      return new Promise((resolve) => mocks.startResolvers.set(terminalId, resolve));
    });
    render(
      <Harness
        terminalId={firstId}
        terminalIds={[firstId, secondId]}
        applyMetadataChanges={false}
        onHide={onHide}
        onMetadataChange={(next) => {
          latest = typeof next === 'function' ? next(latest) : next;
          changes.push(latest);
        }}
      />,
    );
    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith(
        'terminal_start',
        expect.objectContaining({ terminalId: firstId }),
      ),
    );
    const firstLifecycle = mocks.channels.at(-1);
    const firstStart = mocks.startResolvers.get(firstId);
    if (!firstLifecycle || !firstStart) throw new Error('First terminal start was not prepared');
    act(() => firstLifecycle.onmessage?.({ event: 'started' }));
    act(() => firstStart(`${firstId}-session`));
    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith('terminal_resize', {
        repoId: 'repo',
        terminalId: firstId,
        sessionId: `${firstId}-session`,
        rows: 24,
        columns: 80,
      }),
    );

    fireEvent.click(screen.getByRole('tab', { name: 'zsh, 2 of 2' }));
    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith(
        'terminal_start',
        expect.objectContaining({ terminalId: secondId }),
      ),
    );
    const secondLifecycle = mocks.channels.at(-1);
    const secondStart = mocks.startResolvers.get(secondId);
    if (!secondLifecycle || !secondStart) throw new Error('Second terminal start was not prepared');
    act(() => secondLifecycle.onmessage?.({ event: 'started' }));
    act(() => secondStart(`${secondId}-session`));
    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith('terminal_resize', {
        repoId: 'repo',
        terminalId: secondId,
        sessionId: `${secondId}-session`,
        rows: 24,
        columns: 80,
      }),
    );

    act(() => {
      firstLifecycle.onmessage?.({ event: 'exited' });
      secondLifecycle.onmessage?.({ event: 'exited' });
    });

    await waitFor(() => expect(onHide).toHaveBeenCalledOnce());
    expect(changes.at(-1)).toBeUndefined();
  });
});
