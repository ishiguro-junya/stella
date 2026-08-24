import type { PersistedRepositoryTerminal } from '../../persistence/preferences';

const MAX_TERMINAL_SESSIONS = 8;
export const TERMINAL_WRITE_CHUNK_BYTES = 64 * 1024;

function hasControlCharacter(value: string): boolean {
  for (const character of value) {
    const codePoint = character.codePointAt(0)!;
    if (codePoint < 32 || codePoint === 0x7f || (codePoint >= 0x80 && codePoint <= 0x9f))
      return true;
  }
  return false;
}

function createTerminalId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `terminal-${Date.now()}-${Math.random()}`;
}

function initialBottomHeight(): number | undefined {
  if (typeof document === 'undefined') return undefined;
  for (const selector of [
    '.diff-right-area',
    '.commit-detail-pane',
    '.app-content:not([hidden])',
    '.activity-view',
    '.settings-view',
  ])
    for (const element of document.querySelectorAll<HTMLElement>(selector)) {
      const height = element.getBoundingClientRect().height;
      if (height > 0) return height;
    }
  return undefined;
}

export function createTerminalState(detailHeight?: number): PersistedRepositoryTerminal {
  const terminalId = createTerminalId();
  const measuredHeight = detailHeight ?? initialBottomHeight();
  const bottomHeight =
    typeof measuredHeight === 'number' && Number.isFinite(measuredHeight) && measuredHeight > 0
      ? Math.min(520, Math.max(160, Math.round(measuredHeight / 3)))
      : 240;
  return {
    sessions: [{ terminalId }],
    selectedTerminalId: terminalId,
    bottomHeight,
    rightWidth: 420,
    splitRatios: {},
  };
}

export function addTerminalSession(
  state: PersistedRepositoryTerminal,
): PersistedRepositoryTerminal | undefined {
  if (state.sessions.length >= MAX_TERMINAL_SESSIONS) return undefined;
  const terminalId = createTerminalId();
  return {
    ...state,
    sessions: [...state.sessions, { terminalId }],
    selectedTerminalId: terminalId,
  };
}

export function selectTerminalSession(
  state: PersistedRepositoryTerminal,
  terminalId: string,
): PersistedRepositoryTerminal {
  if (!state.sessions.some((session) => session.terminalId === terminalId)) return state;
  return { ...state, selectedTerminalId: terminalId };
}

export function resetTerminalDimensions(
  state: PersistedRepositoryTerminal,
): PersistedRepositoryTerminal {
  return { ...state, bottomHeight: 240, rightWidth: 420, splitRatios: {} };
}

function splitWeight(state: PersistedRepositoryTerminal, terminalId: string): number {
  const ratio = state.splitRatios[terminalId];
  return typeof ratio === 'number' && Number.isFinite(ratio) && ratio > 0 ? ratio : 1;
}

export function resizeTerminalSplit(
  state: PersistedRepositoryTerminal,
  firstTerminalId: string,
  secondTerminalId: string,
  firstPercentage: number,
): PersistedRepositoryTerminal {
  if (
    !state.sessions.some((session) => session.terminalId === firstTerminalId) ||
    !state.sessions.some((session) => session.terminalId === secondTerminalId) ||
    firstTerminalId === secondTerminalId
  )
    return state;
  const first = splitWeight(state, firstTerminalId);
  const second = splitWeight(state, secondTerminalId);
  const total = first + second;
  const percentage = Math.min(90, Math.max(10, firstPercentage)) / 100;
  const splitRatios = { ...state.splitRatios };
  delete splitRatios[firstTerminalId];
  delete splitRatios[secondTerminalId];
  return {
    ...state,
    splitRatios: {
      ...splitRatios,
      [firstTerminalId]: total * percentage,
      [secondTerminalId]: total * (1 - percentage),
    },
  };
}

export function moveTerminalSession(
  state: PersistedRepositoryTerminal,
  terminalId: string,
  direction: -1 | 1,
): PersistedRepositoryTerminal {
  const index = state.sessions.findIndex((session) => session.terminalId === terminalId);
  const destination = index + direction;
  if (index < 0 || destination < 0 || destination >= state.sessions.length) return state;
  const sessions = [...state.sessions];
  const [session] = sessions.splice(index, 1);
  if (!session) return state;
  sessions.splice(destination, 0, session);
  return { ...state, sessions };
}

export function removeTerminalSession(
  state: PersistedRepositoryTerminal,
  terminalId: string,
): PersistedRepositoryTerminal | undefined {
  const index = state.sessions.findIndex((session) => session.terminalId === terminalId);
  if (index < 0) return state;
  const sessions = state.sessions.filter((session) => session.terminalId !== terminalId);
  if (!sessions.length) return undefined;
  const replacement = sessions[index] ?? sessions[index - 1] ?? sessions[0];
  if (!replacement) return undefined;
  return {
    ...state,
    sessions,
    splitRatios: Object.fromEntries(
      Object.entries(state.splitRatios).filter(([id]) => id !== terminalId),
    ),
    selectedTerminalId:
      state.selectedTerminalId === terminalId ? replacement.terminalId : state.selectedTerminalId,
  };
}

export function shellEscapePath(path: string): string {
  return `'${path.replaceAll("'", "'\"'\"'")}'`;
}

export function fileDropInput(paths: string[]): string | undefined {
  if (!paths.length || paths.length > 32) return undefined;
  if (
    paths.some((path) => !path.startsWith('/') || hasControlCharacter(path) || path.includes('\0'))
  )
    return undefined;
  const input = paths.map(shellEscapePath).join(' ');
  return new TextEncoder().encode(input).byteLength <= TERMINAL_WRITE_CHUNK_BYTES
    ? input
    : undefined;
}

export function terminalInputChunks(value: string): Uint8Array[] {
  const input = new TextEncoder().encode(value);
  const chunks: Uint8Array[] = [];
  for (let offset = 0; offset < input.byteLength; offset += TERMINAL_WRITE_CHUNK_BYTES)
    chunks.push(input.slice(offset, offset + TERMINAL_WRITE_CHUNK_BYTES));
  return chunks;
}

export function validExternalUrl(value: string): boolean {
  if (value.length > 2048 || hasControlCharacter(value) || /\s/.test(value)) return false;
  try {
    const url = new URL(value);
    return (
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      Boolean(url.hostname) &&
      !url.username &&
      !url.password &&
      url.port !== '0'
    );
  } catch {
    return false;
  }
}
