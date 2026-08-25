import { describe, expect, it } from 'vitest';

import {
  DEFAULT_SHORTCUTS,
  normalizeShortcuts,
  shortcutActionForEvent,
  shortcutFromKeyboardEvent,
  shortcutAriaKeyshortcuts,
  shortcutLabel,
  isReservedShortcut,
} from './shortcuts';

describe('shortcuts', () => {
  it('restores missing, invalid, duplicated, and legacy null bindings to their defaults', () => {
    expect(
      normalizeShortcuts({
        settings: null,
        repositorySwitcher: { key: 'R', meta: true },
        commit: { key: 'bad', meta: true },
      }),
    ).toMatchObject({
      settings: DEFAULT_SHORTCUTS.settings,
      repositorySwitcher: { key: 'R', meta: true },
      commit: DEFAULT_SHORTCUTS.commit,
    });
  });

  it('does not let a partial saved value displace a missing action default', () => {
    expect(normalizeShortcuts({ diff: { key: '2', meta: true } })).toEqual(DEFAULT_SHORTCUTS);
  });

  it('formats and records command arrow shortcuts', () => {
    const shortcut = shortcutFromKeyboardEvent({
      key: 'ArrowUp',
      metaKey: true,
      ctrlKey: false,
      altKey: false,
      shiftKey: false,
    });
    expect(shortcut).toEqual({ key: 'ArrowUp', meta: true });
    if (!shortcut) throw new Error('Command-ArrowUp was not recorded.');
    expect(shortcutLabel(shortcut)).toBe('⌘ + ↑');
    expect(shortcutLabel({ key: 'K', ctrl: true, alt: true })).toBe('⌃ + ⌥ + K');
    expect(shortcutAriaKeyshortcuts(shortcut)).toBe('Meta+ArrowUp');
  });

  it('normalizes the keyboard space key and resolves its configured action', () => {
    const event = {
      key: ' ',
      metaKey: true,
      ctrlKey: false,
      altKey: false,
      shiftKey: false,
    };
    expect(shortcutFromKeyboardEvent(event)).toEqual({ key: 'Space', meta: true });
    expect(
      shortcutActionForEvent(
        { ...DEFAULT_SHORTCUTS, imagePreview: { key: 'Space', meta: true } },
        event,
      ),
    ).toBe('imagePreview');
  });

  it('normalizes macOS Option glyphs from physical key codes and resolves their actions', () => {
    const optionLetter = {
      key: '˚',
      code: 'KeyK',
      metaKey: false,
      ctrlKey: false,
      altKey: true,
      shiftKey: false,
    };
    const optionDigit = { ...optionLetter, key: '¡', code: 'Digit1' };

    expect(shortcutFromKeyboardEvent(optionLetter)).toEqual({ key: 'K', alt: true });
    expect(shortcutFromKeyboardEvent(optionDigit)).toEqual({ key: '1', alt: true });
    expect(
      shortcutActionForEvent(
        { ...DEFAULT_SHORTCUTS, imagePreview: { key: 'K', alt: true } },
        optionLetter,
      ),
    ).toBe('imagePreview');
  });

  it('restores reserved and duplicate stored bindings without retaining legacy null', () => {
    expect(
      normalizeShortcuts({
        settings: null,
        diff: { key: 'S', meta: true },
        history: { key: '1', meta: true },
      }),
    ).toMatchObject({
      settings: DEFAULT_SHORTCUTS.settings,
      diff: DEFAULT_SHORTCUTS.diff,
      history: DEFAULT_SHORTCUTS.history,
    });
  });

  it('keeps a complete valid custom swap', () => {
    expect(
      normalizeShortcuts({
        diff: { key: '2', meta: true },
        history: { key: '1', meta: true },
      }),
    ).toMatchObject({
      diff: { key: '2', meta: true },
      history: { key: '1', meta: true },
    });
  });

  it('settles chained fallbacks and repeated custom bindings without duplicates', () => {
    for (const saved of [
      { diff: { key: '2', meta: true }, history: { key: '4', meta: true } },
      { diff: { key: 'K', meta: true }, history: { key: 'K', meta: true } },
    ]) {
      const restored = normalizeShortcuts(saved);
      const values = Object.values(restored).map((shortcut) => shortcutAriaKeyshortcuts(shortcut));
      expect(new Set(values)).toHaveLength(values.length);
    }
  });

  it('rejects fixed macOS menu shortcuts', () => {
    expect(isReservedShortcut({ key: 'Q', meta: true })).toBe(true);
    expect(isReservedShortcut({ key: 'H', meta: true, alt: true })).toBe(true);
    expect(isReservedShortcut({ key: 'F', meta: true, ctrl: true })).toBe(true);
  });
});
