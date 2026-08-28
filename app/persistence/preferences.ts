import type {
  ConventionalCommitInput,
  DiffStyle,
  RepositoryHealthIssue,
  RemoteHealthReason,
} from '../domain/workspace';
import { detectLanguage, isLanguage, type Language } from '../i18n/i18n';
import type { Appearance } from '../theme/appearance';
import {
  isCodeFont,
  isFontSize,
  isUiFont,
  type CodeFont,
  type FontSize,
  type UiFont,
} from '../theme/typography';
import {
  DEFAULT_SHORTCUTS,
  normalizeShortcuts,
  type ShortcutMap,
} from '../features/settings/shortcuts';

const STORAGE_KEY = 'stella.preferences.v1';
const STORAGE_VERSION = 1;
export const LEFT_PANE_MIN_WIDTH = 360;
export const LEFT_PANE_MAX_WIDTH = 600;
export const DIFF_LEFT_PANE_MIN_WIDTH = 300;
export const EDITOR_WRAP_COLUMN_MIN = 40;
export const EDITOR_WRAP_COLUMN_MAX = 400;
export const DEFAULT_EDITOR_WRAP_COLUMN = 120;

export type DiffFileListDisplay = 'nameAndPath' | 'fullPath' | 'tree';
type TerminalPosition = 'bottom' | 'right';
export type TerminalDisplay = 'single' | 'split';
export type TerminalScrollback = 1000 | 5000 | 10000 | 50000;

export interface TerminalPreferences {
  openOnRepositoryOpen: boolean;
  position: TerminalPosition;
  display: TerminalDisplay;
  shell: string;
  startupScript: string;
  scrollback: TerminalScrollback;
}

export interface PersistedTerminalSession {
  terminalId: string;
}

export interface PersistedRepositoryTerminal {
  sessions: PersistedTerminalSession[];
  selectedTerminalId: string;
  bottomHeight: number;
  rightWidth: number;
  splitRatios: Record<string, number>;
}

export interface PaneWidths {
  left: number;
  right: number;
}

export interface PaneWidthPreferences {
  diff: PaneWidths;
  history: { left: number };
  activity: { left: number };
}

export interface CommitDraft {
  plainMessage: string;
  conventional: ConventionalCommitInput;
}

export interface StellaPreferences {
  version: 1;
  appearance: Appearance;
  language: Language;
  fontSize: FontSize;
  uiFont: UiFont;
  codeFont: CodeFont;
  automaticUpdateChecks: boolean;
  diffStyle: DiffStyle;
  imagePreviewLayout: DiffStyle;
  splitStageView: boolean;
  diffFileListDisplay: DiffFileListDisplay;
  branchNamePrefix: string;
  useConventionalCommits: boolean;
  stickyFileHeaders: boolean;
  editorLineWrapping: boolean;
  editorWrapColumn: number;
  shortcuts: ShortcutMap;
  repositoryBasePath?: string;
  lastSelectedRepoPath?: string;
  registeredRepoPaths: string[];
  repositoryNames: Record<string, string>;
  repositoryHealthIssues: Record<string, RepositoryHealthIssue[]>;
  paneWidths: PaneWidthPreferences;
  commitDrafts: Record<string, CommitDraft>;
  terminal: TerminalPreferences;
  repositoryTerminals: Record<string, PersistedRepositoryTerminal>;
}

export const DEFAULT_PREFERENCES: StellaPreferences = {
  version: STORAGE_VERSION,
  appearance: 'system',
  language: 'en',
  fontSize: 100,
  uiFont: 'system',
  codeFont: 'sfMono',
  automaticUpdateChecks: true,
  diffStyle: 'unified',
  imagePreviewLayout: 'split',
  splitStageView: false,
  diffFileListDisplay: 'nameAndPath',
  branchNamePrefix: 'feature/',
  useConventionalCommits: false,
  stickyFileHeaders: false,
  editorLineWrapping: false,
  editorWrapColumn: DEFAULT_EDITOR_WRAP_COLUMN,
  shortcuts: DEFAULT_SHORTCUTS,
  registeredRepoPaths: [],
  repositoryNames: {},
  repositoryHealthIssues: {},
  paneWidths: {
    diff: { left: 360, right: 336 },
    history: { left: 472 },
    activity: { left: 590 },
  },
  commitDrafts: {},
  terminal: {
    openOnRepositoryOpen: true,
    position: 'bottom',
    display: 'split',
    shell: '',
    startupScript: '',
    scrollback: 10000,
  },
  repositoryTerminals: {},
};

