import { describe, expect, it, vi } from 'vitest';

import {
  addTerminalSession,
  createTerminalState,
  fileDropInput,
  moveTerminalSession,
  removeTerminalSession,
  resetTerminalDimensions,
  resizeTerminalSplit,
  selectTerminalSession,
  shellEscapePath,
  TERMINAL_WRITE_CHUNK_BYTES,
  terminalInputChunks,
  validExternalUrl,
} from './terminalSession';

describe('terminal session metadata', () => {
  it('keeps at most eight ordered sessions and selects a neighbour on removal', () => {
    let state = createTerminalState();
    for (let index = 0; index < 7; index += 1) state = addTerminalSession(state) ?? state;
    expect(addTerminalSession(state)).toBeUndefined();
    const second = state.sessions[1]!.terminalId;
    state = moveTerminalSession(state, second, 1);
    expect(state.sessions[2]!.terminalId).toBe(second);
    expect(
      removeTerminalSession({ ...state, selectedTerminalId: second }, second)?.selectedTerminalId,
    ).toBe(state.sessions[3]!.terminalId);
  });

  it('keeps session metadata independent from the global display format', () => {
    let state = createTerminalState();
    for (let index = 0; index < 3; index += 1) state = addTerminalSession(state)!;
    const first = state.sessions[0]!.terminalId;
    const second = state.sessions[1]!.terminalId;
    const selected = selectTerminalSession(state, first);
    expect(selected.selectedTerminalId).toBe(first);
    expect(selectTerminalSession(selected, second).selectedTerminalId).toBe(second);
    expect(state.sessions).toHaveLength(4);
  });

  it('uses one third of the measured detail height for a new bottom terminal', () => {
    expect(createTerminalState(900).bottomHeight).toBe(300);
    expect(createTerminalState(300).bottomHeight).toBe(160);
    expect(createTerminalState(2_000).bottomHeight).toBe(520);
    expect(createTerminalState().bottomHeight).toBe(240);
  });

  it('measures the current workspace when opening from another workspace view', () => {
    const view = document.createElement('div');
    view.className = 'app-content';
    vi.spyOn(view, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1_000, 810));
    document.body.append(view);

    expect(createTerminalState().bottomHeight).toBe(270);

    view.remove();
  });

  it('measures the visible activity or settings content before Command-J enters Diff', () => {
    const view = document.createElement('main');
    view.className = 'activity-view';
    vi.spyOn(view, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1_000, 900));
    document.body.append(view);

    expect(createTerminalState().bottomHeight).toBe(300);

    view.remove();
  });

  it('prefers the History detail pane over the taller workspace container', () => {
    const workspace = document.createElement('div');
    workspace.className = 'app-content';
    vi.spyOn(workspace, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1_000, 900));
    const detail = document.createElement('div');
    detail.className = 'commit-detail-pane';
    vi.spyOn(detail, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 600, 600));
    document.body.append(workspace, detail);

    expect(createTerminalState().bottomHeight).toBe(200);

    workspace.remove();
    detail.remove();
  });

  it('selects newly added sessions', () => {
    let state = createTerminalState();
    const added = addTerminalSession(state)!;
    expect(added.selectedTerminalId).toBe(added.sessions.at(-1)!.terminalId);
  });

  it('resets dock dimensions and terminal split ratios without changing terminal sessions', () => {
    const state = {
      ...createTerminalState(),
      bottomHeight: 380,
      rightWidth: 540,
      splitRatios: { first: 1.5, second: 0.5 },
    };

    expect(resetTerminalDimensions(state)).toEqual({
      ...state,
      bottomHeight: 240,
      rightWidth: 420,
      splitRatios: {},
    });
  });

  it('keeps split ratios attached to sessions while adding, moving, and removing them', () => {
    const state = {
      sessions: [{ terminalId: 'first' }, { terminalId: 'second' }, { terminalId: 'third' }],
      selectedTerminalId: 'first',
      bottomHeight: 240,
      rightWidth: 420,
      splitRatios: { first: 1, second: 1, third: 1 },
    };
    const resized = resizeTerminalSplit(state, 'first', 'second', 75);
    expect(resized.splitRatios).toMatchObject({ first: 1.5, second: 0.5, third: 1 });
    expect(moveTerminalSession(resized, 'third', -1).splitRatios).toEqual(resized.splitRatios);
    expect(removeTerminalSession(resized, 'second')?.splitRatios).toEqual({ first: 1.5, third: 1 });
    expect(addTerminalSession(resized)?.splitRatios).toEqual(resized.splitRatios);
  });

  it('escapes Finder paths and restricts external URLs', () => {
    expect(shellEscapePath("/tmp/it's here")).toBe("'/tmp/it'\"'\"'s here'");
    expect(validExternalUrl('https://example.com/path')).toBe(true);
    expect(validExternalUrl('file:///tmp/no')).toBe(false);
    expect(validExternalUrl('https://user@example.com')).toBe(false);
    expect(validExternalUrl('https://example.com:0')).toBe(false);
    expect(validExternalUrl('https://example.com/a b')).toBe(false);
    expect(validExternalUrl('https://example.com/a\u0085b')).toBe(false);
  });

  it('accepts only bounded absolute Finder paths', () => {
    expect(fileDropInput(['/tmp/a', "/tmp/it's here"])).toBe("'/tmp/a' '/tmp/it'\"'\"'s here'");
    expect(fileDropInput([])).toBeUndefined();
    expect(fileDropInput(Array.from({ length: 33 }, () => '/tmp/a'))).toBeUndefined();
    expect(fileDropInput(['relative'])).toBeUndefined();
    expect(fileDropInput(['/tmp/a\n'])).toBeUndefined();
    expect(fileDropInput(['/tmp/a\u0085'])).toBeUndefined();
  });

  it('keeps stable IDs while reordering and reusing a removed slot', () => {
    let state = createTerminalState();
    state = addTerminalSession(state)!;
    state = addTerminalSession(state)!;
    const removed = state.sessions[1]!;
    state = removeTerminalSession(state, removed.terminalId)!;
    const reordered = moveTerminalSession(state, state.sessions[1]!.terminalId, -1);
    expect(reordered.sessions.map((session) => session.terminalId)).toEqual([
      state.sessions[1]!.terminalId,
      state.sessions[0]!.terminalId,
    ]);
    const added = addTerminalSession(reordered)!;
    expect(added.sessions.at(-1)!.terminalId).not.toBe(removed.terminalId);
  });

  it('splits terminal input at the byte limit without changing its order', () => {
    const input = `${'a'.repeat(TERMINAL_WRITE_CHUNK_BYTES - 1)}😀`;
    const chunks = terminalInputChunks(input);
    const output = new Uint8Array(chunks.reduce((size, chunk) => size + chunk.byteLength, 0));
    let offset = 0;
    for (const chunk of chunks) {
      output.set(chunk, offset);
      offset += chunk.byteLength;
    }

    expect(chunks).toHaveLength(2);
    expect(chunks.every((chunk) => chunk.byteLength <= TERMINAL_WRITE_CHUNK_BYTES)).toBe(true);
    expect(new TextDecoder().decode(output)).toBe(input);
  });
});
