export const SHORTCUT_ACTIONS = [
  'diff',
  'history',
  'activity',
  'repositories',
  'settings',
  'repositorySwitcher',
  'branchSwitcher',
  'terminal',
  'historySearch',
  'commit',
  'pull',
  'push',
  'fetch',
  'editFile',
  'imagePreview',
] as const;

export type ShortcutAction = (typeof SHORTCUT_ACTIONS)[number];

export interface ShortcutBinding {
  key: string;
  meta?: boolean;
  ctrl?: boolean;
  alt?: boolean;
  shift?: boolean;
}

export type ShortcutMap = Record<ShortcutAction, ShortcutBinding>;

type UnknownRecord = { readonly [key: string]: unknown };

const shortcutBinding = (key: string): ShortcutBinding => ({ key, meta: true });

export const DEFAULT_SHORTCUTS: ShortcutMap = {
  diff: shortcutBinding('1'),
  history: shortcutBinding('2'),
  activity: shortcutBinding('3'),
  repositories: shortcutBinding('4'),
  settings: shortcutBinding('5'),
  repositorySwitcher: shortcutBinding('R'),
  branchSwitcher: shortcutBinding('B'),
  terminal: shortcutBinding('J'),
  historySearch: shortcutBinding('F'),
  commit: shortcutBinding('ArrowLeft'),
  pull: shortcutBinding('ArrowDown'),
  push: shortcutBinding('ArrowUp'),
  fetch: shortcutBinding('ArrowRight'),
  editFile: shortcutBinding('E'),
  imagePreview: shortcutBinding('P'),
};

const NAMED_KEYS = new Set([
  'Enter',
  'Escape',
  'Tab',
  'Space',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
]);

const RESERVED_SHORTCUTS: readonly ShortcutBinding[] = [
  { key: 'Q', meta: true },
  { key: 'W', meta: true },
  { key: 'H', meta: true },
  { key: 'H', meta: true, alt: true },
  { key: 'M', meta: true },
  { key: 'F', meta: true, ctrl: true },
  { key: 'S', meta: true },
  { key: 'C', meta: true },
  { key: 'G', meta: true },
  { key: 'G', meta: true, shift: true },
  { key: 'Enter', meta: true, shift: true },
  { key: 'X', meta: true },
  { key: 'V', meta: true },
  { key: 'Z', meta: true },
  { key: 'Z', meta: true, shift: true },
  { key: 'A', meta: true },
];

function isShortcutKey(value: unknown): value is string {
  return typeof value === 'string' && (/^[A-Z0-9]$/.test(value) || NAMED_KEYS.has(value));
}

function isUnknownRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeShortcut(value: unknown): ShortcutBinding | undefined {
  if (!isUnknownRecord(value)) return undefined;
  const candidate = value;
  if (!isShortcutKey(candidate.key)) return undefined;
  const shortcut: ShortcutBinding = { key: candidate.key };
  for (const modifier of ['meta', 'ctrl', 'alt', 'shift'] as const) {
    if (candidate[modifier] === true) shortcut[modifier] = true;
    else if (candidate[modifier] !== undefined && candidate[modifier] !== false) return undefined;
  }
  return shortcut.meta || shortcut.ctrl || shortcut.alt ? shortcut : undefined;
}

export function normalizeShortcuts(value: unknown): ShortcutMap {
  const source = isUnknownRecord(value) ? value : undefined;
  const changes: Partial<Record<ShortcutAction, ShortcutBinding>> = {};
  for (const action of SHORTCUT_ACTIONS) {
    const candidate = normalizeShortcut(source?.[action]);
    if (!candidate) continue;
    if (!isReservedShortcut(candidate) && !shortcutsEqual(candidate, DEFAULT_SHORTCUTS[action])) {
      changes[action] = candidate;
    }
  }
  let accepted = new Set(SHORTCUT_ACTIONS.filter((action) => changes[action]));
  for (;;) {
    const protectedDefaults = SHORTCUT_ACTIONS.flatMap((action) =>
      accepted.has(action) ? [] : [DEFAULT_SHORTCUTS[action]],
    );
    const assigned: ShortcutBinding[] = [];
    const next = new Set<ShortcutAction>();
    for (const action of SHORTCUT_ACTIONS) {
      if (!accepted.has(action)) continue;
      const candidate = changes[action];
      if (
        !candidate ||
        protectedDefaults.some((fallback) => shortcutsEqual(fallback, candidate)) ||
        assigned.some((current) => shortcutsEqual(current, candidate))
      )
        continue;
      next.add(action);
      assigned.push(candidate);
    }
    if (next.size === accepted.size) {
      accepted = next;
      break;
    }
    accepted = next;
  }
  const normalized: ShortcutMap = { ...DEFAULT_SHORTCUTS };
  for (const action of accepted) {
    const candidate = changes[action];
    if (candidate) normalized[action] = candidate;
  }
  return normalized;
}

