import { invoke, isTauri } from '@tauri-apps/api/core';

import type { Language } from './i18n';
import { shortcutToNativeAccelerator, type ShortcutBinding } from '../features/settings/shortcuts';

export async function applyNativeLanguage(
  language: Language,
  settingsShortcut: ShortcutBinding,
): Promise<void> {
  if (!isTauri()) return;
  const settingsAccelerator = shortcutToNativeAccelerator(settingsShortcut);
  if (!settingsAccelerator) return;
  await invoke('set_app_language', {
    language,
    settingsAccelerator,
  });
}