function isAppearance(value: unknown): value is Appearance {
  return value === 'system' || value === 'light' || value === 'dark';
}

function isDiffStyle(value: unknown): value is DiffStyle {
  return value === 'unified' || value === 'split';
}

function isDiffFileListDisplay(value: unknown): value is DiffFileListDisplay {
  return value === 'nameAndPath' || value === 'fullPath' || value === 'tree';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function conventionalCommitDraft(value: unknown): ConventionalCommitInput | undefined {
  if (
    !isRecord(value) ||
    typeof value.type !== 'string' ||
    typeof value.breaking !== 'boolean' ||
    typeof value.description !== 'string'
  ) {
    return undefined;
  }
  if (value.scope !== undefined && typeof value.scope !== 'string') return undefined;
  if (value.body !== undefined && typeof value.body !== 'string') return undefined;
  if (value.footer !== undefined && typeof value.footer !== 'string') return undefined;
  return {
    type: value.type,
    breaking: value.breaking,
    description: value.description,
    ...(typeof value.scope === 'string' ? { scope: value.scope } : {}),
    ...(typeof value.body === 'string' ? { body: value.body } : {}),
    ...(typeof value.footer === 'string' ? { footer: value.footer } : {}),
  };
}

function emptyConventionalCommitDraft(): ConventionalCommitInput {
  return { type: 'feat', scope: '', breaking: false, description: '', body: '', footer: '' };
}

function commitDraft(value: unknown): CommitDraft | undefined {
  const legacyDraft = conventionalCommitDraft(value);
  if (legacyDraft) return { plainMessage: '', conventional: legacyDraft };
  if (!isRecord(value)) return undefined;
  const conventional = conventionalCommitDraft(value.conventional);
  const plainMessage = typeof value.plainMessage === 'string' ? value.plainMessage : undefined;
  if (!conventional && plainMessage === undefined) return undefined;
  return {
    plainMessage: plainMessage ?? '',
    conventional: conventional ?? emptyConventionalCommitDraft(),
  };
}

function commitDraftRecord(value: unknown): Record<string, CommitDraft> {
  if (!isRecord(value)) return {};
  const drafts: Record<string, CommitDraft> = {};
  for (const [key, candidate] of Object.entries(value)) {
    const draft = commitDraft(candidate);
    if (draft) drafts[key] = draft;
  }
  return drafts;
}

function stringArray(value: unknown, limit?: number): string[] {
  const strings = Array.isArray(value)
    ? [...new Set(value.filter((entry): entry is string => typeof entry === 'string'))]
    : [];
  return limit === undefined ? strings : strings.slice(0, limit);
}

function repositoryNameRecord(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {};
  return Object.fromEntries(
    Object.entries(value).flatMap(([path, name]) => {
      if (typeof name !== 'string' || !name.trim()) return [];
      return [[path, name.trim()]];
    }),
  );
}

function repositoryHealthIssueRecord(value: unknown): Record<string, RepositoryHealthIssue[]> {
  if (!isRecord(value)) return {};
  const output: Record<string, RepositoryHealthIssue[]> = {};
  for (const [path, candidates] of Object.entries(value)) {
    if (!Array.isArray(candidates)) continue;
    const issues = candidates.flatMap((candidate): RepositoryHealthIssue[] => {
      if (!isRecord(candidate) || candidate.kind !== 'remote') return [];
      if (
        candidate.reason !== 'unavailable' &&
        candidate.reason !== 'authentication' &&
        candidate.reason !== 'network'
      )
        return [];
      if (typeof candidate.remote !== 'string' || !candidate.remote.trim()) return [];
      return [
        {
          kind: 'remote',
          reason: candidate.reason,
          remote: candidate.remote,
          ...(typeof candidate.failedAt === 'string' ? { failedAt: candidate.failedAt } : {}),
        },
      ];
    });
    if (issues.length) output[path] = issues;
  }
  return output;
}

function boundedWidth(value: unknown, fallback: number, min = 180, max = 520): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(max, Math.max(min, value))
    : fallback;
}

function isTerminalPosition(value: unknown): value is TerminalPosition {
  return value === 'bottom' || value === 'right';
}

function isTerminalDisplay(value: unknown): value is TerminalDisplay {
  return value === 'single' || value === 'split';
}

export function isTerminalScrollback(value: unknown): value is TerminalScrollback {
  return value === 1000 || value === 5000 || value === 10000 || value === 50000;
}

