/* oxlint-disable jsx-a11y/no-noninteractive-tabindex, jsx-a11y/prefer-tag-over-role -- 設定カテゴリと共通Dialogは既存のARIA契約でキーボード操作とフォーカス復帰を提供する。 */
import {
  Code2,
  FileDiff,
  GitBranch,
  Keyboard,
  Palette,
  Settings as SettingsIcon,
  ShieldCheck,
  SquareTerminal,
} from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';

import { Button } from '../../ui/Button';
import { Dialog, DialogBody, DialogFooter, DialogHeader } from '../../ui/Dialog';
import { DirectoryInput } from '../../ui/DirectoryInput';
import { Input } from '../../ui/Input';
import { LoadingIndicator } from '../../ui/LoadingIndicator';
import type { ToolchainMode, ToolchainStatus } from '../../adapters/toolchainAdapter';
import { isAbsoluteLocalPath } from '../../domain/repositoryLocation';
import type { DiffStyle } from '../../domain/workspace';
import { useI18n, type Language } from '../../i18n/i18n';
import type { MessageKey } from '../../i18n/messages';
import {
  EDITOR_WRAP_COLUMN_MAX,
  EDITOR_WRAP_COLUMN_MIN,
  isTerminalScrollback,
  normalizeEditorWrapColumn,
  type DiffFileListDisplay,
  type TerminalPreferences,
} from '../../persistence/preferences';
import { APPEARANCE_OPTIONS, type Appearance } from '../../theme/appearance';
import {
  CODE_FONT_OPTIONS,
  FONT_SIZE_OPTIONS,
  UI_FONT_OPTIONS,
  isCodeFont,
  isFontSize,
  isUiFont,
  type CodeFont,
  type FontSize,
  type UiFont,
} from '../../theme/typography';
import { SelectControl } from '../../ui/SelectControl';
import { Tooltip } from '../../ui/Tooltip';
import {
  DEFAULT_SHORTCUTS,
  SHORTCUT_ACTIONS,
  duplicateShortcutAction,
  isReservedShortcut,
  shortcutFromKeyboardEvent,
  shortcutLabel,
  type ShortcutAction,
  type ShortcutMap,
} from './shortcuts';

const NOOP_SHORTCUTS_CHANGE = (): void => undefined;

const SHORTCUT_MESSAGE_KEYS: Record<ShortcutAction, MessageKey> = {
  diff: 'shortcutDiff',
  history: 'shortcutHistory',
  activity: 'shortcutActivity',
  repositories: 'shortcutRepositories',
  settings: 'shortcutSettings',
  repositorySwitcher: 'shortcutRepositorySwitcher',
  branchSwitcher: 'shortcutBranchSwitcher',
  terminal: 'shortcutTerminal',
  historySearch: 'shortcutHistorySearch',
  commit: 'shortcutCommit',
  pull: 'shortcutPull',
  push: 'shortcutPush',
  fetch: 'shortcutFetch',
  editFile: 'shortcutEditFile',
  imagePreview: 'shortcutImagePreview',
};

export interface SettingsViewProps {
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
  repositoryBasePath: string;
  repositoryAccessNeedsAttention: boolean;
  useConventionalCommits: boolean;
  stickyFileHeaders: boolean;
  editorLineWrapping: boolean;
  editorWrapColumn: number;
  shortcuts?: ShortcutMap;
  terminal: TerminalPreferences;
  toolchainStatus?: ToolchainStatus;
  toolchainBusy?: boolean;
  onAppearanceChange: (appearance: Appearance) => void;
  onLanguageChange: (language: Language) => void;
  onFontSizeChange: (fontSize: FontSize) => void;
  onUiFontChange: (font: UiFont) => void;
  onCodeFontChange: (font: CodeFont) => void;
  onAutomaticUpdateChecksChange: (enabled: boolean) => void;
  onDiffStyleChange: (style: DiffStyle) => void;
  onImagePreviewLayoutChange: (style: DiffStyle) => void;
  onSplitStageViewChange: (split: boolean) => void;
  onDiffFileListDisplayChange: (display: DiffFileListDisplay) => void;
  onBranchNamePrefixChange: (prefix: string) => void;
  onRepositoryBasePathChange: (path: string) => void;
  onChooseRepositoryBasePath: () => void;
  onOpenFilesAndFoldersSettings: () => void;
  onUseConventionalCommitsChange: (enabled: boolean) => void;
  onStickyFileHeadersChange: (sticky: boolean) => void;
  onEditorLineWrappingChange: (enabled: boolean) => void;
  onEditorWrapColumnChange: (column: number) => void;
  onShortcutsChange?: (shortcuts: ShortcutMap) => void;
  onTerminalChange: (terminal: TerminalPreferences) => void;
  onResetPaneWidths: () => void;
  onIgnorePatternsChange: (patterns: string) => void;
  onToolchainModeChange: (mode: ToolchainMode) => void;
  onResetAllSettings: () => Promise<void>;
}

type SettingsCategory =
  | 'general'
  | 'shortcuts'
  | 'permissions'
  | 'appearance'
  | 'diff'
  | 'editor'
  | 'terminal'
  | 'git';

function isLanguage(value: string): value is Language {
  return value === 'ja' || value === 'en';
}

function isAppearance(value: string): value is Appearance {
  return value === 'system' || value === 'light' || value === 'dark';
}

function isDiffStyle(value: string): value is DiffStyle {
  return value === 'unified' || value === 'split';
}

function isDiffFileListDisplay(value: string): value is DiffFileListDisplay {
  return value === 'nameAndPath' || value === 'fullPath' || value === 'tree';
}

function isToolchainMode(value: string): value is ToolchainMode {
  return value === 'bundled' || value === 'system';
}

