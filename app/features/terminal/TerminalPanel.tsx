import { Channel, invoke, isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { Columns3, Expand, Plus, Rows3, Shrink, Trash2, X } from 'lucide-react';
import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react';

import { useI18n } from '../../i18n/i18n';
import { Button } from '../../ui/Button';
import { PaneResizer } from '../../ui/PaneResizer';
import { RowActionMenu, type RowActionMenuItem } from '../../ui/RowActionMenu';
import { Tooltip } from '../../ui/Tooltip';
import type {
  PersistedRepositoryTerminal,
  PersistedTerminalSession,
  TerminalPreferences,
} from '../../persistence/preferences';
import type { CodeFont, FontSize } from '../../theme/typography';
import { useResolvedAppearance } from '../../theme/appearance';
import {
  addTerminalSession,
  fileDropInput,
  moveTerminalSession,
  removeTerminalSession,
  resizeTerminalSplit,
  selectTerminalSession,
  terminalInputChunks,
  validExternalUrl,
} from './terminalSession';

type TerminalStatus = 'idle' | 'starting' | 'running' | 'exited' | 'error';

export type TerminalMetadataChange = (
  next:
    | PersistedRepositoryTerminal
    | undefined
    | ((
        current: PersistedRepositoryTerminal | undefined,
      ) => PersistedRepositoryTerminal | undefined),
) => void;

interface Runtime {
  repoId?: string;
  terminalId?: string;
  status: TerminalStatus;
  oscTitle?: string;
  processTitle?: string;
  sessionId?: string;
  terminal?: import('@xterm/xterm').Terminal;
  fit?: import('@xterm/addon-fit').FitAddon;
  processedBytes: number;
  decoder: TextDecoder;
  webgl?: import('@xterm/addon-webgl').WebglAddon;
  webglLoadingHost?: HTMLDivElement;
  initialRenderComplete?: boolean;
  resizeFrame?: number;
  resizePromise?: Promise<void>;
  resizePending?: boolean;
  resizeAfterReconnect?: boolean;
  pendingOutput?: Uint8Array[];
  lastRows?: number;
  lastColumns?: number;
  generation: number;
  terminalInitializationPromise?: Promise<void>;
  startPromise?: Promise<string>;
  closePromise?: Promise<void>;
  stopAfterStart?: boolean;
  lifecycleEndPromise?: Promise<void>;
  resolveLifecycleEnd?: () => void;
  writeQueue?: Promise<void>;
  removeSession?: (terminalId: string) => void;
}

type TerminalPanelStyle = CSSProperties & {
  '--terminal-bottom-height': string;
  '--terminal-right-width': string;
};

const runtimes = new Map<string, Runtime>();
const listeners = new Set<() => void>();
const MAX_TERMINAL_TITLE_LENGTH = 1024;

function runtimeFor(terminalId: string): Runtime {
  let runtime = runtimes.get(terminalId);
  if (!runtime) {
    runtime = { status: 'idle', processedBytes: 0, decoder: new TextDecoder(), generation: 0 };
    runtimes.set(terminalId, runtime);
  }
  return runtime;
}

function notify(): void {
  listeners.forEach((listener) => listener());
}

function hasActiveTerminalRuntime(runtime: {
  status: TerminalStatus;
  sessionId?: string;
  startPromise?: Promise<string>;
}): boolean {
  return (
    runtime.status === 'starting' ||
    runtime.status === 'running' ||
    runtime.sessionId !== undefined ||
    runtime.startPromise !== undefined
  );
}

function terminalRuntimeEnded(runtime: Runtime): boolean {
  return runtime.status === 'exited' || runtime.status === 'error';
}

function invalidateTerminalRuntime(runtime: Runtime): void {
  runtime.generation += 1;
  delete runtime.pendingOutput;
  delete runtime.resizePending;
  delete runtime.resizePromise;
}

async function closeRuntime(runtime: Runtime): Promise<void> {
  if (runtime.closePromise) return runtime.closePromise;
  const closePromise = (async (): Promise<void> => {
    runtime.stopAfterStart = true;
    let sessionId = runtime.sessionId;
    if (!sessionId && runtime.startPromise) {
      try {
        sessionId = await runtime.startPromise;
      } catch {
        return;
      }
    }
    if (!sessionId) return;
    if (!terminalRuntimeEnded(runtime)) {
      runtime.sessionId = sessionId;
      const request = terminalSessionRequest(runtime, sessionId);
      if (request) await invoke('terminal_close', request);
      await runtime.lifecycleEndPromise;
    }
    invalidateTerminalRuntime(runtime);
    delete runtime.sessionId;
    delete runtime.oscTitle;
    delete runtime.processTitle;
    runtime.processedBytes = 0;
    runtime.decoder = new TextDecoder();
    delete runtime.lastRows;
    delete runtime.lastColumns;
    runtime.status = 'idle';
  })();
  runtime.closePromise = closePromise;
  try {
    await closePromise;
  } finally {
    if (runtime.closePromise === closePromise) delete runtime.closePromise;
    delete runtime.stopAfterStart;
  }
}

function shellName(shellPath: string): string {
  return shellPath.split('/').findLast((segment) => Boolean(segment)) ?? 'zsh';
}

function validTerminalTitle(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    Boolean(value) &&
    value.length <= MAX_TERMINAL_TITLE_LENGTH &&
    !Array.from(value).some((character) => {
      const codePoint = character.codePointAt(0)!;
      return codePoint < 32 || codePoint === 0x7f || (codePoint >= 0x80 && codePoint <= 0x9f);
    })
  );
}