function terminalPreferences(value: unknown): TerminalPreferences {
  const source = isRecord(value) ? value : {};
  const shell =
    typeof source.shell === 'string' && source.shell.startsWith('/') ? source.shell : '';
  return {
    openOnRepositoryOpen:
      typeof source.openOnRepositoryOpen === 'boolean'
        ? source.openOnRepositoryOpen
        : DEFAULT_PREFERENCES.terminal.openOnRepositoryOpen,
    position: isTerminalPosition(source.position)
      ? source.position
      : DEFAULT_PREFERENCES.terminal.position,
    display: isTerminalDisplay(source.display)
      ? source.display
      : source.display === 'tabs'
        ? 'single'
        : DEFAULT_PREFERENCES.terminal.display,
    shell,
    startupScript: typeof source.startupScript === 'string' ? source.startupScript : '',
    scrollback: isTerminalScrollback(source.scrollback)
      ? source.scrollback
      : DEFAULT_PREFERENCES.terminal.scrollback,
  };
}

function repositoryTerminalRecord(value: unknown): Record<string, PersistedRepositoryTerminal> {
  if (!isRecord(value)) return {};
  const terminalIds = new Set<string>();
  return Object.fromEntries(
    Object.entries(value).flatMap(([path, candidate]) => {
      if (!path.startsWith('/') || !isRecord(candidate) || !Array.isArray(candidate.sessions))
        return [];
      const repositoryTerminalIds = new Set<string>();
      const sessions = candidate.sessions.flatMap((session): PersistedTerminalSession[] => {
        if (
          !isRecord(session) ||
          typeof session.terminalId !== 'string' ||
          !session.terminalId.trim()
        )
          return [];
        if (
          terminalIds.has(session.terminalId) ||
          repositoryTerminalIds.has(session.terminalId) ||
          repositoryTerminalIds.size >= 8
        )
          return [];
        terminalIds.add(session.terminalId);
        repositoryTerminalIds.add(session.terminalId);
        return [{ terminalId: session.terminalId }];
      });
      if (!sessions.length) return [];
      const selectedTerminalId =
        typeof candidate.selectedTerminalId === 'string' &&
        sessions.some((session) => session.terminalId === candidate.selectedTerminalId)
          ? candidate.selectedTerminalId
          : sessions[0]!.terminalId;
      const candidateSplitRatios = candidate.splitRatios;
      const splitRatios = isRecord(candidateSplitRatios)
        ? Object.fromEntries(
            sessions.flatMap(({ terminalId }) => {
              const ratio = candidateSplitRatios[terminalId];
              return typeof ratio === 'number' && Number.isFinite(ratio) && ratio > 0
                ? [[terminalId, ratio]]
                : [];
            }),
          )
        : {};
      return [
        [
          path,
          {
            sessions,
            selectedTerminalId,
            bottomHeight: boundedWidth(candidate.bottomHeight, 240, 160, 520),
            rightWidth: boundedWidth(candidate.rightWidth, 420, 320, 640),
            splitRatios,
          },
        ],
      ];
    }),
  );
}

export function normalizeEditorWrapColumn(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(EDITOR_WRAP_COLUMN_MAX, Math.max(EDITOR_WRAP_COLUMN_MIN, Math.round(value)))
    : DEFAULT_EDITOR_WRAP_COLUMN;
}