export function SettingsView({
  appearance,
  language,
  fontSize,
  uiFont,
  codeFont,
  automaticUpdateChecks,
  diffStyle,
  imagePreviewLayout,
  splitStageView,
  diffFileListDisplay,
  branchNamePrefix,
  repositoryBasePath,
  repositoryAccessNeedsAttention,
  useConventionalCommits,
  stickyFileHeaders,
  editorLineWrapping,
  editorWrapColumn,
  shortcuts = DEFAULT_SHORTCUTS,
  terminal,
  toolchainStatus,
  toolchainBusy = false,
  onAppearanceChange,
  onLanguageChange,
  onFontSizeChange,
  onUiFontChange,
  onCodeFontChange,
  onAutomaticUpdateChecksChange,
  onDiffStyleChange,
  onImagePreviewLayoutChange,
  onSplitStageViewChange,
  onDiffFileListDisplayChange,
  onBranchNamePrefixChange,
  onRepositoryBasePathChange,
  onChooseRepositoryBasePath,
  onOpenFilesAndFoldersSettings,
  onUseConventionalCommitsChange,
  onStickyFileHeadersChange,
  onEditorLineWrappingChange,
  onEditorWrapColumnChange,
  onShortcutsChange = NOOP_SHORTCUTS_CHANGE,
  onTerminalChange,
  onResetPaneWidths,
  onIgnorePatternsChange,
  onToolchainModeChange,
  onResetAllSettings,
}: SettingsViewProps) {
  const { t } = useI18n();
  const categoryButtonRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [category, setCategory] = useState<SettingsCategory>('general');
  const [wrapColumnDraft, setWrapColumnDraft] = useState(String(editorWrapColumn));
  const [terminalShellDraft, setTerminalShellDraft] = useState(terminal.shell);
  const [terminalShellError, setTerminalShellError] = useState(false);
  const [repositoryBasePathDraft, setRepositoryBasePathDraft] = useState(repositoryBasePath);
  const [repositoryBasePathError, setRepositoryBasePathError] = useState(false);
  const [ignorePatternsDraft, setIgnorePatternsDraft] = useState(
    toolchainStatus?.ignorePatterns ?? '',
  );
  const [resetDialogOpen, setResetDialogOpen] = useState(false);
  const [resetting, setResetting] = useState(false);
  const categories = [
    { id: 'general', label: t('settingsCategoryGeneral'), Icon: SettingsIcon },
    { id: 'permissions', label: t('settingsCategoryPermissions'), Icon: ShieldCheck },
    { id: 'appearance', label: t('settingsCategoryAppearance'), Icon: Palette },
    { id: 'diff', label: t('settingsCategoryDiff'), Icon: FileDiff },
    { id: 'editor', label: t('settingsCategoryEditor'), Icon: Code2 },
    { id: 'terminal', label: t('settingsCategoryTerminal'), Icon: SquareTerminal },
    { id: 'git', label: t('settingsCategoryGit'), Icon: GitBranch },
    { id: 'shortcuts', label: t('settingsCategoryShortcuts'), Icon: Keyboard },
  ] as const;
  const toolchainModeLabel = (mode: ToolchainMode): string =>
    t(mode === 'bundled' ? 'toolchainBundled' : 'toolchainSystem');

  useEffect(() => categoryButtonRefs.current[0]?.focus(), []);
  useEffect(() => setWrapColumnDraft(String(editorWrapColumn)), [editorWrapColumn]);
  useEffect(() => {
    setTerminalShellDraft(terminal.shell);
    setTerminalShellError(false);
  }, [terminal.shell]);
  useEffect(() => {
    setRepositoryBasePathDraft(repositoryBasePath);
    setRepositoryBasePathError(false);
  }, [repositoryBasePath]);
  useEffect(() => {
    if (toolchainStatus) setIgnorePatternsDraft(toolchainStatus.ignorePatterns);
  }, [toolchainStatus]);

  const commitWrapColumn = (): void => {
    const value = wrapColumnDraft.trim()
      ? normalizeEditorWrapColumn(Number(wrapColumnDraft))
      : editorWrapColumn;
    setWrapColumnDraft(String(value));
    onEditorWrapColumnChange(value);
  };

  const commitTerminalShell = (draft = terminalShellDraft): void => {
    const shell = draft.trim();
    if (!shell) {
      setTerminalShellDraft('');
      setTerminalShellError(false);
      onTerminalChange({ ...terminal, shell: '' });
      return;
    }
    if (!isAbsoluteLocalPath(shell)) {
      setTerminalShellError(true);
      return;
    }
    setTerminalShellDraft(shell);
    setTerminalShellError(false);
    onTerminalChange({ ...terminal, shell });
  };

  const commitRepositoryBasePath = (draft = repositoryBasePathDraft): void => {
    const path = draft.trim();
    if (!isAbsoluteLocalPath(path)) {
      setRepositoryBasePathError(true);
      return;
    }
    setRepositoryBasePathDraft(path);
    setRepositoryBasePathError(false);
    onRepositoryBasePathChange(path);
  };

  const commitIgnorePatterns = (draft = ignorePatternsDraft): void => {
    if (!toolchainStatus || draft === toolchainStatus.ignorePatterns) return;
    onIgnorePatternsChange(draft);
  };

  const moveCategory = (event: KeyboardEvent<HTMLButtonElement>, nextIndex: number): void => {
    const next = categories[nextIndex];
    if (!next) return;
    event.preventDefault();
    event.currentTarget
      .closest('.settings-category-navigation')
      ?.classList.add('is-keyboard-navigating');
    setCategory(next.id);
    categoryButtonRefs.current[nextIndex]?.focus();
  };

  return (
    <main className="settings-view" aria-labelledby="settings-title">
      <div className="settings-content">
        <aside className="settings-sidebar">
          <div className="settings-sidebar-body">
            <h1 id="settings-title">{t('settingsTitle')}</h1>
            <nav
              className="settings-category-navigation"
              aria-label={t('settingsCategories')}
              onPointerMove={(event) =>
                event.currentTarget.classList.remove('is-keyboard-navigating')
              }
            >
              {categories.map(({ id, label, Icon }, index) => (
                <Button
                  ref={(node) => {
                    categoryButtonRefs.current[index] = node;
                  }}
                  key={id}
                  type="button"
                  className="settings-category-button"
                  data-settings-category={id}
                  aria-controls={`settings-category-${id}`}
                  aria-current={category === id ? 'page' : undefined}
                  onClick={(event) => {
                    event.currentTarget.focus();
                    setCategory(id);
                  }}
                  onKeyDown={(event) => {
                    if (event.metaKey || event.ctrlKey || event.altKey) return;
                    if (event.key === 'ArrowDown')
                      moveCategory(event, Math.min(index + 1, categories.length - 1));
                    else if (event.key === 'ArrowUp') moveCategory(event, Math.max(index - 1, 0));
                    else if (event.key === 'Home') moveCategory(event, 0);
                    else if (event.key === 'End') moveCategory(event, categories.length - 1);
                  }}
                >
                  <Icon aria-hidden="true" focusable="false" />
                  <span>{label}</span>
                </Button>
              ))}
            </nav>
          </div>
        </aside>

        <div className="settings-detail">
          <section
            id="settings-category-general"
            className="settings-category-panel"
            aria-labelledby="settings-category-general-title"
            hidden={category !== 'general'}
          >
            <h2 id="settings-category-general-title" className="settings-category-heading">
              {t('settingsCategoryGeneral')}
            </h2>
            <div className="settings-panel">
              <section className="settings-row" aria-labelledby="language-title">
                <div className="settings-row-copy">
                  <h3 id="language-title">{t('languageTitle')}</h3>
                  <p id="language-description">{t('languageDescription')}</p>
                </div>
                <SelectControl
                  className="settings-select"
                  name="language"
                  value={language}
                  aria-labelledby="language-title"
                  aria-describedby="language-description"
                  onChange={(event) => {
                    const value = event.currentTarget.value;
                    if (isLanguage(value)) onLanguageChange(value);
                  }}
                >
                  {(['ja', 'en'] as const).map((option) => (
                    <option key={option} value={option}>
                      {t(option === 'ja' ? 'languageJapanese' : 'languageEnglish')}
                    </option>
                  ))}
                </SelectControl>
              </section>

              <section className="settings-row" aria-labelledby="automatic-update-checks-title">
                <div className="settings-row-copy">
                  <h3 id="automatic-update-checks-title">{t('automaticUpdateChecksTitle')}</h3>
                  <p id="automatic-update-checks-description">
                    {t('automaticUpdateChecksDescription')}
                  </p>
                </div>
                <SelectControl
                  className="settings-select"
                  name="automatic-update-checks"
                  value={automaticUpdateChecks ? 'enabled' : 'disabled'}
                  aria-labelledby="automatic-update-checks-title"
                  aria-describedby="automatic-update-checks-description"
                  onChange={(event) =>
                    onAutomaticUpdateChecksChange(event.currentTarget.value === 'enabled')
                  }
                >
                  <option value="enabled">{t('automaticUpdateChecksEnabled')}</option>
                  <option value="disabled">{t('automaticUpdateChecksDisabled')}</option>
                </SelectControl>
              </section>
              <section
                className="settings-row settings-danger-row"
                aria-labelledby="reset-all-settings-title"
              >
                <div className="settings-row-copy">
                  <h3 id="reset-all-settings-title">{t('resetAllSettingsTitle')}</h3>
                  <p id="reset-all-settings-description">{t('resetAllSettingsDescription')}</p>
                </div>
                <Button
                  type="button"
                  variant="dangerQuiet"
                  aria-describedby="reset-all-settings-description"
                  disabled={toolchainBusy}
                  onClick={() => {
                    if (!toolchainBusy) setResetDialogOpen(true);
                  }}
                >
                  {t('resetAllSettings')}
                </Button>
              </section>
            </div>
          </section>

          <section
            id="settings-category-permissions"
            className="settings-category-panel"
            aria-labelledby="settings-category-permissions-title"
            hidden={category !== 'permissions'}
          >
            <h2 id="settings-category-permissions-title" className="settings-category-heading">
              {t('settingsCategoryPermissions')}
            </h2>
            <div className="settings-panel">
              <section
                className="settings-row settings-wide-row settings-permission-row"
                aria-labelledby="repository-base-path-title"
              >
                <div className="settings-row-copy">
                  <h3 id="repository-base-path-title">{t('repositoryBasePathTitle')}</h3>
                  <p id="repository-base-path-description">{t('repositoryBasePathDescription')}</p>
                  {repositoryAccessNeedsAttention ? (
                    <p
                      id="files-and-folders-warning"
                      className="settings-permission-warning"
                      role="alert"
                    >
                      {t('filesAndFoldersPermissionNeedsAttention')}
                    </p>
                  ) : null}
                </div>
                <div className="settings-path-control">
                  <DirectoryInput
                    className="settings-path-input"
                    name="repository-base-path"
                    value={repositoryBasePathDraft}
                    aria-labelledby="repository-base-path-title"
                    aria-describedby={
                      repositoryBasePathError
                        ? 'repository-base-path-description repository-base-path-error'
                        : 'repository-base-path-description'
                    }
                    aria-invalid={repositoryBasePathError || undefined}
                    autoComplete="off"
                    pickerLabel={t('chooseRepositoryBasePath')}
                    onPick={onChooseRepositoryBasePath}
                    onChange={(event) => {
                      setRepositoryBasePathDraft(event.currentTarget.value);
                      setRepositoryBasePathError(false);
                    }}
                    onBlur={(event) => commitRepositoryBasePath(event.currentTarget.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') event.currentTarget.blur();
                    }}
                  />
                  {repositoryBasePathError ? (
                    <small id="repository-base-path-error" className="field-error" role="alert">
                      {t('invalidRepositoryPath')}
                    </small>
                  ) : null}
                </div>
                <div className="settings-permission-actions">
                  <Button
                    type="button"
                    aria-describedby={`repository-base-path-description${
                      repositoryAccessNeedsAttention ? ' files-and-folders-warning' : ''
                    }`}
                    onClick={onOpenFilesAndFoldersSettings}
                  >
                    {t('checkSystemSettings')}
                  </Button>
                </div>
              </section>
            </div>
          </section>

          <section
            id="settings-category-appearance"
            className="settings-category-panel"
            aria-labelledby="settings-category-appearance-title"
            hidden={category !== 'appearance'}
          >
            <h2 id="settings-category-appearance-title" className="settings-category-heading">
              {t('settingsCategoryAppearance')}
            </h2>
            <div className="settings-panel">
              <section className="settings-row" aria-labelledby="appearance-title">
                <div className="settings-row-copy">
                  <h3 id="appearance-title">{t('appearanceTitle')}</h3>
                  <p id="appearance-description">{t('appearanceDescription')}</p>
                </div>
                <SelectControl
                  className="settings-select"
                  name="appearance"
                  value={appearance}
                  aria-labelledby="appearance-title"
                  aria-describedby="appearance-description"
                  onChange={(event) => {
                    const value = event.currentTarget.value;
                    if (isAppearance(value)) onAppearanceChange(value);
                  }}
                >
                  {APPEARANCE_OPTIONS.map((option) => (
                    <option key={option} value={option}>
                      {t(
                        option === 'system'
                          ? 'appearanceSystem'
                          : option === 'light'
                            ? 'appearanceLight'
                            : 'appearanceDark',
                      )}
                    </option>
                  ))}
                </SelectControl>
              </section>

              <section className="settings-row" aria-labelledby="font-size-title">
                <div className="settings-row-copy">
                  <h3 id="font-size-title">{t('fontSizeTitle')}</h3>
                  <p id="font-size-description">{t('fontSizeDescription')}</p>
                </div>
                <SelectControl
                  className="settings-select"
                  name="font-size"
                  value={fontSize}
                  aria-labelledby="font-size-title"
                  aria-describedby="font-size-description"
                  onChange={(event) => {
                    const value = Number(event.currentTarget.value);
                    if (isFontSize(value)) onFontSizeChange(value);
                  }}
                >
                  {FONT_SIZE_OPTIONS.map((option) => (
                    <option key={option} value={option}>
                      {option === 100 ? t('fontSizeDefault', { size: option }) : `${option}%`}
                    </option>
                  ))}
                </SelectControl>
              </section>

              <section className="settings-row" aria-labelledby="ui-font-title">
                <div className="settings-row-copy">
                  <h3 id="ui-font-title">{t('uiFontTitle')}</h3>
                  <p id="ui-font-description">{t('uiFontDescription')}</p>
                </div>
                <SelectControl
                  className="settings-select"
                  name="ui-font"
                  value={uiFont}
                  aria-labelledby="ui-font-title"
                  aria-describedby="ui-font-description"
                  onChange={(event) => {
                    const value = event.currentTarget.value;
                    if (isUiFont(value)) onUiFontChange(value);
                  }}
                >
                  {UI_FONT_OPTIONS.map((option) => (
                    <option key={option} value={option}>
                      {t(
                        option === 'system'
                          ? 'uiFontSystem'
                          : option === 'hiraginoSans'
                            ? 'uiFontHiraginoSans'
                            : option === 'helveticaNeue'
                              ? 'uiFontHelveticaNeue'
                              : 'uiFontAvenirNext',
                      )}
                    </option>
                  ))}
                </SelectControl>
              </section>

              <section className="settings-row" aria-labelledby="code-font-title">
                <div className="settings-row-copy">
                  <h3 id="code-font-title">{t('codeFontTitle')}</h3>
                  <p id="code-font-description">{t('codeFontDescription')}</p>
                </div>
                <SelectControl
                  className="settings-select"
                  name="code-font"
                  value={codeFont}
                  aria-labelledby="code-font-title"
                  aria-describedby="code-font-description"
                  onChange={(event) => {
                    const value = event.currentTarget.value;
                    if (isCodeFont(value)) onCodeFontChange(value);
                  }}
                >
                  {CODE_FONT_OPTIONS.map((option) => (
                    <option key={option} value={option}>
                      {option === 'sfMono' ? 'SF Mono' : option === 'menlo' ? 'Menlo' : 'Monaco'}
                    </option>
                  ))}
                </SelectControl>
              </section>

              <section className="settings-row" aria-labelledby="pane-positions-title">
                <div className="settings-row-copy">
                  <h3 id="pane-positions-title">{t('panePositionsTitle')}</h3>
                  <p id="pane-positions-description">{t('panePositionsDescription')}</p>
                </div>
                <Button
                  type="button"
                  aria-describedby="pane-positions-description"
                  onClick={onResetPaneWidths}
                >
                  {t('resetPanePositions')}
                </Button>
              </section>
            </div>
          </section>

          <section
            id="settings-category-diff"
            className="settings-category-panel"
            aria-labelledby="settings-category-diff-title"
            hidden={category !== 'diff'}
          >
            <h2 id="settings-category-diff-title" className="settings-category-heading">
              {t('settingsCategoryDiff')}
            </h2>
            <div className="settings-panel">
              <section className="settings-row" aria-labelledby="stage-display-title">
                <div className="settings-row-copy">
                  <h3 id="stage-display-title">{t('stageDisplayTitle')}</h3>
                  <p id="stage-display-description">{t('stageDisplayDescription')}</p>
                </div>
                <SelectControl
                  className="settings-select"
                  name="stage-display"
                  value={splitStageView ? 'show' : 'hide'}
                  aria-labelledby="stage-display-title"
                  aria-describedby="stage-display-description"
                  onChange={(event) => onSplitStageViewChange(event.currentTarget.value === 'show')}
                >
                  {([true, false] as const).map((option) => (
                    <option key={String(option)} value={option ? 'show' : 'hide'}>
                      {t(option ? 'stageDisplayShow' : 'stageDisplayHide')}
                    </option>
                  ))}
                </SelectControl>
              </section>

              <section className="settings-row" aria-labelledby="diff-file-list-display-title">
                <div className="settings-row-copy">
                  <h3 id="diff-file-list-display-title">{t('diffFileListDisplayTitle')}</h3>
                  <p id="diff-file-list-display-description">
                    {t('diffFileListDisplayDescription')}
                  </p>
                </div>
                <SelectControl
                  className="settings-select"
                  name="diff-file-list-display"
                  value={diffFileListDisplay}
                  aria-labelledby="diff-file-list-display-title"
                  aria-describedby="diff-file-list-display-description"
                  onChange={(event) => {
                    const value = event.currentTarget.value;
                    if (isDiffFileListDisplay(value)) onDiffFileListDisplayChange(value);
                  }}
                >
                  {(['nameAndPath', 'fullPath', 'tree'] as const).map((option) => (
                    <option key={option} value={option}>
                      {t(
                        option === 'nameAndPath'
                          ? 'diffFileListDisplayNameAndPath'
                          : option === 'fullPath'
                            ? 'diffFileListDisplayFullPath'
                            : 'diffFileListDisplayTree',
                      )}
                    </option>
                  ))}
                </SelectControl>
              </section>

              <section className="settings-row" aria-labelledby="conventional-commits-title">
                <div className="settings-row-copy">
                  <h3 id="conventional-commits-title">{t('conventionalCommitsTitle')}</h3>
                  <p id="conventional-commits-description">{t('conventionalCommitsDescription')}</p>
                </div>
                <SelectControl
                  className="settings-select"
                  name="conventional-commits"
                  value={useConventionalCommits ? 'enabled' : 'disabled'}
                  aria-labelledby="conventional-commits-title"
                  aria-describedby="conventional-commits-description"
                  onChange={(event) =>
                    onUseConventionalCommitsChange(event.currentTarget.value === 'enabled')
                  }
                >
                  {([false, true] as const).map((option) => (
                    <option key={String(option)} value={option ? 'enabled' : 'disabled'}>
                      {t(option ? 'conventionalCommitsEnabled' : 'conventionalCommitsDisabled')}
                    </option>
                  ))}
                </SelectControl>
              </section>
            </div>
          </section>

          <section
            id="settings-category-editor"
            className="settings-category-panel"
            aria-labelledby="settings-category-editor-title"
            hidden={category !== 'editor'}
          >
            <h2 id="settings-category-editor-title" className="settings-category-heading">
              {t('settingsCategoryEditor')}
            </h2>
            <div className="settings-panel">
              <section className="settings-row" aria-labelledby="diff-layout-title">
                <div className="settings-row-copy">
                  <h3 id="diff-layout-title">{t('diffLayout')}</h3>
                  <p id="diff-layout-description">{t('diffLayoutDescription')}</p>
                </div>
                <SelectControl
                  className="settings-select"
                  name="diff-layout"
                  value={diffStyle}
                  aria-labelledby="diff-layout-title"
                  aria-describedby="diff-layout-description"
                  onChange={(event) => {
                    const value = event.currentTarget.value;
                    if (isDiffStyle(value)) onDiffStyleChange(value);
                  }}
                >
                  {(['unified', 'split'] as const).map((option) => (
                    <option key={option} value={option}>
                      {t(option)}
                    </option>
                  ))}
                </SelectControl>
              </section>

              <section className="settings-row" aria-labelledby="image-preview-layout-title">
                <div className="settings-row-copy">
                  <h3 id="image-preview-layout-title">{t('imagePreviewLayout')}</h3>
                  <p id="image-preview-layout-description">{t('imagePreviewLayoutDescription')}</p>
                </div>
                <SelectControl
                  className="settings-select"
                  name="image-preview-layout"
                  value={imagePreviewLayout}
                  aria-labelledby="image-preview-layout-title"
                  aria-describedby="image-preview-layout-description"
                  onChange={(event) => {
                    const value = event.currentTarget.value;
                    if (isDiffStyle(value)) onImagePreviewLayoutChange(value);
                  }}
                >
                  {(['unified', 'split'] as const).map((option) => (
                    <option key={option} value={option}>
                      {t(option)}
                    </option>
                  ))}
                </SelectControl>
              </section>

              <section className="settings-row" aria-labelledby="sticky-file-headers-title">
                <div className="settings-row-copy">
                  <h3 id="sticky-file-headers-title">{t('stickyFileHeadersTitle')}</h3>
                  <p id="sticky-file-headers-description">{t('stickyFileHeadersDescription')}</p>
                </div>
                <SelectControl
                  className="settings-select"
                  name="sticky-file-headers"
                  value={stickyFileHeaders ? 'enabled' : 'disabled'}
                  aria-labelledby="sticky-file-headers-title"
                  aria-describedby="sticky-file-headers-description"
                  onChange={(event) =>
                    onStickyFileHeadersChange(event.currentTarget.value === 'enabled')
                  }
                >
                  {([true, false] as const).map((option) => (
                    <option key={String(option)} value={option ? 'enabled' : 'disabled'}>
                      {t(option ? 'stickyFileHeadersEnabled' : 'stickyFileHeadersDisabled')}
                    </option>
                  ))}
                </SelectControl>
              </section>

              <section className="settings-row" aria-labelledby="editor-line-wrapping-title">
                <div className="settings-row-copy">
                  <h3 id="editor-line-wrapping-title">{t('editorLineWrappingTitle')}</h3>
                  <p id="editor-line-wrapping-description">{t('editorLineWrappingDescription')}</p>
                </div>
                <SelectControl
                  className="settings-select"
                  name="editor-line-wrapping"
                  value={editorLineWrapping ? 'enabled' : 'disabled'}
                  aria-labelledby="editor-line-wrapping-title"
                  aria-describedby="editor-line-wrapping-description"
                  onChange={(event) =>
                    onEditorLineWrappingChange(event.currentTarget.value === 'enabled')
                  }
                >
                  {([true, false] as const).map((option) => (
                    <option key={String(option)} value={option ? 'enabled' : 'disabled'}>
                      {t(option ? 'editorLineWrappingEnabled' : 'editorLineWrappingDisabled')}
                    </option>
                  ))}
                </SelectControl>
              </section>

              <section className="settings-row" aria-labelledby="editor-wrap-column-title">
                <div className="settings-row-copy">
                  <h3 id="editor-wrap-column-title">{t('editorWrapColumnTitle')}</h3>
                  <p id="editor-wrap-column-description">{t('editorWrapColumnDescription')}</p>
                </div>
                <Input
                  className="settings-number-input"
                  name="editor-wrap-column"
                  type="number"
                  inputMode="numeric"
                  min={EDITOR_WRAP_COLUMN_MIN}
                  max={EDITOR_WRAP_COLUMN_MAX}
                  step={1}
                  value={wrapColumnDraft}
                  disabled={!editorLineWrapping}
                  aria-labelledby="editor-wrap-column-title"
                  aria-describedby="editor-wrap-column-description"
                  onChange={(event) => {
                    const draft = event.currentTarget.value;
                    setWrapColumnDraft(draft);
                    const value = Number(draft);
                    if (
                      Number.isInteger(value) &&
                      value >= EDITOR_WRAP_COLUMN_MIN &&
                      value <= EDITOR_WRAP_COLUMN_MAX
                    ) {
                      onEditorWrapColumnChange(value);
                    }
                  }}
                  onBlur={commitWrapColumn}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') event.currentTarget.blur();
                  }}
                />
              </section>
            </div>
          </section>

          <section
            id="settings-category-terminal"
            className="settings-category-panel"
            aria-labelledby="settings-category-terminal-title"
            hidden={category !== 'terminal'}
          >
            <h2 id="settings-category-terminal-title" className="settings-category-heading">
              {t('settingsCategoryTerminal')}
            </h2>
            <div className="settings-panel">
              <section className="settings-row" aria-labelledby="terminal-auto-open-title">
                <div className="settings-row-copy">
                  <h3 id="terminal-auto-open-title">{t('terminalAutoOpenTitle')}</h3>
                  <p id="terminal-auto-open-description">{t('terminalAutoOpenDescription')}</p>
                </div>
                <SelectControl
                  className="settings-select"
                  name="terminal-auto-open"
                  value={terminal.openOnRepositoryOpen ? 'enabled' : 'disabled'}
                  aria-labelledby="terminal-auto-open-title"
                  aria-describedby="terminal-auto-open-description"
                  onChange={(event) =>
                    onTerminalChange({
                      ...terminal,
                      openOnRepositoryOpen: event.currentTarget.value === 'enabled',
                    })
                  }
                >
                  <option value="enabled">{t('terminalAutoOpenEnabled')}</option>
                  <option value="disabled">{t('terminalAutoOpenDisabled')}</option>
                </SelectControl>
              </section>
              <section className="settings-row" aria-labelledby="terminal-position-title">
                <div className="settings-row-copy">
                  <h3 id="terminal-position-title">{t('terminalPositionTitle')}</h3>
                  <p id="terminal-position-description">{t('terminalPositionDescription')}</p>
                </div>
                <SelectControl
                  className="settings-select"
                  name="terminal-position"
                  value={terminal.position}
                  aria-labelledby="terminal-position-title"
                  aria-describedby="terminal-position-description"
                  onChange={(event) =>
                    onTerminalChange({
                      ...terminal,
                      position: event.currentTarget.value === 'right' ? 'right' : 'bottom',
                    })
                  }
                >
                  <option value="bottom">{t('terminalPositionBottom')}</option>
                  <option value="right">{t('terminalPositionRight')}</option>
                </SelectControl>
              </section>
              <section className="settings-row" aria-labelledby="terminal-display-title">
                <div className="settings-row-copy">
                  <h3 id="terminal-display-title">{t('terminalDisplayTitle')}</h3>
                  <p id="terminal-display-description">{t('terminalDisplayDescription')}</p>
                </div>
                <SelectControl
                  className="settings-select"
                  name="terminal-display"
                  value={terminal.display}
                  aria-labelledby="terminal-display-title"
                  aria-describedby="terminal-display-description"
                  onChange={(event) =>
                    onTerminalChange({
                      ...terminal,
                      display: event.currentTarget.value === 'single' ? 'single' : 'split',
                    })
                  }
                >
                  <option value="single">{t('terminalDisplaySingle')}</option>
                  <option value="split">{t('terminalDisplaySplit')}</option>
                </SelectControl>
              </section>
              <section className="settings-row" aria-labelledby="terminal-scrollback-title">
                <div className="settings-row-copy">
                  <h3 id="terminal-scrollback-title">{t('terminalScrollbackTitle')}</h3>
                  <p id="terminal-scrollback-description">{t('terminalScrollbackDescription')}</p>
                </div>
                <SelectControl
                  className="settings-select"
                  name="terminal-scrollback"
                  value={terminal.scrollback}
                  aria-labelledby="terminal-scrollback-title"
                  aria-describedby="terminal-scrollback-description"
                  onChange={(event) => {
                    const scrollback = Number(event.currentTarget.value);
                    if (isTerminalScrollback(scrollback))
                      onTerminalChange({ ...terminal, scrollback });
                  }}
                >
                  {[1000, 5000, 10000, 50000].map((lines) => (
                    <option key={lines} value={lines}>
                      {t('terminalLines', { count: lines })}
                    </option>
                  ))}
                </SelectControl>
              </section>
              <section
                className="settings-row settings-wide-row settings-terminal-shell-row"
                aria-labelledby="terminal-shell-title"
              >
                <div className="settings-row-copy">
                  <h3 id="terminal-shell-title">{t('terminalShellTitle')}</h3>
                  <p id="terminal-shell-description">{t('terminalShellDescription')}</p>
                </div>
                <div className="settings-path-control">
                  <Input
                    className="settings-path-input"
                    name="terminal-shell"
                    value={terminalShellDraft}
                    aria-labelledby="terminal-shell-title"
                    aria-describedby={
                      terminalShellError
                        ? 'terminal-shell-description terminal-shell-error'
                        : 'terminal-shell-description'
                    }
                    aria-invalid={terminalShellError || undefined}
                    autoComplete="off"
                    onChange={(event) => {
                      setTerminalShellDraft(event.currentTarget.value);
                      setTerminalShellError(false);
                    }}
                    onBlur={(event) => commitTerminalShell(event.currentTarget.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') event.currentTarget.blur();
                    }}
                  />
                  {terminalShellError ? (
                    <small id="terminal-shell-error" className="field-error" role="alert">
                      {t('invalidRepositoryPath')}
                    </small>
                  ) : null}
                </div>
              </section>
              <section
                className="settings-row settings-wide-row settings-terminal-startup-script-row"
                aria-labelledby="terminal-startup-script-title"
              >
                <div className="settings-row-copy">
                  <h3 id="terminal-startup-script-title">{t('terminalStartupScriptTitle')}</h3>
                  <p id="terminal-startup-script-description">
                    {t('terminalStartupScriptDescription')}
                  </p>
                </div>
                <textarea
                  className="settings-terminal-startup-script"
                  name="terminal-startup-script"
                  value={terminal.startupScript}
                  aria-labelledby="terminal-startup-script-title"
                  aria-describedby="terminal-startup-script-description"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  onChange={(event) =>
                    onTerminalChange({ ...terminal, startupScript: event.currentTarget.value })
                  }
                />
              </section>
            </div>
          </section>

          <section
            id="settings-category-git"
            className="settings-category-panel"
            aria-labelledby="settings-category-git-title"
            hidden={category !== 'git'}
          >
            <h2 id="settings-category-git-title" className="settings-category-heading">
              {t('settingsCategoryGit')}
            </h2>
            <div className="settings-panel">
              <section
                className="settings-row settings-wide-row"
                aria-labelledby="branch-name-prefix-title"
              >
                <div className="settings-row-copy">
                  <h3 id="branch-name-prefix-title">{t('branchNamePrefixTitle')}</h3>
                  <p id="branch-name-prefix-description">{t('branchNamePrefixDescription')}</p>
                </div>
                <Input
                  className="settings-branch-name-prefix-input"
                  name="branch-name-prefix"
                  value={branchNamePrefix}
                  aria-labelledby="branch-name-prefix-title"
                  aria-describedby="branch-name-prefix-description"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  onChange={(event) => onBranchNamePrefixChange(event.currentTarget.value)}
                />
              </section>
              <section
                className="settings-row settings-wide-row settings-ignore-patterns-row"
                aria-labelledby="ignore-patterns-title"
                aria-busy={!toolchainStatus || toolchainBusy}
              >
                <div className="settings-row-copy">
                  <h3 id="ignore-patterns-title">{t('ignorePatternsTitle')}</h3>
                  <p id="ignore-patterns-description">{t('ignorePatternsDescription')}</p>
                </div>
                <textarea
                  className="settings-ignore-patterns"
                  name="ignore-patterns"
                  value={ignorePatternsDraft}
                  disabled={!toolchainStatus || toolchainBusy}
                  aria-labelledby="ignore-patterns-title"
                  aria-describedby="ignore-patterns-description"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  onChange={(event) => setIgnorePatternsDraft(event.currentTarget.value)}
                  onBlur={(event) => commitIgnorePatterns(event.currentTarget.value)}
                />
              </section>
              <section
                className="settings-row settings-wide-row settings-toolchain-row"
                aria-labelledby="toolchain-title"
                aria-busy={!toolchainStatus || toolchainBusy}
              >
                <div className="settings-row-copy">
                  <h3 id="toolchain-title">{t('toolchainTitle')}</h3>
                  <p id="toolchain-description">{t('toolchainDescription')}</p>
                  {toolchainStatus?.restartRequired ? (
                    <output className="settings-restart-notice">
                      {t('toolchainRestartRequired')}
                    </output>
                  ) : null}
                </div>
                <div
                  className="settings-toolchain-control"
                  {...(toolchainStatus
                    ? {
                        'data-active-mode': toolchainStatus.activeMode,
                        'data-selected-mode': toolchainStatus.selectedMode,
                      }
                    : {})}
                >
                  <SelectControl
                    className="settings-select"
                    name="toolchain"
                    value={toolchainStatus?.selectedMode ?? 'bundled'}
                    aria-labelledby="toolchain-title"
                    aria-describedby="toolchain-description"
                    disabled={toolchainBusy || !toolchainStatus}
                    onChange={(event) => {
                      const value = event.currentTarget.value;
                      if (isToolchainMode(value)) onToolchainModeChange(value);
                    }}
                  >
                    {(['bundled', 'system'] as const).map((option) => (
                      <option key={option} value={option}>
                        {toolchainModeLabel(option)}
                      </option>
                    ))}
                  </SelectControl>
                </div>
                {toolchainStatus ? (
                  <>
                    <dl className="settings-toolchain-modes">
                      <div>
                        <dt>{t('toolchainCurrentSession')}</dt>
                        <dd>{toolchainModeLabel(toolchainStatus.activeMode)}</dd>
                      </div>
                      <div>
                        <dt>{t('toolchainNextLaunch')}</dt>
                        <dd>{toolchainModeLabel(toolchainStatus.selectedMode)}</dd>
                      </div>
                    </dl>
                    <dl className="settings-toolchain-components">
                      {(
                        [
                          ['Git', toolchainStatus.git],
                          ['Git LFS', toolchainStatus.gitLfs],
                          ['Git Flow', toolchainStatus.gitFlow],
                        ] as const
                      ).map(([name, component]) => (
                        <div key={name}>
                          <dt>{name}</dt>
                          <dd className={component.available ? undefined : 'is-unavailable'}>
                            {component.version ?? component.error ?? t('toolchainUnavailable')}
                            {component.path ? (
                              <Tooltip content={component.path}>
                                <code tabIndex={0}>{component.path}</code>
                              </Tooltip>
                            ) : null}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </>
                ) : (
                  <LoadingIndicator className="settings-toolchain-loading" />
                )}
              </section>
            </div>
          </section>

          <section
            id="settings-category-shortcuts"
            className="settings-category-panel"
            aria-labelledby="settings-category-shortcuts-title"
            hidden={category !== 'shortcuts'}
          >
            <h2 id="settings-category-shortcuts-title" className="settings-category-heading">
              {t('shortcutsTitle')}
            </h2>
            <ShortcutSettings shortcuts={shortcuts} onChange={onShortcutsChange} />
          </section>
        </div>
      </div>
      {resetDialogOpen ? (
        <Dialog
          labelledBy="reset-all-settings-dialog-title"
          describedBy="reset-all-settings-dialog-description"
          dismissible={!resetting}
          onDismiss={() => {
            if (!resetting) setResetDialogOpen(false);
          }}
          onSubmit={(event) => {
            event.preventDefault();
            if (resetting || toolchainBusy) return;
            setResetting(true);
            void onResetAllSettings()
              .catch(() => undefined)
              .finally(() => {
                setResetting(false);
                setResetDialogOpen(false);
              });
          }}
        >
          <DialogHeader
            titleId="reset-all-settings-dialog-title"
            title={t('resetAllSettingsTitle')}
            descriptionId="reset-all-settings-dialog-description"
            description={t('resetAllSettingsConfirm')}
          />
          <DialogBody />
          <DialogFooter>
            <Button
              type="button"
              data-dialog-initial-focus
              disabled={resetting}
              onClick={() => setResetDialogOpen(false)}
            >
              {t('cancel')}
            </Button>
            <Button type="submit" variant="danger" disabled={resetting || toolchainBusy}>
              {t('resetSettings')}
            </Button>
          </DialogFooter>
        </Dialog>
      ) : null}
    </main>
  );
}

function ShortcutSettings({
  shortcuts,
  onChange,
}: {
  shortcuts: ShortcutMap;
  onChange: (shortcuts: ShortcutMap) => void;
}) {
  const { language, t } = useI18n();
  const [recording, setRecording] = useState<ShortcutAction>();
  const [candidate, setCandidate] = useState<ShortcutMap[ShortcutAction]>();
  const [error, setError] = useState<string>();
  const label = (action: ShortcutAction): string => t(SHORTCUT_MESSAGE_KEYS[action]);
  const spokenShortcut = (shortcut: ShortcutMap[ShortcutAction]): string => {
    const key =
      shortcut.key === 'ArrowUp'
        ? t('shortcutKeyArrowUp')
        : shortcut.key === 'ArrowDown'
          ? t('shortcutKeyArrowDown')
          : shortcut.key === 'ArrowLeft'
            ? t('shortcutKeyArrowLeft')
            : shortcut.key === 'ArrowRight'
              ? t('shortcutKeyArrowRight')
              : shortcut.key === 'Space'
                ? t('shortcutKeySpace')
                : shortcut.key;
    return [
      shortcut.meta ? t('shortcutModifierCommand') : undefined,
      shortcut.ctrl ? t('shortcutModifierControl') : undefined,
      shortcut.alt ? t('shortcutModifierOption') : undefined,
      shortcut.shift ? t('shortcutModifierShift') : undefined,
      key,
    ]
      .filter((part): part is string => Boolean(part))
      .join(language === 'ja' ? '、' : ' + ');
  };
  const closeRecording = (): void => {
    setRecording(undefined);
    setCandidate(undefined);
    setError(undefined);
  };
  const saveRecording = (): void => {
    if (!recording || !candidate || error) return;
    onChange({ ...shortcuts, [recording]: candidate });
    closeRecording();
  };
  useLayoutEffect(() => {
    if (!recording) return undefined;

    const recordShortcut = (event: globalThis.KeyboardEvent): void => {
      if (event.isComposing) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        (event.key === 'Tab' || event.key === 'Enter' || event.key === ' ' || event.key === 'Space')
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return;
      if (event.key === 'Escape') {
        closeRecording();
        return;
      }
      const nextCandidate = shortcutFromKeyboardEvent(event);
      if (!nextCandidate) return;
      setCandidate(nextCandidate);
      if (isReservedShortcut(nextCandidate)) {
        setError(t('shortcutReserved'));
        return;
      }
      const existing = duplicateShortcutAction(shortcuts, recording, nextCandidate);
      if (existing) {
        setError(t('shortcutDuplicate', { action: t(SHORTCUT_MESSAGE_KEYS[existing]) }));
        return;
      }
      setError(undefined);
    };

    document.addEventListener('keydown', recordShortcut, true);
    return () => {
      document.removeEventListener('keydown', recordShortcut, true);
    };
  }, [onChange, recording, shortcuts, t]);

  return (
    <div className="settings-panel">
      <p className="settings-panel-description">{t('shortcutsDescription')}</p>
      {SHORTCUT_ACTIONS.map((action) => (
        <section className="settings-row" key={action} aria-labelledby={`shortcut-${action}-title`}>
          <div className="settings-row-copy">
            <h3 id={`shortcut-${action}-title`}>{label(action)}</h3>
          </div>
          <Button
            type="button"
            className="shortcut-binding-button"
            aria-label={t('shortcutChangeAccessible', {
              action: label(action),
              shortcut: spokenShortcut(shortcuts[action]),
            })}
            aria-haspopup="dialog"
            aria-expanded={recording === action}
            onClick={() => {
              setError(undefined);
              setRecording(action);
            }}
          >
            {shortcutLabel(shortcuts[action])}
          </Button>
        </section>
      ))}
      <Button
        type="button"
        onClick={() => {
          onChange(DEFAULT_SHORTCUTS);
          closeRecording();
        }}
      >
        {t('shortcutReset')}
      </Button>
      {recording ? (
        <Dialog
          labelledBy="shortcut-recording-dialog-title"
          describedBy="shortcut-recording-dialog-description"
          role="dialog"
          onDismiss={closeRecording}
        >
          <DialogHeader
            titleId="shortcut-recording-dialog-title"
            title={t('shortcutDialogTitle', { action: label(recording) })}
            descriptionId="shortcut-recording-dialog-description"
            description={t('shortcutDialogDescription')}
          />
          <DialogBody className="shortcut-recording-dialog-body">
            <div className="shortcut-recording-field shortcut-current-value">
              <span id="shortcut-recording-current-label">{t('shortcutCurrent')}</span>
              <kbd
                id="shortcut-recording-current"
                className="shortcut-recording-control"
                aria-labelledby="shortcut-recording-current-label shortcut-recording-current-spoken"
              >
                <span aria-hidden="true">{shortcutLabel(shortcuts[recording])}</span>
              </kbd>
              <span id="shortcut-recording-current-spoken" className="sr-only">
                {spokenShortcut(shortcuts[recording])}
              </span>
            </div>
            <label
              className="shortcut-recording-field shortcut-candidate-field"
              htmlFor="shortcut-recording-candidate"
            >
              <span>{t('shortcutNew')}</span>
              <Input
                id="shortcut-recording-candidate"
                className="shortcut-recording-control"
                readOnly
                data-dialog-initial-focus
                value={candidate ? shortcutLabel(candidate) : ''}
                placeholder={t('shortcutNewPlaceholder')}
                aria-invalid={Boolean(error)}
                aria-describedby={`shortcut-recording-instructions${
                  error ? ' shortcut-recording-error' : ''
                }`}
              />
            </label>
            {error ? (
              <p id="shortcut-recording-error" className="field-error" role="alert">
                {error}
              </p>
            ) : null}
            <p className="shortcut-recording-description" id="shortcut-recording-instructions">
              {t('shortcutRecordingDescription')}
            </p>
            <output className="sr-only" aria-live="polite" aria-atomic="true">
              {candidate
                ? t('shortcutCandidateUpdated', {
                    action: label(recording),
                    shortcut: spokenShortcut(candidate),
                  })
                : t('shortcutRecordingAccessible', { action: label(recording) })}
            </output>
          </DialogBody>
          <DialogFooter>
            <Button type="button" onClick={closeRecording}>
              {t('cancel')}
            </Button>
            <Button
              type="button"
              variant="primary"
              disabled={!candidate || Boolean(error)}
              onClick={saveRecording}
            >
              {t('save')}
            </Button>
          </DialogFooter>
        </Dialog>
      ) : null}
    </div>
  );
}