function bytes(value: unknown): Uint8Array {
  return value instanceof Uint8Array ? value : Uint8Array.from(Array.isArray(value) ? value : []);
}

function openTerminalUrl(event: MouseEvent, url: string): void {
  if (!event.metaKey || !validExternalUrl(url)) return;
  void invoke('terminal_open_url', { url }).catch(() => undefined);
}

function terminalSessionRequest(
  runtime: Runtime,
  sessionId: string,
): { repoId: string; terminalId: string; sessionId: string } | undefined {
  if (!runtime.repoId || !runtime.terminalId) return undefined;
  return { repoId: runtime.repoId, terminalId: runtime.terminalId, sessionId };
}

function queueTerminalInput(runtime: Runtime, value: string): void {
  const startPromise = runtime.startPromise;
  const sessionId = runtime.sessionId;
  const chunks = terminalInputChunks(value);
  if ((!sessionId && !startPromise) || !chunks.length) return;
  runtime.writeQueue = (runtime.writeQueue ?? Promise.resolve())
    .catch(() => undefined)
    .then(async () => {
      let activeSessionId = sessionId;
      if (!activeSessionId && startPromise) {
        try {
          activeSessionId = await startPromise;
        } catch {
          return;
        }
      }
      if (
        runtime.stopAfterStart ||
        !activeSessionId ||
        terminalRuntimeEnded(runtime) ||
        (runtime.sessionId !== undefined && runtime.sessionId !== activeSessionId)
      )
        return;
      for (const data of chunks) {
        if (
          runtime.stopAfterStart ||
          terminalRuntimeEnded(runtime) ||
          (runtime.sessionId !== undefined && runtime.sessionId !== activeSessionId)
        )
          return;
        const request = terminalSessionRequest(runtime, activeSessionId);
        if (!request) return;
        // oxlint-disable-next-line no-await-in-loop -- PTY入力の順序を維持する。
        await invoke('terminal_write', { ...request, data: Array.from(data) });
      }
    })
    .catch(() => undefined);
}

function writeTerminalOutput(runtime: Runtime, generation: number, output: Uint8Array): void {
  if (runtime.generation !== generation || !runtime.terminal) return;
  runtime.terminal.write(runtime.decoder.decode(output, { stream: true }), () => {
    if (runtime.generation !== generation) return;
    runtime.processedBytes += output.byteLength;
    if (!runtime.sessionId) return;
    const request = terminalSessionRequest(runtime, runtime.sessionId);
    if (!request) return;
    void invoke('terminal_ack', {
      ...request,
      processedBytes: runtime.processedBytes,
    }).catch(() => undefined);
  });
}

function queueTerminalOutput(runtime: Runtime, generation: number, output: Uint8Array): void {
  if (runtime.generation !== generation) return;
  if (runtime.resizePromise || runtime.resizeFrame !== undefined || runtime.resizePending) {
    (runtime.pendingOutput ??= []).push(output);
    return;
  }
  writeTerminalOutput(runtime, generation, output);
}

function flushTerminalOutput(runtime: Runtime, generation: number): void {
  while (runtime.generation === generation && runtime.pendingOutput?.length) {
    const output = runtime.pendingOutput.shift();
    if (output) writeTerminalOutput(runtime, generation, output);
  }
  if (runtime.generation === generation) delete runtime.pendingOutput;
}

function applyTerminalOptions(
  terminal: import('@xterm/xterm').Terminal,
  preferences: TerminalPreferences,
  host: HTMLElement,
  codeFont: CodeFont,
  fontSize: FontSize,
): void {
  const style = getComputedStyle(host);
  const fallbackFont =
    codeFont === 'menlo'
      ? 'Menlo, Monaco, monospace'
      : codeFont === 'monaco'
        ? 'Monaco, Menlo, monospace'
        : 'SFMono-Regular, Menlo, Monaco, monospace';
  terminal.options = {
    fontFamily:
      style.fontFamily && style.fontFamily !== 'depends on user agent'
        ? style.fontFamily
        : fallbackFont,
    fontSize: (13 * fontSize) / 100,
    // スクロールバックを保ちながらFitAddonの既定14px予約を避ける。
    overviewRuler: { width: 1 },
    scrollback: preferences.scrollback,
    theme: { background: style.backgroundColor, foreground: style.color },
  };
}

export function hasRunningTerminals(): boolean {
  return [...runtimes.values()].some(
    (runtime) => runtime.status === 'starting' || runtime.status === 'running',
  );
}

export function hasRunningTerminalsForRepository(repoId: string): boolean {
  return [...runtimes.values()].some(
    (runtime) =>
      runtime.repoId === repoId && (runtime.status === 'starting' || runtime.status === 'running'),
  );
}

export async function stopRunningTerminals(): Promise<void> {
  const targets = [...runtimes.values()].filter(hasActiveTerminalRuntime);
  await Promise.all(targets.map(closeRuntime));
  notify();
}

export async function stopTerminalsForRepository(repoId: string): Promise<void> {
  const targets = [...runtimes.values()].filter(
    (runtime) => runtime.repoId === repoId && hasActiveTerminalRuntime(runtime),
  );
  await Promise.all(targets.map(closeRuntime));
  notify();
}

export function discardTerminalRuntimes(terminalIds: readonly string[]): void {
  for (const terminalId of terminalIds) {
    const runtime = runtimes.get(terminalId);
    if (!runtime) continue;
    if (runtime.resizeFrame !== undefined) cancelAnimationFrame(runtime.resizeFrame);
    runtime.resolveLifecycleEnd?.();
    invalidateTerminalRuntime(runtime);
    runtime.terminal?.dispose();
    runtimes.delete(terminalId);
  }
  notify();
}