type ShortcutKeyboardEvent = Pick<
  KeyboardEvent,
  'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'
> & { code?: string };

function shortcutKeyFromEvent(event: ShortcutKeyboardEvent): string {
  const code = event.code ?? '';
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  return event.key === ' '
    ? 'Space'
    : event.key.length === 1
      ? event.key.toLocaleUpperCase()
      : event.key;
}

export function shortcutFromKeyboardEvent(
  event: ShortcutKeyboardEvent,
): ShortcutBinding | undefined {
  const rawKey = shortcutKeyFromEvent(event);
  if (!isShortcutKey(rawKey)) return undefined;
  const shortcut: ShortcutBinding = { key: rawKey };
  if (event.metaKey) shortcut.meta = true;
  if (event.ctrlKey) shortcut.ctrl = true;
  if (event.altKey) shortcut.alt = true;
  if (event.shiftKey) shortcut.shift = true;
  return shortcut.meta || shortcut.ctrl || shortcut.alt ? shortcut : undefined;
}

function shortcutsEqual(
  left: ShortcutBinding | undefined,
  right: ShortcutBinding | undefined,
): boolean {
  if (!left || !right) return false;
  return (
    left.key === right.key &&
    Boolean(left.meta) === Boolean(right.meta) &&
    Boolean(left.ctrl) === Boolean(right.ctrl) &&
    Boolean(left.alt) === Boolean(right.alt) &&
    Boolean(left.shift) === Boolean(right.shift)
  );
}

export function shortcutLabel(shortcut: ShortcutBinding): string {
  const key =
    shortcut.key === 'ArrowUp'
      ? '↑'
      : shortcut.key === 'ArrowDown'
        ? '↓'
        : shortcut.key === 'ArrowLeft'
          ? '←'
          : shortcut.key === 'ArrowRight'
            ? '→'
            : shortcut.key === 'Space'
              ? 'Space'
              : shortcut.key;
  return [
    shortcut.ctrl ? '⌃' : undefined,
    shortcut.alt ? '⌥' : undefined,
    shortcut.shift ? '⇧' : undefined,
    shortcut.meta ? '⌘' : undefined,
    key,
  ]
    .filter((part): part is string => Boolean(part))
    .join(' + ');
}

export function shortcutAriaKeyshortcuts(shortcut: ShortcutBinding): string {
  return `${shortcut.ctrl ? 'Control+' : ''}${shortcut.alt ? 'Alt+' : ''}${shortcut.shift ? 'Shift+' : ''}${shortcut.meta ? 'Meta+' : ''}${shortcut.key}`;
}

export function shortcutToNativeAccelerator(shortcut: ShortcutBinding): string | undefined {
  const modifiers = [
    shortcut.meta ? 'Cmd' : undefined,
    shortcut.ctrl ? 'Ctrl' : undefined,
    shortcut.alt ? 'Alt' : undefined,
    shortcut.shift ? 'Shift' : undefined,
  ].filter(Boolean);
  return modifiers.length ? `${modifiers.join('+')}+${shortcut.key}` : undefined;
}

export function shortcutActionForEvent(
  shortcuts: ShortcutMap,
  event: ShortcutKeyboardEvent,
): ShortcutAction | undefined {
  const candidate = shortcutFromKeyboardEvent(event);
  return SHORTCUT_ACTIONS.find((action) => shortcutsEqual(shortcuts[action], candidate));
}

export function duplicateShortcutAction(
  shortcuts: ShortcutMap,
  action: ShortcutAction,
  candidate: ShortcutBinding,
): ShortcutAction | undefined {
  return SHORTCUT_ACTIONS.find(
    (other) => other !== action && shortcutsEqual(shortcuts[other], candidate),
  );
}

export function isReservedShortcut(candidate: ShortcutBinding): boolean {
  return RESERVED_SHORTCUTS.some((reserved) => shortcutsEqual(reserved, candidate));
}
