import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

export const NATIVE_EXIT_REQUEST_EVENT = 'stella://exit-requested';

export async function listenForNativeExitRequest(handler: () => void): Promise<() => void> {
  if (!isTauri()) return () => undefined;
  return listen(NATIVE_EXIT_REQUEST_EVENT, handler);
}

export async function exitApplication(): Promise<void> {
  await invoke('terminal_exit_application');
}