export interface TerminalPanelProps {
  repoId: string;
  metadata: PersistedRepositoryTerminal;
  preferences: TerminalPreferences;
  codeFont?: CodeFont | undefined;
  fontSize?: FontSize | undefined;
  maximized: boolean;
  position: 'bottom' | 'right';
  rightWidth?: number | undefined;
  rightWidthMax?: number | undefined;
  onMetadataChange: TerminalMetadataChange;
  onPreferencesChange: (next: TerminalPreferences) => void;
  onSizeChange: (next: Pick<PersistedRepositoryTerminal, 'bottomHeight' | 'rightWidth'>) => void;
  onMaximizedChange: (maximized: boolean) => void;
  onHide: () => void;
}

export function TerminalPanel({
  repoId,
  metadata,
  preferences,
  codeFont = 'sfMono',
  fontSize = 100,
  maximized,
  position,
  rightWidth,
  rightWidthMax,
  onMetadataChange,
  onPreferencesChange,
  onSizeChange,
  onMaximizedChange,
  onHide,
}: TerminalPanelProps) {
  const { t } = useI18n();
  const resolvedAppearance = useResolvedAppearance();
  const [, setRevision] = useState(0);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [closingTerminalIds, setClosingTerminalIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const hostRefs = useRef(new Map<string, HTMLDivElement>());
  const connectedTerminalIdsRef = useRef(new Set<string>());
  const visibleTerminalIdsRef = useRef(new Set<string>());
  const tabListRef = useRef<HTMLDivElement>(null);
  const displayedSessions = useMemo(
    () => metadata.sessions.filter((session) => !closingTerminalIds.has(session.terminalId)),
    [closingTerminalIds, metadata.sessions],
  );
  const selected =
    displayedSessions.find((session) => session.terminalId === metadata.selectedTerminalId) ??
    displayedSessions[0];
  const mountedRef = useRef(true);
  const metadataRef = useRef<PersistedRepositoryTerminal | undefined>(metadata);
  metadataRef.current = metadata;
  const selectedTerminalIdRef = useRef(selected?.terminalId);
  selectedTerminalIdRef.current = selected?.terminalId;
  const deferredRestoredTerminalIdsRef = useRef(
    new Set(
      metadata.sessions
        .map((session) => session.terminalId)
        .filter((terminalId) => {
          if (terminalId === selected?.terminalId) return false;
          const runtime = runtimes.get(terminalId);
          return !runtime?.terminal && !runtime?.sessionId && !runtime?.startPromise;
        }),
    ),
  );
  const visibleSessions = useMemo(() => {
    if (preferences.display === 'split') return displayedSessions;
    return selected ? [selected] : [];
  }, [displayedSessions, preferences.display, selected]);
  const visibleTerminalIds = useMemo(
    () => visibleSessions.map((session) => session.terminalId).join('\u0000'),
    [visibleSessions],
  );
  visibleTerminalIdsRef.current = new Set(visibleSessions.map((session) => session.terminalId));

  useEffect(() => {
    const listener = (): void => setRevision((current) => current + 1);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const nameFor = useCallback(
    (session: PersistedTerminalSession): string => {
      const runtime = runtimeFor(session.terminalId);
      return runtime.oscTitle ?? runtime.processTitle ?? shellName(preferences.shell);
    },
    [preferences.shell],
  );
  const detach = useCallback((terminalId?: string): void => {
    if (!terminalId) return;
    const runtime = runtimes.get(terminalId);
    if (!runtime) return;
    runtime.resizeAfterReconnect = true;
    runtime.terminal?.element?.remove();
  }, []);

  const removeSession = useCallback(
    (terminalId: string): void => {
      const current = metadataRef.current;
      if (!current) return;
      const removed = current.sessions.find((session) => session.terminalId === terminalId);
      if (!removed) return;
      const wasSelected = current.selectedTerminalId === terminalId;
      const next = removeTerminalSession(current, terminalId);
      const runtime = runtimes.get(terminalId);
      detach(terminalId);
      if (runtime?.resizeFrame !== undefined) cancelAnimationFrame(runtime.resizeFrame);
      if (runtime) invalidateTerminalRuntime(runtime);
      runtime?.terminal?.dispose();
      runtimes.delete(terminalId);
      metadataRef.current = next;
      onMetadataChange((latest) => (latest ? removeTerminalSession(latest, terminalId) : latest));
      if (!next) {
        onHide();
        return;
      }
      if (!wasSelected) return;
      requestAnimationFrame(() => {
        tabListRef.current
          ?.querySelector<HTMLButtonElement>(`[data-terminal-id="${next.selectedTerminalId}"]`)
          ?.focus();
      });
    },
    [detach, onHide, onMetadataChange],
  );

  useEffect(() => {
    for (const session of metadata.sessions)
      runtimeFor(session.terminalId).removeSession = removeSession;
    // パネル非表示中の自然終了でも、最後に保存された状態から対象セッションだけを除く。
    return undefined;
  }, [metadata.sessions, removeSession]);

  const resize = useCallback((terminalId: string): void => {
    const runtime = runtimeFor(terminalId);
    if (!runtime.terminal || !runtime.fit || !runtime.sessionId) {
      flushTerminalOutput(runtime, runtime.generation);
      return;
    }
    if (runtime.resizePromise) {
      runtime.resizePending = true;
      return;
    }
    if (runtime.resizeFrame !== undefined) return;
    runtime.resizeFrame = requestAnimationFrame(() => {
      delete runtime.resizeFrame;
      const terminal = runtime.terminal;
      const fit = runtime.fit;
      const generation = runtime.generation;
      if (!terminal || !fit || !runtime.sessionId) {
        flushTerminalOutput(runtime, generation);
        return;
      }
      const dimensions = fit.proposeDimensions();
      if (!dimensions || dimensions.rows <= 0 || dimensions.cols <= 0) {
        flushTerminalOutput(runtime, generation);
        return;
      }
      fit.fit();
      const finalRows = Math.max(1, terminal.rows);
      const finalColumns = Math.max(1, terminal.cols);
      if (
        runtime.lastRows === finalRows &&
        runtime.lastColumns === finalColumns &&
        !runtime.resizeAfterReconnect
      ) {
        flushTerminalOutput(runtime, generation);
        return;
      }
      const request = terminalSessionRequest(runtime, runtime.sessionId);
      if (!request) {
        flushTerminalOutput(runtime, generation);
        return;
      }
      let resolveResize: (() => void) | undefined;
      const resizePromise = new Promise<void>((resolve) => {
        resolveResize = resolve;
      });
      runtime.resizePromise = resizePromise;
      const resizeAfterReconnect = runtime.resizeAfterReconnect === true;
      let resizeSucceeded = false;
      const finishResize = (succeeded: boolean): void => {
        if (runtime.generation !== generation) return;
        if (succeeded) {
          runtime.lastRows = finalRows;
          runtime.lastColumns = finalColumns;
          resizeSucceeded = true;
        }
      };
      void invoke('terminal_resize', { ...request, rows: finalRows, columns: finalColumns })
        .then(
          () => finishResize(true),
          () => finishResize(false),
        )
        .catch(() => undefined)
        .finally(() => {
          if (runtime.resizePromise !== resizePromise) return;
          delete runtime.resizePromise;
          resolveResize?.();
          if (runtime.resizePending) {
            delete runtime.resizePending;
            resize(terminalId);
            return;
          }
          if (
            resizeSucceeded &&
            resizeAfterReconnect &&
            runtime.resizeAfterReconnect &&
            runtime.generation === generation &&
            runtime.terminal === terminal
          ) {
            terminal.refresh(0, Math.max(0, finalRows - 1));
            delete runtime.resizeAfterReconnect;
          }
          flushTerminalOutput(runtime, generation);
        });
    });
  }, []);

  const ensureTerminal = useCallback(
    async (
      session: PersistedTerminalSession,
      isCurrent: () => boolean = () => true,
    ): Promise<void> => {
      const runtime = runtimeFor(session.terminalId);
      const host = hostRefs.current.get(session.terminalId);
      const isCurrentHost = (): boolean =>
        isCurrent() && hostRefs.current.get(session.terminalId) === host;
      if (!host || !isCurrentHost()) return;
      if (runtime.status === 'error' && !runtime.startPromise) {
        runtime.status = 'idle';
        runtime.processedBytes = 0;
        runtime.decoder = new TextDecoder();
        delete runtime.pendingOutput;
        delete runtime.resizePending;
        delete runtime.lastRows;
        delete runtime.lastColumns;
      }
      if (!runtime.terminal) {
        const initialization =
          runtime.terminalInitializationPromise ??
          (async (): Promise<void> => {
            const [, { Terminal }, { FitAddon }, { WebLinksAddon }] = await Promise.all([
              import('@xterm/xterm/css/xterm.css'),
              import('@xterm/xterm'),
              import('@xterm/addon-fit'),
              import('@xterm/addon-web-links'),
            ]);
            if (runtimes.get(session.terminalId) !== runtime || runtime.terminal) return;
            const terminal = new Terminal({
              cursorBlink: true,
              linkHandler: {
                activate: openTerminalUrl,
                allowNonHttpProtocols: false,
              },
            });
            const fit = new FitAddon();
            terminal.loadAddon(fit);
            terminal.loadAddon(
              new WebLinksAddon((event, url) => {
                openTerminalUrl(event, url);
              }),
            );
            terminal.attachCustomKeyEventHandler((event) => {
              if (
                event.type !== 'keydown' ||
                event.key !== 'Enter' ||
                !event.shiftKey ||
                event.isComposing ||
                event.keyCode === 229 ||
                event.ctrlKey ||
                event.altKey ||
                event.metaKey
              )
                return true;
              event.preventDefault();
              queueTerminalInput(runtime, '\n');
              return false;
            });
            terminal.onData((data) => queueTerminalInput(runtime, data));
            terminal.onTitleChange((title) => {
              if (validTerminalTitle(title)) runtime.oscTitle = title;
              else delete runtime.oscTitle;
              notify();
            });
            runtime.terminal = terminal;
            runtime.fit = fit;
          })();
        runtime.terminalInitializationPromise = initialization;
        try {
          await initialization;
        } finally {
          if (runtime.terminalInitializationPromise === initialization)
            delete runtime.terminalInitializationPromise;
        }
        if (!runtime.terminal) return;
      }
      if (!isCurrentHost()) return;
      if (runtime.terminal)
        applyTerminalOptions(runtime.terminal, preferences, host, codeFont, fontSize);
      if (!runtime.initialRenderComplete) {
        let rendered = false;
        const renderSubscription = runtime.terminal?.onRender(() => {
          rendered = true;
        });
        if (!runtime.terminal?.element) runtime.terminal?.open(host);
        else if (runtime.terminal.element.parentElement !== host)
          host.append(runtime.terminal.element);
        runtime.terminal?.refresh(0, Math.max(0, runtime.terminal.rows - 1));
        try {
          for (;;) {
            if (!isCurrentHost() || rendered) break;
            // oxlint-disable-next-line no-await-in-loop -- 初回描画前の既定セル寸法でPTYを開始しない。
            await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
          }
        } finally {
          renderSubscription?.dispose();
        }
        if (!isCurrentHost() || !rendered) return;
        runtime.initialRenderComplete = true;
      } else if (!runtime.terminal?.element) runtime.terminal?.open(host);
      else if (runtime.terminal.element.parentElement !== host) {
        host.append(runtime.terminal.element);
        runtime.resizeAfterReconnect = true;
      }
      if (!isCurrentHost()) return;
      let initialSize: { rows: number; columns: number } | undefined;
      const enableWebgl = (): void => {
        if (!runtime.terminal || runtime.webglLoadingHost === host || !isCurrentHost()) return;
        if (import.meta.env.VITE_VISUAL_REGRESSION === 'true') {
          host.dataset.terminalRenderer = 'dom';
          return;
        }
        if (runtime.webgl) {
          host.dataset.terminalRenderer = 'webgl';
          return;
        }
        const terminal = runtime.terminal;
        runtime.webglLoadingHost = host;
        host.dataset.terminalRenderer = 'loading';
        void import('@xterm/addon-webgl')
          .then(({ WebglAddon }) => {
            if (!isCurrentHost() || runtime.webgl || runtime.terminal !== terminal) return;
            const generation = runtime.generation;
            const webgl = new WebglAddon();
            webgl.onContextLoss(() => {
              webgl.dispose();
              if (runtime.webgl !== webgl) return;
              delete runtime.webgl;
              const currentHost = hostRefs.current.get(session.terminalId);
              if (currentHost) currentHost.dataset.terminalRenderer = 'dom';
            });
            terminal.loadAddon(webgl);
            runtime.webgl = webgl;
            host.dataset.terminalRenderer = 'webgl';
            requestAnimationFrame(() => {
              if (
                !isCurrentHost() ||
                runtime.generation !== generation ||
                runtime.terminal !== terminal ||
                runtime.webgl !== webgl
              )
                return;
              resize(session.terminalId);
            });
          })
          .catch(() => {
            // 標準描画は常に使えるため、GPUの失敗で端末を止めない。
            if (isCurrentHost()) host.dataset.terminalRenderer = 'dom';
          })
          .finally(() => {
            if (runtime.webglLoadingHost === host) delete runtime.webglLoadingHost;
          });
      };
      if (!runtime.sessionId && runtime.status === 'idle') {
        let previousSize: { rows: number; columns: number } | undefined;
        while (isCurrentHost()) {
          // oxlint-disable-next-line no-await-in-loop -- パネル追加直後の一時的な寸法でPTYを開始しない。
          await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
          if (!isCurrentHost()) return;
          const dimensions = runtime.fit?.proposeDimensions();
          if (!dimensions || dimensions.rows <= 0 || dimensions.cols <= 0) {
            previousSize = undefined;
            continue;
          }
          runtime.fit?.fit();
          const nextSize = { rows: dimensions.rows, columns: dimensions.cols };
          if (
            runtime.terminal?.rows === nextSize.rows &&
            runtime.terminal.cols === nextSize.columns &&
            previousSize?.rows === nextSize.rows &&
            previousSize.columns === nextSize.columns
          ) {
            initialSize = nextSize;
            break;
          }
          previousSize = nextSize;
        }
        if (!initialSize) return;
      }
      if (!runtime.sessionId && runtime.status === 'idle') {
        if (!initialSize) return;
        const generation = ++runtime.generation;
        let lifecycleEnded = false;
        runtime.repoId = repoId;
        runtime.terminalId = session.terminalId;
        runtime.status = 'starting';
        notify();
        const onOutput = new Channel<number[]>();
        // oxlint-disable-next-line unicorn/prefer-add-event-listener -- Tauri Channelのコールバック契約を使う。
        onOutput.onmessage = (chunk) => {
          if (runtime.generation !== generation) return;
          const output = bytes(chunk);
          queueTerminalOutput(runtime, generation, output);
        };
        const onLifecycle = new Channel<
          | { event: 'started' | 'exited'; exitCode?: number; signal?: string }
          | { event: 'error'; message: string }
          | { event: 'title'; title: string | null }
        >();
        let startPromise: Promise<string> | undefined;
        let removeAfterStart = false;
        runtime.lifecycleEndPromise = new Promise((resolve) => {
          runtime.resolveLifecycleEnd = resolve;
        });
        // oxlint-disable-next-line unicorn/prefer-add-event-listener -- Tauri Channelのコールバック契約を使う。
        onLifecycle.onmessage = (event) => {
          if (runtime.generation !== generation) return;
          if (event.event === 'title') {
            if (validTerminalTitle(event.title)) runtime.processTitle = event.title;
            else delete runtime.processTitle;
            notify();
            return;
          }
          runtime.status =
            event.event === 'started' ? 'running' : event.event === 'exited' ? 'exited' : 'error';
          if (event.event !== 'started') {
            lifecycleEnded = true;
            delete runtime.sessionId;
            delete runtime.oscTitle;
            delete runtime.processTitle;
            runtime.resolveLifecycleEnd?.();
            delete runtime.resolveLifecycleEnd;
            if (event.event === 'error') invalidateTerminalRuntime(runtime);
          }
          notify();
          if (event.event !== 'exited' || runtime.closePromise) return;
          if (startPromise && runtime.startPromise === startPromise) removeAfterStart = true;
          else runtime.removeSession?.(session.terminalId);
        };
        try {
          const starting = invoke<string>('terminal_start', {
            repoId,
            terminalId: session.terminalId,
            rows: initialSize.rows,
            columns: initialSize.columns,
            shellPath: preferences.shell || undefined,
            onOutput,
            onLifecycle,
          });
          startPromise = starting;
          runtime.startPromise = starting;
          if (preferences.startupScript) {
            const startupScript = preferences.startupScript.endsWith('\n')
              ? preferences.startupScript
              : `${preferences.startupScript}\n`;
            queueTerminalInput(runtime, startupScript);
          }
          enableWebgl();
          const sessionId = await starting;
          if (runtime.stopAfterStart) return;
          if (runtime.generation !== generation) {
            const request = terminalSessionRequest(runtime, sessionId);
            if (request) void invoke('terminal_close', request).catch(() => undefined);
            return;
          }
          if (!lifecycleEnded) {
            runtime.sessionId = sessionId;
            if (runtime.processedBytes > 0) {
              const request = terminalSessionRequest(runtime, sessionId);
              if (request)
                void invoke('terminal_ack', {
                  ...request,
                  processedBytes: runtime.processedBytes,
                }).catch(() => undefined);
            }
          }
        } catch {
          if (runtime.generation !== generation) return;
          runtime.status = 'idle';
          delete runtime.oscTitle;
          delete runtime.processTitle;
          notify();
        } finally {
          if (runtime.startPromise === startPromise) delete runtime.startPromise;
        }
        if (removeAfterStart && runtime.generation === generation) {
          runtime.removeSession?.(session.terminalId);
          return;
        }
      }
      if (runtime.sessionId) enableWebgl();
      resize(session.terminalId);
    },
    [codeFont, fontSize, preferences, repoId, resize],
  );

  useEffect(() => {
    if (!isTauri()) return () => undefined;
    let cancelled = false;
    const previous = connectedTerminalIdsRef.current;
    const next = new Set(visibleSessions.map((session) => session.terminalId));
    for (const terminalId of previous) {
      if (!next.has(terminalId)) detach(terminalId);
    }
    connectedTerminalIdsRef.current = next;
    for (const session of visibleSessions) {
      const runtime = runtimeFor(session.terminalId);
      const host = hostRefs.current.get(session.terminalId);
      if (!host) continue;
      const isSelected = selectedTerminalIdRef.current === session.terminalId;
      const deferred = deferredRestoredTerminalIdsRef.current;
      if (isSelected) deferred.delete(session.terminalId);
      if (
        deferred.has(session.terminalId) &&
        !isSelected &&
        !runtime.terminal &&
        !runtime.sessionId &&
        !runtime.startPromise
      )
        continue;
      const isCurrent = (): boolean =>
        !cancelled &&
        mountedRef.current &&
        connectedTerminalIdsRef.current.has(session.terminalId) &&
        hostRefs.current.get(session.terminalId) === host;
      void ensureTerminal(session, isCurrent).then(() => {
        if (isCurrent() && selectedTerminalIdRef.current === session.terminalId)
          runtimeFor(session.terminalId).terminal?.focus();
      });
    }
    return () => {
      cancelled = true;
    };
  }, [detach, ensureTerminal, selected?.terminalId, visibleSessions, visibleTerminalIds]);

  useEffect(
    () => () => {
      for (const terminalId of connectedTerminalIdsRef.current) detach(terminalId);
      connectedTerminalIdsRef.current.clear();
    },
    [detach],
  );

  useEffect(() => {
    if (!isTauri()) return () => undefined;
    const observers = visibleSessions.flatMap((session) => {
      const host = hostRefs.current.get(session.terminalId);
      if (!host) return [];
      const observer = new ResizeObserver(() => resize(session.terminalId));
      observer.observe(host);
      resize(session.terminalId);
      return [observer];
    });
    return () => observers.forEach((observer) => observer.disconnect());
  }, [maximized, position, resize, visibleSessions, visibleTerminalIds]);

  useEffect(() => {
    for (const session of visibleSessions) {
      const host = hostRefs.current.get(session.terminalId);
      const runtime = runtimeFor(session.terminalId);
      if (host && runtime.terminal) {
        applyTerminalOptions(runtime.terminal, preferences, host, codeFont, fontSize);
        resize(session.terminalId);
      }
    }
    return undefined;
  }, [
    codeFont,
    fontSize,
    preferences,
    resolvedAppearance,
    resize,
    visibleSessions,
    visibleTerminalIds,
  ]);

  useEffect(() => {
    if (!isTauri()) return () => undefined;
    let unlisten: (() => void) | undefined;
    let disposed = false;
    void getCurrentWindow()
      .onDragDropEvent((event) => {
        if (event.payload.type !== 'drop') return;
        // macOSのWKWebViewはPhysicalPositionという型名でもAppKit pointを渡すため、DOMRectと同じ論理座標として扱う。
        const { x, y } = event.payload.position;
        const current = metadataRef.current;
        if (!current) return;
        const target = current.sessions.find((session) => {
          if (!visibleTerminalIdsRef.current.has(session.terminalId)) return false;
          const bounds = hostRefs.current.get(session.terminalId)?.getBoundingClientRect();
          return (
            bounds && x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bounds.bottom
          );
        });
        if (!target) return;
        const input = fileDropInput(event.payload.paths);
        if (!input) return;
        if (current.selectedTerminalId !== target.terminalId) {
          const next = selectTerminalSession(current, target.terminalId);
          metadataRef.current = next;
          onMetadataChange(next);
        }
        const isCurrent = (): boolean =>
          mountedRef.current &&
          visibleTerminalIdsRef.current.has(target.terminalId) &&
          hostRefs.current.has(target.terminalId);
        void ensureTerminal(target, isCurrent).then(() => {
          if (isCurrent()) queueTerminalInput(runtimeFor(target.terminalId), input);
        });
      })
      .then((next) => {
        if (disposed) next();
        else unlisten = next;
      })
      .catch(() => undefined);
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [ensureTerminal, onMetadataChange]);

  const select = (terminalId: string): void =>
    onMetadataChange(selectTerminalSession(metadata, terminalId));
  const add = (): void => {
    const next = addTerminalSession(metadata);
    if (next) onMetadataChange(next);
  };
  const move = (direction: -1 | 1): void => {
    if (selected) onMetadataChange(moveTerminalSession(metadata, selected.terminalId, direction));
  };
  const remove = (terminalId = selected?.terminalId): void => {
    if (!terminalId) return;
    const runtime = runtimeFor(terminalId);
    if (hasActiveTerminalRuntime(runtime) && !window.confirm(t('terminalDeleteConfirm'))) return;
    if (!hasActiveTerminalRuntime(runtime)) removeSession(terminalId);
    else {
      setClosingTerminalIds((current) => new Set(current).add(terminalId));
      void closeRuntime(runtime)
        .then(() => removeSession(terminalId))
        .catch(() => {
          setClosingTerminalIds((current) => {
            const next = new Set(current);
            next.delete(terminalId);
            return next;
          });
          window.alert(t('terminalCloseFailed'));
          requestAnimationFrame(() =>
            tabListRef.current
              ?.querySelector<HTMLButtonElement>(`[data-terminal-close-id="${terminalId}"]`)
              ?.focus(),
          );
        });
    }
  };

  const actionItems: RowActionMenuItem<'single' | 'split' | 'previous' | 'next' | 'delete'>[] = [
    {
      action: preferences.display === 'single' ? 'split' : 'single',
      label:
        preferences.display === 'single' ? t('terminalDisplaySplit') : t('terminalDisplaySingle'),
      icon:
        preferences.display === 'single' ? (
          <Rows3 aria-hidden="true" />
        ) : (
          <Columns3 aria-hidden="true" />
        ),
    },
    { action: 'previous', label: t('terminalMovePrevious'), icon: '←', separatorBefore: true },
    { action: 'next', label: t('terminalMoveNext'), icon: '→' },
    {
      action: 'delete',
      label: t('terminalDelete'),
      icon: <Trash2 aria-hidden="true" />,
      danger: true,
      separatorBefore: true,
    },
  ];
  const runAction = (action: 'single' | 'split' | 'previous' | 'next' | 'delete'): void => {
    if (action === 'single' || action === 'split')
      onPreferencesChange({ ...preferences, display: action });
    else if (action === 'previous') move(-1);
    else if (action === 'next') move(1);
    else remove();
  };

  const displayedRightWidth = rightWidth ?? metadata.rightWidth;
  const size = position === 'right' ? displayedRightWidth : metadata.bottomHeight;
  const resizeTerminal = (value: number): void =>
    onSizeChange(
      position === 'right'
        ? { bottomHeight: metadata.bottomHeight, rightWidth: value }
        : { bottomHeight: value, rightWidth: metadata.rightWidth },
    );
  const style: TerminalPanelStyle = {
    '--terminal-bottom-height': `${metadata.bottomHeight}px`,
    '--terminal-right-width': `${displayedRightWidth}px`,
  };
  return (
    <Fragment>
      {!maximized ? (
        <PaneResizer
          label={position === 'right' ? t('terminalWidth') : t('terminalHeight')}
          value={size}
          direction="growLeft"
          orientation={position === 'right' ? 'vertical' : 'horizontal'}
          compact
          min={position === 'right' ? 320 : 160}
          max={position === 'right' ? (rightWidthMax ?? 640) : 520}
          onChange={resizeTerminal}
        />
      ) : null}
      <section
        className={`terminal-panel${maximized ? ' is-maximized' : ''}`}
        aria-label={t('terminalPanelLabel')}
        data-terminal-position={position}
        style={style}
      >
        <header className="terminal-toolbar">
          <div
            ref={tabListRef}
            className="terminal-tabs"
            role="tablist"
            aria-label={t('terminalSessionsLabel')}
          >
            {displayedSessions.map((session, index) => {
              const name = nameFor(session);
              const accessibleName = t('terminalSessionAccessibleName', {
                name,
                position: index + 1,
                count: displayedSessions.length,
              });
              const isSelected = session.terminalId === selected?.terminalId;
              const isVisible = visibleSessions.some(
                (candidate) => candidate.terminalId === session.terminalId,
              );
              const tabId = `terminal-tab-${session.terminalId}`;
              const paneId = `terminal-pane-${session.terminalId}`;
              return (
                <div
                  key={session.terminalId}
                  className={`terminal-tab-group${isVisible ? ' is-visible' : ''}${isSelected ? ' is-selected' : ''}`}
                  role="presentation"
                >
                  <Tooltip content={name}>
                    <button
                      id={tabId}
                      type="button"
                      role="tab"
                      draggable
                      tabIndex={isSelected ? 0 : -1}
                      aria-selected={isSelected}
                      aria-controls={isVisible ? paneId : undefined}
                      aria-label={accessibleName}
                      className="terminal-tab"
                      onClick={() => select(session.terminalId)}
                      onDragStart={(event) =>
                        event.dataTransfer.setData('text/plain', session.terminalId)
                      }
                      onDragOver={(event) => event.preventDefault()}
                      onDrop={(event) => {
                        const dragged = event.dataTransfer.getData('text/plain');
                        const from = metadata.sessions.findIndex(
                          (candidate) => candidate.terminalId === dragged,
                        );
                        const to = metadata.sessions.findIndex(
                          (candidate) => candidate.terminalId === session.terminalId,
                        );
                        if (from < 0 || to < 0 || from === to) return;
                        let next = { ...metadata, sessions: [...metadata.sessions] };
                        while (
                          from < to
                            ? next.sessions.findIndex(
                                (candidate) => candidate.terminalId === dragged,
                              ) < to
                            : next.sessions.findIndex(
                                (candidate) => candidate.terminalId === dragged,
                              ) > to
                        )
                          next = moveTerminalSession(next, dragged, from < to ? 1 : -1);
                        onMetadataChange(next);
                      }}
                      onKeyDown={(event) => {
                        if (event.metaKey || event.ctrlKey || event.altKey) return;
                        const currentIndex = displayedSessions.indexOf(session);
                        const right =
                          displayedSessions[
                            Math.min(currentIndex + 1, displayedSessions.length - 1)
                          ];
                        const left = displayedSessions[Math.max(currentIndex - 1, 0)];
                        const first = displayedSessions[0];
                        const target =
                          event.key === 'ArrowRight'
                            ? right
                            : event.key === 'ArrowLeft'
                              ? left
                              : event.key === 'Home'
                                ? first
                                : event.key === 'End'
                                  ? displayedSessions.at(-1)
                                  : undefined;
                        if (!target) return;
                        event.preventDefault();
                        select(target.terminalId);
                        requestAnimationFrame(() => {
                          tabListRef.current
                            ?.querySelector<HTMLButtonElement>(
                              `[data-terminal-id="${target.terminalId}"]`,
                            )
                            ?.focus();
                        });
                      }}
                      data-terminal-id={session.terminalId}
                    >
                      <span className="terminal-tab-name">{name}</span>
                    </button>
                  </Tooltip>
                  <Button
                    type="button"
                    variant="quiet"
                    className="terminal-tab-close"
                    tabIndex={isSelected ? 0 : -1}
                    aria-label={t('terminalCloseSession', { name: accessibleName })}
                    tooltip={t('terminalCloseSession', { name })}
                    data-terminal-close-id={session.terminalId}
                    onClick={() => remove(session.terminalId)}
                  >
                    <X aria-hidden="true" />
                  </Button>
                </div>
              );
            })}
          </div>
          <div className="terminal-actions">
            <Button
              type="button"
              variant="quiet"
              className="terminal-tab-add"
              aria-label={t('terminalAdd')}
              tooltip={metadata.sessions.length >= 8 ? t('terminalLimitReached') : t('terminalAdd')}
              aria-description={
                metadata.sessions.length >= 8 ? t('terminalLimitReached') : undefined
              }
              disabled={metadata.sessions.length >= 8}
              onClick={add}
            >
              <Plus aria-hidden="true" />
            </Button>
            <RowActionMenu
              triggerLabel={t('terminalActions')}
              triggerTitle={t('terminalActions')}
              menuLabel={t('terminalActions')}
              items={actionItems}
              open={actionsOpen}
              disabled={!selected}
              onOpenChange={setActionsOpen}
              onTriggerOpen={() => undefined}
              onAction={runAction}
              triggerClassName="is-persistent"
            />
            <Button
              type="button"
              variant="quiet"
              aria-label={maximized ? t('terminalMinimize') : t('terminalMaximize')}
              tooltip={maximized ? t('terminalMinimize') : t('terminalMaximize')}
              onClick={() => onMaximizedChange(!maximized)}
            >
              {maximized ? <Shrink aria-hidden="true" /> : <Expand aria-hidden="true" />}
            </Button>
            <Button
              type="button"
              variant="quiet"
              aria-label={t('terminalClosePanel')}
              tooltip={t('terminalClosePanel')}
              onClick={onHide}
            >
              <X aria-hidden="true" />
            </Button>
          </div>
        </header>
        <div
          className="terminal-panes"
          data-terminal-pane-count={visibleSessions.length}
          data-terminal-pane-orientation={position}
        >
          {visibleSessions.map((session, index) => {
            const name = nameFor(session);
            const isActive = session.terminalId === selected?.terminalId;
            const next = visibleSessions[index + 1];
            const weight = metadata.splitRatios[session.terminalId] ?? 1;
            const nextWeight = next ? (metadata.splitRatios[next.terminalId] ?? 1) : 1;
            return (
              <Fragment key={session.terminalId}>
                <section
                  className={`terminal-pane${isActive ? ' is-active' : ''}`}
                  aria-label={name}
                  style={{ flex: `${weight} 1 0` }}
                  onFocusCapture={() => {
                    if (!isActive) select(session.terminalId);
                  }}
                >
                  <div
                    ref={(host) => {
                      if (!host) return undefined;
                      hostRefs.current.set(session.terminalId, host);
                      return () => {
                        if (hostRefs.current.get(session.terminalId) === host)
                          hostRefs.current.delete(session.terminalId);
                      };
                    }}
                    className="terminal-host"
                    data-terminal-renderer="loading"
                    role="tabpanel"
                    id={`terminal-pane-${session.terminalId}`}
                    aria-labelledby={`terminal-tab-${session.terminalId}`}
                  />
                </section>
                {next ? (
                  <PaneResizer
                    label={t('terminalSplitResize', { first: name, second: nameFor(next) })}
                    value={(weight / (weight + nextWeight)) * 100}
                    valueUnit="percent"
                    compact
                    direction="growRight"
                    orientation={position === 'right' ? 'horizontal' : 'vertical'}
                    min={10}
                    max={90}
                    onChange={(value) =>
                      onMetadataChange(
                        resizeTerminalSplit(metadata, session.terminalId, next.terminalId, value),
                      )
                    }
                  />
                ) : null}
              </Fragment>
            );
          })}
        </div>
      </section>
    </Fragment>
  );
}