export function readPreferences(): StellaPreferences {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PREFERENCES, language: detectLanguage() };
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || parsed.version !== STORAGE_VERSION) {
      return DEFAULT_PREFERENCES;
    }
    const value = parsed;
    const paneWidths = isRecord(value.paneWidths) ? value.paneWidths : {};
    const diffPaneWidths = isRecord(paneWidths.diff) ? paneWidths.diff : {};
    const historyPaneWidths = isRecord(paneWidths.history) ? paneWidths.history : {};
    const activityPaneWidths = isRecord(paneWidths.activity) ? paneWidths.activity : {};
    const registeredRepoPaths = stringArray(value.registeredRepoPaths ?? value.recentRepoPaths);
    const sharedLeftPaneWidth = [
      paneWidths.left,
      diffPaneWidths.left,
      historyPaneWidths.left,
      activityPaneWidths.left,
    ].find((width) => typeof width === 'number' && Number.isFinite(width));
    return {
      version: STORAGE_VERSION,
      appearance: isAppearance(value.appearance)
        ? value.appearance
        : DEFAULT_PREFERENCES.appearance,
      language: isLanguage(value.language) ? value.language : detectLanguage(),
      fontSize: isFontSize(value.fontSize) ? value.fontSize : DEFAULT_PREFERENCES.fontSize,
      uiFont: isUiFont(value.uiFont) ? value.uiFont : DEFAULT_PREFERENCES.uiFont,
      codeFont: isCodeFont(value.codeFont) ? value.codeFont : DEFAULT_PREFERENCES.codeFont,
      automaticUpdateChecks:
        typeof value.automaticUpdateChecks === 'boolean'
          ? value.automaticUpdateChecks
          : DEFAULT_PREFERENCES.automaticUpdateChecks,
      diffStyle: isDiffStyle(value.diffStyle) ? value.diffStyle : DEFAULT_PREFERENCES.diffStyle,
      imagePreviewLayout: isDiffStyle(value.imagePreviewLayout)
        ? value.imagePreviewLayout
        : DEFAULT_PREFERENCES.imagePreviewLayout,
      splitStageView:
        typeof value.splitStageView === 'boolean'
          ? value.splitStageView
          : DEFAULT_PREFERENCES.splitStageView,
      diffFileListDisplay: isDiffFileListDisplay(value.diffFileListDisplay)
        ? value.diffFileListDisplay
        : DEFAULT_PREFERENCES.diffFileListDisplay,
      branchNamePrefix:
        typeof value.branchNamePrefix === 'string'
          ? value.branchNamePrefix
          : DEFAULT_PREFERENCES.branchNamePrefix,
      useConventionalCommits:
        typeof value.useConventionalCommits === 'boolean'
          ? value.useConventionalCommits
          : DEFAULT_PREFERENCES.useConventionalCommits,
      stickyFileHeaders:
        typeof value.stickyFileHeaders === 'boolean'
          ? value.stickyFileHeaders
          : DEFAULT_PREFERENCES.stickyFileHeaders,
      editorLineWrapping:
        typeof value.editorLineWrapping === 'boolean'
          ? value.editorLineWrapping
          : DEFAULT_PREFERENCES.editorLineWrapping,
      editorWrapColumn: normalizeEditorWrapColumn(value.editorWrapColumn),
      shortcuts: normalizeShortcuts(value.shortcuts),
      ...(typeof value.repositoryBasePath === 'string' && value.repositoryBasePath.startsWith('/')
        ? { repositoryBasePath: value.repositoryBasePath }
        : {}),
      ...(typeof value.lastSelectedRepoPath === 'string' &&
      registeredRepoPaths.includes(value.lastSelectedRepoPath)
        ? { lastSelectedRepoPath: value.lastSelectedRepoPath }
        : {}),
      registeredRepoPaths,
      repositoryNames: repositoryNameRecord(value.repositoryNames),
      repositoryHealthIssues: repositoryHealthIssueRecord(value.repositoryHealthIssues),
      paneWidths: {
        diff: {
          left: boundedWidth(
            diffPaneWidths.left ?? sharedLeftPaneWidth,
            DEFAULT_PREFERENCES.paneWidths.diff.left,
            diffPaneWidths.left === undefined ? LEFT_PANE_MIN_WIDTH : DIFF_LEFT_PANE_MIN_WIDTH,
            LEFT_PANE_MAX_WIDTH,
          ),
          right: boundedWidth(
            diffPaneWidths.right ?? paneWidths.right,
            DEFAULT_PREFERENCES.paneWidths.diff.right,
          ),
        },
        history: {
          left: boundedWidth(
            historyPaneWidths.left ?? sharedLeftPaneWidth,
            DEFAULT_PREFERENCES.paneWidths.history.left,
            LEFT_PANE_MIN_WIDTH,
            LEFT_PANE_MAX_WIDTH,
          ),
        },
        activity: {
          left: boundedWidth(
            activityPaneWidths.left ?? sharedLeftPaneWidth,
            DEFAULT_PREFERENCES.paneWidths.activity.left,
            LEFT_PANE_MIN_WIDTH,
            LEFT_PANE_MAX_WIDTH,
          ),
        },
      },
      commitDrafts: commitDraftRecord(value.commitDrafts),
      terminal: terminalPreferences(value.terminal),
      repositoryTerminals: repositoryTerminalRecord(value.repositoryTerminals),
    };
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

export function writePreferences(preferences: StellaPreferences): void {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ ...preferences, terminal: terminalPreferences(preferences.terminal) }),
    );
  } catch {
    // `localStorage`が満杯または利用不能でもGit操作は妨げない。
  }
}

