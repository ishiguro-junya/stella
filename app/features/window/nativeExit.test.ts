import { beforeEach, describe, expect, it, vi } from 'vitest';

const { invokeMock, isTauriMock, listenMock } = vi.hoisted(() => ({
  invokeMock: vi.fn<(command: string) => Promise<void>>(),
  isTauriMock: vi.fn<() => boolean>(),
  listenMock: vi.fn<(event: string, handler: () => void) => Promise<() => void>>(),
}));

vi.mock('@tauri-apps/api/core', () => ({ invoke: invokeMock, isTauri: isTauriMock }));
vi.mock('@tauri-apps/api/event', () => ({ listen: listenMock }));

import {
  NATIVE_EXIT_REQUEST_EVENT,
  exitApplication,
  listenForNativeExitRequest,
} from './nativeExit';

beforeEach(() => {
  invokeMock.mockReset();
  isTauriMock.mockReset();
  listenMock.mockReset();
});

describe('native exit contract', () => {
  it('forwards the native exit request only in Tauri', async () => {
    const dispose = vi.fn<() => void>();
    const handler = vi.fn<() => void>();
    let nativeHandler: (() => void) | undefined;
    isTauriMock.mockReturnValue(true);
    listenMock.mockImplementation(async (event, listener) => {
      expect(event).toBe(NATIVE_EXIT_REQUEST_EVENT);
      nativeHandler = listener;
      return dispose;
    });

    const unlisten = await listenForNativeExitRequest(handler);
    nativeHandler?.();
    expect(handler).toHaveBeenCalledOnce();
    unlisten();
    expect(dispose).toHaveBeenCalledOnce();
  });

  it('does not subscribe outside Tauri', async () => {
    isTauriMock.mockReturnValue(false);

    const unlisten = await listenForNativeExitRequest(vi.fn());

    unlisten();
    expect(listenMock).not.toHaveBeenCalled();
  });

  it('requests a native exit after the frontend has stopped terminals', async () => {
    await exitApplication();

    expect(invokeMock).toHaveBeenCalledWith('terminal_exit_application');
  });
});
