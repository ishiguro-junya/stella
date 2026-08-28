import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  clearRemoteHealthIssue,
  DEFAULT_PREFERENCES,
  forgetRepositoryPath,
  readPreferences,
  recordRemoteHealthIssue,
  rememberRepositoryPath,
  replaceRepositoryPath,
  setDevelopmentRepositories,
  writePreferences,
} from './preferences';

describe('appearance preferences', () => {
  afterEach(() => vi.restoreAllMocks());

  it('defaults legacy preferences without appearance to System', () => {
    localStorage.setItem(
      'stella.preferences.v1',
      JSON.stringify({
        version: 1,
        recentRepoPaths: [],
        paneWidths: { left: 244, right: 336 },
        commitDrafts: {},
      }),
    );

    expect(readPreferences()).toMatchObject({
      appearance: 'system',
      fontSize: 100,
      uiFont: 'system',
      codeFont: 'sfMono',
      automaticUpdateChecks: true,
      diffStyle: 'unified',
      imagePreviewLayout: 'split',
      splitStageView: false,
      diffFileListDisplay: 'nameAndPath',
      useConventionalCommits: false,
      stickyFileHeaders: false,
      editorLineWrapping: false,
      editorWrapColumn: 120,
    });
  });

  it('fills a missing v1 language from macOS and migrates the shared pane width', () => {
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['ja-JP']);
    localStorage.setItem(
      'stella.preferences.v1',
      JSON.stringify({
        version: 1,
        appearance: 'dark',
        recentRepoPaths: ['/tmp/stella'],
        openRepoPaths: ['/tmp/stella'],
        selectedRepoPath: '/tmp/stella',
        view: 'history',
        paneWidths: { left: 300, right: 400 },
        commitDrafts: {},
      }),
    );

    const preferences = readPreferences();
    expect(preferences).toMatchObject({
      language: 'ja',
      appearance: 'dark',
      registeredRepoPaths: ['/tmp/stella'],
      repositoryNames: {},
      paneWidths: {
        diff: { left: 360, right: 400 },
        history: { left: 360 },
        activity: { left: 360 },
      },
    });
    expect(preferences).not.toHaveProperty('view');
    expect(preferences).not.toHaveProperty('openRepoPaths');
    expect(preferences).not.toHaveProperty('selectedRepoPath');
    expect(preferences).not.toHaveProperty('lastSelectedRepoPath');
  });

  it('round-trips independent pane positions for Diff, History, and Activity', () => {
    writePreferences({
      ...DEFAULT_PREFERENCES,
      paneWidths: {
        diff: { left: 408, right: 400 },
        history: { left: 432 },
        activity: { left: 456 },
      },
    });

    expect(readPreferences().paneWidths).toEqual({
      diff: { left: 408, right: 400 },
      history: { left: 432 },
      activity: { left: 456 },
    });
  });

  it('restores terminal metadata without restoring a running terminal', () => {
    localStorage.setItem(
      'stella.preferences.v1',
      JSON.stringify({
        ...DEFAULT_PREFERENCES,
        terminal: {
          position: 'right',
          shell: 'automatic',
          theme: 'dark',
          font: 'sfMono',
          fontScale: 100,
          scrollback: 10000,
        },
        repositoryTerminals: {
          '/tmp/stella': {
            sessions: [
              { terminalId: 'first', ordinal: 1, customName: '作業' },
              { terminalId: 'second', ordinal: 2 },
            ],
            selectedTerminalId: 'second',
            bottomHeight: 320,
            rightWidth: 480,
            splitRatios: { first: 1.5, second: 0.5, discarded: 1 },
          },
        },
      }),
    );

    expect(readPreferences()).toMatchObject({
      terminal: { position: 'right', scrollback: 10000 },
      repositoryTerminals: {
        '/tmp/stella': {
          sessions: [{ terminalId: 'first' }, { terminalId: 'second' }],
          selectedTerminalId: 'second',
          bottomHeight: 320,
          rightWidth: 480,
          splitRatios: { first: 1.5, second: 0.5 },
        },
      },
    });
  });

  it('discards legacy terminal display metadata', () => {
    localStorage.setItem(
      'stella.preferences.v1',
      JSON.stringify({
        ...DEFAULT_PREFERENCES,
        repositoryTerminals: {
          '/tmp/stella': {
            sessions: Array.from({ length: 9 }, (_, index) => ({
              terminalId: `terminal-${index + 1}`,
              ordinal: index + 1,
            })),
            selectedTerminalId: 'terminal-8',
            visibleTerminalIds: ['terminal-8', 'terminal-8', 'missing', 'terminal-7', 'terminal-6'],
            splitColumnRatio: 90,
            splitRowRatio: Number.NaN,
            bottomHeight: 240,
            rightWidth: 420,
          },
        },
      }),
    );

    expect(readPreferences().repositoryTerminals['/tmp/stella']).toMatchObject({
      sessions: expect.arrayContaining([{ terminalId: 'terminal-8' }]),
      selectedTerminalId: 'terminal-8',
    });
    expect(readPreferences().repositoryTerminals['/tmp/stella']).not.toHaveProperty(
      'showAllSessions',
    );
    expect(readPreferences().repositoryTerminals['/tmp/stella']!.sessions).toHaveLength(8);
  });

  it('drops legacy terminal appearance preferences and never saves them again', () => {
    localStorage.setItem(
      'stella.preferences.v1',
      JSON.stringify({
        ...DEFAULT_PREFERENCES,
        terminal: {
          position: 'right',
          shell: 'automatic',
          theme: 'dark',
          font: 'monaco',
          fontScale: 120,
          scrollback: 5000,
        },
      }),
    );

    const preferences = readPreferences();
    expect(preferences.terminal).toEqual({
      openOnRepositoryOpen: true,
      position: 'right',
      display: 'split',
      shell: '',
      startupScript: '',
      scrollback: 5000,
    });
    writePreferences(preferences);
    expect(JSON.parse(localStorage.getItem('stella.preferences.v1')!).terminal).toEqual({
      openOnRepositoryOpen: true,
      position: 'right',
      display: 'split',
      shell: '',
      startupScript: '',
      scrollback: 5000,
    });
  });

  it('defaults terminal display to split, migrates tabs to single, and saves startup scripts', () => {
    localStorage.setItem(
      'stella.preferences.v1',
      JSON.stringify({ ...DEFAULT_PREFERENCES, terminal: { position: 'bottom', shell: '' } }),
    );
    expect(readPreferences().terminal.display).toBe('split');

    writePreferences({
      ...DEFAULT_PREFERENCES,
      terminal: {
        ...DEFAULT_PREFERENCES.terminal,
        display: 'single',
        startupScript: 'source .envrc',
      },
    });
    expect(readPreferences().terminal).toMatchObject({
      display: 'single',
      startupScript: 'source .envrc',
    });

    localStorage.setItem(
      'stella.preferences.v1',
      JSON.stringify({
        ...DEFAULT_PREFERENCES,
        terminal: { ...DEFAULT_PREFERENCES.terminal, display: 'tabs' },
      }),
    );
    expect(readPreferences().terminal.display).toBe('single');
  });

  it('defaults missing or invalid terminal auto-open preferences to enabled and preserves disabled', () => {
    expect(DEFAULT_PREFERENCES.terminal.openOnRepositoryOpen).toBe(true);

    localStorage.setItem(
      'stella.preferences.v1',
      JSON.stringify({ ...DEFAULT_PREFERENCES, terminal: { position: 'bottom' } }),
    );
    expect(readPreferences().terminal.openOnRepositoryOpen).toBe(true);

    localStorage.setItem(
      'stella.preferences.v1',
      JSON.stringify({
        ...DEFAULT_PREFERENCES,
        terminal: { ...DEFAULT_PREFERENCES.terminal, openOnRepositoryOpen: 'yes' },
      }),
    );
    expect(readPreferences().terminal.openOnRepositoryOpen).toBe(true);

    writePreferences({
      ...DEFAULT_PREFERENCES,
      terminal: { ...DEFAULT_PREFERENCES.terminal, openOnRepositoryOpen: false },
    });
    expect(readPreferences().terminal.openOnRepositoryOpen).toBe(false);
  });

  it('defaults missing or invalid terminal positions to bottom and preserves right', () => {
    expect(DEFAULT_PREFERENCES.terminal.position).toBe('bottom');

    localStorage.setItem(
      'stella.preferences.v1',
      JSON.stringify({ ...DEFAULT_PREFERENCES, terminal: { shell: '' } }),
    );
    expect(readPreferences().terminal.position).toBe('bottom');

    localStorage.setItem(
      'stella.preferences.v1',
      JSON.stringify({ ...DEFAULT_PREFERENCES, terminal: { position: 'left' } }),
    );
    expect(readPreferences().terminal.position).toBe('bottom');

    writePreferences({
      ...DEFAULT_PREFERENCES,
      terminal: { ...DEFAULT_PREFERENCES.terminal, position: 'right' },
    });
    expect(readPreferences().terminal.position).toBe('right');
  });

  it('drops legacy terminal names and ordinals when restoring and saving', () => {
    localStorage.setItem(
      'stella.preferences.v1',
      JSON.stringify({
        ...DEFAULT_PREFERENCES,
        repositoryTerminals: {
          '/tmp/stella': {
            sessions: [{ terminalId: 'first', ordinal: 1, customName: '\tbad\u0085name' }],
            selectedTerminalId: 'first',
            bottomHeight: 240,
            rightWidth: 420,
          },
        },
      }),
    );

    const preferences = readPreferences();
    expect(preferences.repositoryTerminals['/tmp/stella']!.sessions).toEqual([
      { terminalId: 'first' },
    ]);
    writePreferences(preferences);
    expect(
      JSON.parse(localStorage.getItem('stella.preferences.v1')!).repositoryTerminals['/tmp/stella']
        .sessions,
    ).toEqual([{ terminalId: 'first' }]);
  });

  it('preserves restored terminal order while discarding ordinal values', () => {
    localStorage.setItem(
      'stella.preferences.v1',
      JSON.stringify({
        ...DEFAULT_PREFERENCES,
        repositoryTerminals: {
          '/tmp/stella': {
            sessions: [
              { terminalId: 'third', ordinal: 3 },
              { terminalId: 'first', ordinal: 1 },
              { terminalId: 'duplicate', ordinal: 1 },
              { terminalId: 'invalid', ordinal: 9 },
            ],
            selectedTerminalId: 'first',
            bottomHeight: 240,
            rightWidth: 420,
          },
        },
      }),
    );

    expect(readPreferences().repositoryTerminals['/tmp/stella']!.sessions).toEqual([
      { terminalId: 'third' },
      { terminalId: 'first' },
      { terminalId: 'duplicate' },
      { terminalId: 'invalid' },
    ]);
  });

  it('keeps the first restored terminal ID when repositories share one', () => {
    localStorage.setItem(
      'stella.preferences.v1',
      JSON.stringify({
        ...DEFAULT_PREFERENCES,
        repositoryTerminals: {
          '/tmp/first': {
            sessions: [{ terminalId: 'shared', ordinal: 1 }],
            selectedTerminalId: 'shared',
            bottomHeight: 240,
            rightWidth: 420,
          },
          '/tmp/second': {
            sessions: [
              { terminalId: 'shared', ordinal: 1 },
              { terminalId: 'second', ordinal: 2 },
            ],
            selectedTerminalId: 'shared',
            bottomHeight: 240,
            rightWidth: 420,
          },
        },
      }),
    );

    expect(readPreferences().repositoryTerminals).toMatchObject({
      '/tmp/first': { sessions: [{ terminalId: 'shared' }] },
      '/tmp/second': { sessions: [{ terminalId: 'second' }], selectedTerminalId: 'second' },
    });
  });

  it('restores persisted screen-specific pane widths', () => {
    localStorage.setItem(
      'stella.preferences.v1',
      JSON.stringify({
        ...DEFAULT_PREFERENCES,
        paneWidths: {
          diff: { left: 408, right: 400 },
          history: { left: 384 },
          activity: { left: 560 },
        },
      }),
    );

    expect(readPreferences().paneWidths).toEqual({
      diff: { left: 408, right: 400 },
      history: { left: 384 },
      activity: { left: 560 },
    });
  });

  it('keeps a saved language ahead of the current macOS language', () => {
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['ja-JP']);
    writePreferences({ ...DEFAULT_PREFERENCES, language: 'en' });
    expect(readPreferences().language).toBe('en');
  });

  it('round-trips a fixed appearance', () => {
    writePreferences({ ...DEFAULT_PREFERENCES, appearance: 'dark' });
    expect(readPreferences().appearance).toBe('dark');
  });

  it('round-trips typography settings and defaults invalid values', () => {
    writePreferences({
      ...DEFAULT_PREFERENCES,
      fontSize: 120,
      uiFont: 'avenirNext',
      codeFont: 'menlo',
    });
    expect(readPreferences()).toMatchObject({
      fontSize: 120,
      uiFont: 'avenirNext',
      codeFont: 'menlo',
    });

    localStorage.setItem(
      'stella.preferences.v1',
      JSON.stringify({
        ...DEFAULT_PREFERENCES,
        fontSize: 95,
        uiFont: 'other',
        codeFont: 'other',
      }),
    );
    expect(readPreferences()).toMatchObject({
      fontSize: 100,
      uiFont: 'system',
      codeFont: 'sfMono',
    });
  });

  it('defaults automatic update checks to on and saves the manual-only setting', () => {
    expect(DEFAULT_PREFERENCES.automaticUpdateChecks).toBe(true);
    writePreferences({ ...DEFAULT_PREFERENCES, automaticUpdateChecks: false });
    expect(readPreferences().automaticUpdateChecks).toBe(false);
  });

  it('defaults, restores, and preserves the branch name prefix', () => {
    expect(DEFAULT_PREFERENCES.branchNamePrefix).toBe('feature/');

    localStorage.setItem(
      'stella.preferences.v1',
      JSON.stringify({ ...DEFAULT_PREFERENCES, branchNamePrefix: undefined }),
    );
    expect(readPreferences().branchNamePrefix).toBe('feature/');

    localStorage.setItem(
      'stella.preferences.v1',
      JSON.stringify({ ...DEFAULT_PREFERENCES, branchNamePrefix: 123 }),
    );
    expect(readPreferences().branchNamePrefix).toBe('feature/');

    writePreferences({ ...DEFAULT_PREFERENCES, branchNamePrefix: '' });
    expect(readPreferences().branchNamePrefix).toBe('');

    writePreferences({ ...DEFAULT_PREFERENCES, branchNamePrefix: 'work/' });
    expect(readPreferences().branchNamePrefix).toBe('work/');
  });

  it('defaults Stage display to Hide and round-trips the Show preference', () => {
    expect(DEFAULT_PREFERENCES.splitStageView).toBe(false);
    writePreferences({ ...DEFAULT_PREFERENCES, splitStageView: true });
    expect(readPreferences().splitStageView).toBe(true);
  });

  it('defaults the file list to names and paths and round-trips the selected display', () => {
    expect(DEFAULT_PREFERENCES.diffFileListDisplay).toBe('nameAndPath');
    writePreferences({ ...DEFAULT_PREFERENCES, diffFileListDisplay: 'tree' });
    expect(readPreferences().diffFileListDisplay).toBe('tree');

    localStorage.setItem(
      'stella.preferences.v1',
      JSON.stringify({ ...DEFAULT_PREFERENCES, diffFileListDisplay: 'invalid' }),
    );
    expect(readPreferences().diffFileListDisplay).toBe('nameAndPath');
  });

  it('defaults Conventional Commits to off and round-trips the enabled preference', () => {
    expect(DEFAULT_PREFERENCES.useConventionalCommits).toBe(false);
    writePreferences({ ...DEFAULT_PREFERENCES, useConventionalCommits: true });
    expect(readPreferences().useConventionalCommits).toBe(true);
  });

  it('migrates existing structured Commit drafts to the Conventional format', () => {
    localStorage.setItem(
      'stella.preferences.v1',
      JSON.stringify({
        ...DEFAULT_PREFERENCES,
        useConventionalCommits: undefined,
        commitDrafts: {
          repo: {
            type: 'fix',
            scope: 'ui',
            breaking: false,
            description: 'keep the draft',
          },
        },
      }),
    );

    expect(readPreferences()).toMatchObject({
      useConventionalCommits: false,
      commitDrafts: {
        repo: {
          plainMessage: '',
          conventional: {
            type: 'fix',
            scope: 'ui',
            breaking: false,
            description: 'keep the draft',
          },
        },
      },
    });
  });

  it('defaults file header following to off and round-trips an enabled preference', () => {
    expect(DEFAULT_PREFERENCES.stickyFileHeaders).toBe(false);
    writePreferences({ ...DEFAULT_PREFERENCES, stickyFileHeaders: true });
    expect(readPreferences().stickyFileHeaders).toBe(true);
  });

  it('defaults editor wrapping to off with 120 characters and bounds saved lengths', () => {
    expect(DEFAULT_PREFERENCES.editorLineWrapping).toBe(false);
    expect(DEFAULT_PREFERENCES.editorWrapColumn).toBe(120);
    writePreferences({
      ...DEFAULT_PREFERENCES,
      editorLineWrapping: true,
      editorWrapColumn: 96,
    });
    expect(readPreferences()).toMatchObject({
      editorLineWrapping: true,
      editorWrapColumn: 96,
    });

    localStorage.setItem(
      'stella.preferences.v1',
      JSON.stringify({ ...DEFAULT_PREFERENCES, editorWrapColumn: 999 }),
    );
    expect(readPreferences().editorWrapColumn).toBe(400);
  });

  it('keeps only an absolute repository base path', () => {
    writePreferences({
      ...DEFAULT_PREFERENCES,
      repositoryBasePath: '/Users/example/Documents',
    });
    expect(readPreferences().repositoryBasePath).toBe('/Users/example/Documents');

    localStorage.setItem(
      'stella.preferences.v1',
      JSON.stringify({ ...DEFAULT_PREFERENCES, repositoryBasePath: 'relative/path' }),
    );
    expect(readPreferences().repositoryBasePath).toBeUndefined();
  });

  it('round-trips the selected Diff layout', () => {
    writePreferences({ ...DEFAULT_PREFERENCES, diffStyle: 'split' });
    expect(readPreferences().diffStyle).toBe('split');
  });

  it('defaults image previews to split and round-trips the inline layout', () => {
    expect(DEFAULT_PREFERENCES.imagePreviewLayout).toBe('split');
    writePreferences({ ...DEFAULT_PREFERENCES, imagePreviewLayout: 'unified' });
    expect(readPreferences().imagePreviewLayout).toBe('unified');
  });

  it('migrates the existing recent repository list without classifying its entries', () => {
    localStorage.setItem(
      'stella.preferences.v1',
      JSON.stringify({
        ...DEFAULT_PREFERENCES,
        registeredRepoPaths: undefined,
        recentRepoPaths: ['/tmp/remote-clone', '/tmp/local', '/tmp/remote-clone'],
      }),
    );

    expect(readPreferences().registeredRepoPaths).toEqual(['/tmp/remote-clone', '/tmp/local']);
  });

  it('uses only the safe development repositories without changing display preferences', () => {
    writePreferences({
      ...DEFAULT_PREFERENCES,
      appearance: 'dark',
      registeredRepoPaths: ['/repo/stella'],
    });

    expect(
      setDevelopmentRepositories([
        '/repo/tmp/dev/major-league-baseball',
        '/repo/tmp/dev/ohtani-shohei',
      ]),
    ).toMatchObject({
      appearance: 'dark',
      registeredRepoPaths: ['/repo/tmp/dev/major-league-baseball', '/repo/tmp/dev/ohtani-shohei'],
    });
  });

  it('moves a reopened repository to the front and does not duplicate it', () => {
    writePreferences({
      ...DEFAULT_PREFERENCES,
      registeredRepoPaths: ['/tmp/first', '/tmp/second'],
    });

    expect(rememberRepositoryPath('/tmp/second').registeredRepoPaths).toEqual([
      '/tmp/second',
      '/tmp/first',
    ]);
  });

  it('round-trips the last selected registered repository path without migrating legacy selection', () => {
    writePreferences({
      ...DEFAULT_PREFERENCES,
      registeredRepoPaths: ['/tmp/stella'],
      lastSelectedRepoPath: '/tmp/stella',
    });
    expect(readPreferences().lastSelectedRepoPath).toBe('/tmp/stella');

    writePreferences({ ...DEFAULT_PREFERENCES, lastSelectedRepoPath: '/tmp/unregistered' });
    expect(readPreferences().lastSelectedRepoPath).toBeUndefined();
  });

  it('stores a custom repository name without replacing it on an ordinary reopen', () => {
    writePreferences(DEFAULT_PREFERENCES);

    expect(rememberRepositoryPath('/tmp/stella', 'My Stella').repositoryNames).toEqual({
      '/tmp/stella': 'My Stella',
    });
    expect(rememberRepositoryPath('/tmp/stella').repositoryNames).toEqual({
      '/tmp/stella': 'My Stella',
    });
  });

  it('moves repository metadata, warnings, and both commit draft formats together', () => {
    writePreferences({
      ...DEFAULT_PREFERENCES,
      registeredRepoPaths: ['/old/repo'],
      lastSelectedRepoPath: '/old/repo',
      repositoryNames: { '/old/repo': 'Moved' },
      repositoryHealthIssues: {
        '/old/repo': [
          { kind: 'remote', remote: 'origin', reason: 'network', failedAt: '2026-08-12T00:00:00Z' },
        ],
      },
      commitDrafts: {
        '/old/repo': {
          plainMessage: 'plain draft',
          conventional: {
            type: 'fix',
            scope: 'repo',
            breaking: false,
            description: 'structured draft',
          },
        },
      },
    });

    expect(replaceRepositoryPath('/old/repo', '/new/repo')).toMatchObject({
      registeredRepoPaths: ['/new/repo'],
      lastSelectedRepoPath: '/new/repo',
      repositoryNames: { '/new/repo': 'Moved' },
      repositoryHealthIssues: {
        '/new/repo': [{ kind: 'remote', remote: 'origin', reason: 'network' }],
      },
      commitDrafts: {
        '/new/repo': {
          plainMessage: 'plain draft',
          conventional: { description: 'structured draft' },
        },
      },
    });
  });

  it('does not merge a path replacement into an existing registration', () => {
    const initial = {
      ...DEFAULT_PREFERENCES,
      registeredRepoPaths: ['/old/repo', '/new/repo'],
      repositoryNames: { '/old/repo': 'Old', '/new/repo': 'New' },
    };
    writePreferences(initial);
    expect(replaceRepositoryPath('/old/repo', '/new/repo')).toEqual(initial);
  });

  it('persists only remote warning metadata and clears the matching remote only', () => {
    writePreferences(DEFAULT_PREFERENCES);
    recordRemoteHealthIssue('/repo', 'origin', 'authentication');
    recordRemoteHealthIssue('/repo', 'backup', 'network');
    const remaining = clearRemoteHealthIssue('/repo', 'origin');
    expect(remaining.repositoryHealthIssues['/repo']).toMatchObject([
      { kind: 'remote', remote: 'backup', reason: 'network' },
    ]);

    localStorage.setItem(
      'stella.preferences.v1',
      JSON.stringify({
        ...remaining,
        repositoryHealthIssues: {
          '/repo': [
            {
              kind: 'remote',
              remote: 'backup',
              reason: 'network',
              failedAt: '2026-08-12T00:00:00Z',
              url: ['https://', 'user', ':', 'secret', '@example.test/repo.git'].join(''),
              output: ['sec', 'ret'].join(''),
            },
          ],
        },
      }),
    );
    expect(readPreferences().repositoryHealthIssues['/repo']).toEqual([
      {
        kind: 'remote',
        remote: 'backup',
        reason: 'network',
        failedAt: '2026-08-12T00:00:00Z',
      },
    ]);
  });

  it('forgets registration metadata without touching unrelated repositories', () => {
    writePreferences({
      ...DEFAULT_PREFERENCES,
      registeredRepoPaths: ['/repo', '/other'],
      lastSelectedRepoPath: '/repo',
      repositoryNames: { '/repo': 'Repo', '/other': 'Other' },
    });
    const preferences = forgetRepositoryPath('/repo');
    expect(preferences).toMatchObject({
      registeredRepoPaths: ['/other'],
      repositoryNames: { '/other': 'Other' },
    });
    expect(preferences).not.toHaveProperty('lastSelectedRepoPath');
  });
});