export function updatePreferences(
  update: (current: StellaPreferences) => StellaPreferences,
): StellaPreferences {
  const next = update(readPreferences());
  writePreferences(next);
  return next;
}

export function setDevelopmentRepositories(paths: readonly string[]): StellaPreferences {
  return updatePreferences((current) => ({
    ...current,
    registeredRepoPaths: [...new Set(paths)],
  }));
}

export function rememberRepositoryPath(path: string, name?: string): StellaPreferences {
  return updatePreferences((current) => ({
    ...current,
    registeredRepoPaths: [
      path,
      ...current.registeredRepoPaths.filter((candidate) => candidate !== path),
    ],
    repositoryNames: name?.trim()
      ? { ...current.repositoryNames, [path]: name.trim() }
      : current.repositoryNames,
  }));
}

export function replaceRepositoryPath(oldPath: string, newPath: string): StellaPreferences {
  return updatePreferences((current) => {
    if (oldPath !== newPath && current.registeredRepoPaths.includes(newPath)) return current;
    const repositoryNames = { ...current.repositoryNames };
    const repositoryHealthIssues = { ...current.repositoryHealthIssues };
    const commitDrafts = { ...current.commitDrafts };
    const repositoryTerminals = { ...current.repositoryTerminals };
    if (repositoryNames[oldPath] !== undefined) {
      repositoryNames[newPath] = repositoryNames[oldPath];
      delete repositoryNames[oldPath];
    }
    if (repositoryHealthIssues[oldPath] !== undefined) {
      repositoryHealthIssues[newPath] = repositoryHealthIssues[oldPath];
      delete repositoryHealthIssues[oldPath];
    }
    if (commitDrafts[oldPath] !== undefined) {
      commitDrafts[newPath] = commitDrafts[oldPath];
      delete commitDrafts[oldPath];
    }
    if (repositoryTerminals[oldPath] !== undefined) {
      repositoryTerminals[newPath] = repositoryTerminals[oldPath];
      delete repositoryTerminals[oldPath];
    }
    return {
      ...current,
      registeredRepoPaths: current.registeredRepoPaths.map((path) =>
        path === oldPath ? newPath : path,
      ),
      ...(current.lastSelectedRepoPath === oldPath ? { lastSelectedRepoPath: newPath } : {}),
      repositoryNames,
      repositoryHealthIssues,
      commitDrafts,
      repositoryTerminals,
    };
  });
}

export function forgetRepositoryPath(path: string): StellaPreferences {
  return updatePreferences((current) => {
    const repositoryNames = { ...current.repositoryNames };
    const repositoryHealthIssues = { ...current.repositoryHealthIssues };
    const commitDrafts = { ...current.commitDrafts };
    const repositoryTerminals = { ...current.repositoryTerminals };
    delete repositoryNames[path];
    delete repositoryHealthIssues[path];
    delete commitDrafts[path];
    delete repositoryTerminals[path];
    const preferences: StellaPreferences = {
      ...current,
      registeredRepoPaths: current.registeredRepoPaths.filter((candidate) => candidate !== path),
      repositoryNames,
      repositoryHealthIssues,
      commitDrafts,
      repositoryTerminals,
    };
    if (preferences.lastSelectedRepoPath === path) delete preferences.lastSelectedRepoPath;
    return preferences;
  });
}

export function recordRemoteHealthIssue(
  path: string,
  remote: string,
  reason: RemoteHealthReason,
): StellaPreferences {
  return updatePreferences((current) => ({
    ...current,
    repositoryHealthIssues: {
      ...current.repositoryHealthIssues,
      [path]: [
        ...(current.repositoryHealthIssues[path] ?? []).filter(
          (issue) => issue.kind !== 'remote' || issue.remote !== remote,
        ),
        { kind: 'remote', reason, remote, failedAt: new Date().toISOString() },
      ],
    },
  }));
}

export function clearRemoteHealthIssue(path: string, remote: string): StellaPreferences {
  return updatePreferences((current) => {
    const repositoryHealthIssues = { ...current.repositoryHealthIssues };
    const remaining = (repositoryHealthIssues[path] ?? []).filter(
      (issue) => issue.kind !== 'remote' || issue.remote !== remote,
    );
    if (remaining.length) repositoryHealthIssues[path] = remaining;
    else delete repositoryHealthIssues[path];
    return { ...current, repositoryHealthIssues };
  });
}
