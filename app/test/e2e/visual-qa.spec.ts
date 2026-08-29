import { $, browser, expect } from '@wdio/globals';
import '@wdio/tauri-service';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

import {
  SCREENSHOT_APPEARANCES,
  compareScreenshotPixels,
  debugAt,
  dispatchDoubleClick,
  openRepository,
  openRepositoryFromSwitcher,
  resetApp,
  saveScreenshot,
  selectSetting,
  setLogicalWindowSize,
  type ScreenshotCrop,
  type ScreenshotAppearance,
} from './support/app.js';
import {
  formatTerminalRendererDiagnostics,
  terminalFrameIsStable,
  terminalRenderersReady,
  type TerminalRendererDiagnostics,
} from './support/visual-regression.js';
import { shouldCompareVisualInventory } from '../../../scripts/visual-regression-options.mts';
import {
  createEmptyRepository,
  createFixtureDirectory,
  ensureLocalBareRemote,
  removeFixture,
  runGit,
  writeExecutableRepositoryFile,
  writeRepositoryFile,
} from './support/fixtures.js';
import { copyE2EShowcaseRepository } from './support/showcaseRepository.js';

const screenshotMode = ['scr', 'vrt'].includes(process.env.STELLA_TEST_MODE ?? '');
const visualQaDirectory = process.env.STELLA_SCREENSHOT_OUTPUT ?? 'screenshots';
const terminalMarkerFile = '.stella-vrt-terminal-starts';
const terminalRenderFile = '.stella-vrt-terminal-renders';
const terminalShellFile = '.stella-vrt-terminal-shell';
const historyVisualCommitDate = '2025-11-04T12:00:00+09:00';

async function listPngFiles(directory: string): Promise<string[]> {
  return (await readdir(directory, { recursive: true }))
    .filter((path) => path.endsWith('.png'))
    .toSorted();
}

interface TerminalTopCapture {
  crop: ScreenshotCrop;
  image: string;
}

async function readTerminalRenderCount(path: string): Promise<number> {
  try {
    return (await readFile(path, 'utf8')).split('\n').filter(Boolean).length;
  } catch {
    return 0;
  }
}

async function waitForTerminalRender(path: string, previousCount: number): Promise<void> {
  try {
    await browser.waitUntil(async () => (await readTerminalRenderCount(path)) > previousCount, {
      timeout: 20_000,
      timeoutMsg: 'The terminal did not redraw after SIGWINCH.',
    });
  } catch {
    const diagnostics = await terminalRendererDiagnostics().catch(() => []);
    throw new Error(
      `The terminal did not redraw after SIGWINCH: ${formatTerminalRendererDiagnostics(diagnostics)}.`,
    );
  }
}

async function captureTerminalTop(): Promise<TerminalTopCapture> {
  const crop = await browser.execute(() => {
    const terminals = [...document.querySelectorAll<HTMLElement>('.terminal-host .xterm')];
    if (terminals.length === 0) throw new Error('The terminal DOM is missing.');
    const scale = window.devicePixelRatio;
    const bounds = terminals.map((terminal) => terminal.getBoundingClientRect());
    const left = Math.min(...bounds.map((bound) => bound.left));
    const top = Math.min(...bounds.map((bound) => bound.top));
    const right = Math.max(...bounds.map((bound) => bound.right));
    const bottom = Math.max(...bounds.map((bound) => Math.min(bound.bottom, bound.top + 120)));
    return {
      x: Math.round(left * scale),
      y: Math.round(top * scale),
      width: Math.round((right - left) * scale),
      height: Math.round((bottom - top) * scale),
    };
  });
  return { crop, image: await browser.takeScreenshot() };
}

async function terminalRendererDiagnostics(): Promise<TerminalRendererDiagnostics[]> {
  return browser.execute(() => {
    return [...document.querySelectorAll<HTMLElement>('.terminal-host')].map((host) => {
      const style = getComputedStyle(host);
      const renderer = host.dataset.terminalRenderer ?? 'missing';
      const rows = host.querySelector<HTMLElement>('.xterm-rows');
      return {
        renderer,
        webglLoading: renderer === 'loading',
        font: `${style.fontFamily} ${style.fontSize}`,
        displayScale: window.devicePixelRatio,
        canvasCount: host.querySelectorAll('.xterm-screen canvas').length,
        domRowCount: rows?.children.length ?? 0,
        domTextLength: rows?.textContent?.trim().length ?? 0,
      };
    });
  });
}

function terminalTopCropsMatch(baseline: TerminalTopCapture, current: TerminalTopCapture): boolean {
  return (
    current.crop.height === baseline.crop.height &&
    current.crop.width === baseline.crop.width &&
    current.crop.x === baseline.crop.x &&
    current.crop.y === baseline.crop.y
  );
}

async function waitForStableTerminalTop(): Promise<TerminalTopCapture> {
  let previous: TerminalTopCapture | undefined;
  let stable: TerminalTopCapture | undefined;
  let diagnostics: TerminalRendererDiagnostics[] = [];
  try {
    await browser.waitUntil(
      async () => {
        await browser.execute(
          () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
        );
        diagnostics = await terminalRendererDiagnostics();
        if (!terminalRenderersReady(diagnostics)) {
          previous = undefined;
          return false;
        }
        const current = await captureTerminalTop();
        if (!previous) {
          previous = current;
          return false;
        }
        const difference = await compareScreenshotPixels(previous.image, current.image, {
          backgroundSelector: '.terminal-host .xterm',
          crop: previous.crop,
          maxChannelDifference: 0,
        });
        const matchingCrop = terminalTopCropsMatch(previous, current);
        previous = current;
        if (
          !terminalFrameIsStable({
            renderers: diagnostics,
            cropsMatch: matchingCrop,
            dimensionsMatch: difference.dimensionsMatch,
            changedPixels: difference.changedPixels,
            foregroundPixels: difference.foregroundPixels,
          })
        )
          return false;
        stable = current;
        return true;
      },
      {
        interval: 0,
        timeout: 20_000,
        timeoutMsg: 'The terminal renderer did not stabilize.',
      },
    );
  } catch {
    throw new Error(
      `The terminal renderer did not stabilize: ${formatTerminalRendererDiagnostics(diagnostics)}.`,
    );
  }
  if (!stable) throw new Error('The terminal renderer did not stabilize.');
  return stable;
}

async function expectTerminalTopToMatch(
  baseline: TerminalTopCapture,
  current: TerminalTopCapture,
): Promise<void> {
  expect(terminalTopCropsMatch(baseline, current)).toBe(true);
  const difference = await compareScreenshotPixels(baseline.image, current.image, {
    backgroundSelector: '.terminal-host .xterm',
    crop: baseline.crop,
    maxChannelDifference: 16,
  });
  expect(difference.dimensionsMatch).toBe(true);
  expect(difference.changedPixels / difference.totalPixels).toBeLessThanOrEqual(0.001);
}

interface VisualRepository {
  currentPath: string;
  visualRoot: string;
}

async function blurActiveElement(): Promise<void> {
  await browser.execute(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
}

async function withVisualRepository(
  run: (repository: VisualRepository, appearance: ScreenshotAppearance) => Promise<void>,
  prepare?: (repository: VisualRepository) => Promise<void>,
): Promise<void> {
  if (!screenshotMode) return;
  const visualRoot = await createFixtureDirectory('visual');
  try {
    const currentPath = await copyE2EShowcaseRepository(visualRoot, 'stella-visual-qa');
    await writeRepositoryFile(currentPath, 'README.md', '# Stella Visual QA\n');
    await runGit(currentPath, ['branch', 'feature/search']);
    await runGit(currentPath, ['branch', 'release']);
    await prepare?.({ currentPath, visualRoot });
    for (const appearance of SCREENSHOT_APPEARANCES) {
      // 外観ごとに初期状態を復元して同じ操作を撮影するため直列に実行する。
      // oxlint-disable-next-line no-await-in-loop
      await resetApp({ language: 'en', appearance });
      // oxlint-disable-next-line no-await-in-loop
      await openRepository(currentPath, { language: 'en' });
      // oxlint-disable-next-line no-await-in-loop
      await browser.waitUntil(
        async () =>
          browser.execute(() =>
            Boolean(
              document
                .querySelector<HTMLElement>('.diff-surface diffs-container')
                ?.shadowRoot?.querySelector('[data-line]'),
            ),
          ),
        { timeout: 10_000, timeoutMsg: 'Diff did not load.' },
      );
      // oxlint-disable-next-line no-await-in-loop
      await setLogicalWindowSize(1280, 800);
      // oxlint-disable-next-line no-await-in-loop
      await run({ currentPath, visualRoot }, appearance);
    }
  } finally {
    await removeFixture(visualRoot);
  }
}

async function captureDialog(
  directory: string,
  breakpoint: string,
  appearance: ScreenshotAppearance,
): Promise<void> {
  await debugAt(breakpoint);
  await saveScreenshot(visualQaDirectory, appearance, `${directory}.png`);
}

describe('視覚確認用スクリーンショット', () => {
  after(async () => {
    if (
      process.env.STELLA_TEST_MODE !== 'vrt' ||
      !shouldCompareVisualInventory({
        mode: process.env.STELLA_TEST_MODE,
        smoke: process.env.STELLA_TEST_SMOKE === 'true',
        focused: process.env.STELLA_VRT_FOCUSED === 'true',
        update: process.env.STELLA_VRT_UPDATE === 'true',
      })
    )
      return;
    expect(await listPngFiles(visualQaDirectory)).toEqual(
      await listPngFiles(join(visualQaDirectory, '..', 'baseline')),
    );
  });

  it('差分を視覚確認用に撮影する @smoke', async function () {
    await withVisualRepository(async (_repository, appearance) => {
      const settings = $('.titlebar-actions button:last-child');
      await settings.click();
      await expect($('.settings-view')).toBeDisplayed();
      await expect($('select[name="diff-layout"]')).toHaveValue('unified');
      await $('button[aria-label="Diff"]').click();
      await expect($('.diff-view')).toBeDisplayed();
      await debugAt('diff-screenshot');
      await saveScreenshot(visualQaDirectory, appearance, join('diff', 'segmented-unified.png'));

      await settings.click();
      await selectSetting('diff-layout', 'split');
      await $('button[aria-label="Diff"]').click();
      await blurActiveElement();
      await saveScreenshot(visualQaDirectory, appearance, join('diff', 'segmented-split.png'));

      await setLogicalWindowSize(1280, 800);
      await settings.click();
      await selectSetting('language', 'ja');
      await $('button[aria-label="変更差分"]').click();
      await saveScreenshot(visualQaDirectory, appearance, join('diff', 'ja.png'));
    });
  });

  it('差分内ターミナルを視覚確認用に撮影する', async function () {
    await withVisualRepository(
      async ({ visualRoot }, appearance) => {
        await writeRepositoryFile(visualRoot, terminalMarkerFile, '');
        await $('.titlebar-actions button:last-child').click();
        await $('button[data-settings-category="terminal"]').click();
        const shell = $('input[name="terminal-shell"]');
        await shell.setValue(join(visualRoot, terminalShellFile));
        await browser.keys(['Enter']);
        await $('button[aria-label="Diff"]').click();

        try {
          const terminalRenderPath = join(visualRoot, terminalRenderFile);
          await browser.keys(['Meta', 'j']);
          await $('.terminal-panel').waitForDisplayed({ timeout: 20_000 });
          await $('.terminal-host .xterm').waitForDisplayed({ timeout: 20_000 });
          await waitForTerminalRender(terminalRenderPath, 0);
          const initialTop = await waitForStableTerminalTop();
          await saveScreenshot(
            visualQaDirectory,
            appearance,
            join('diff', 'terminal', 'single.png'),
          );
          await waitForStableTerminalTop();
          await saveScreenshot(
            visualQaDirectory,
            appearance,
            join('diff', 'terminal', 'bottom-initial.png'),
          );

          await setLogicalWindowSize(1280, 800);
          const rendersBeforeRight = await readTerminalRenderCount(terminalRenderPath);
          await $('.titlebar-actions button:last-child').click();
          await $('button[data-settings-category="terminal"]').click();
          await selectSetting('terminal-position', 'right');
          await $('button[aria-label="Diff"]').click();
          await browser.waitUntil(
            () =>
              browser.execute(
                () =>
                  document
                    .querySelector('.terminal-panel')
                    ?.getAttribute('data-terminal-position') === 'right',
              ),
            { timeout: 20_000, timeoutMsg: 'The terminal dock did not move to the right.' },
          );
          await waitForTerminalRender(terminalRenderPath, rendersBeforeRight);
          await waitForStableTerminalTop();
          await saveScreenshot(
            visualQaDirectory,
            appearance,
            join('diff', 'terminal', 'right.png'),
          );

          const rendersBeforeBottom = await readTerminalRenderCount(terminalRenderPath);
          await $('.titlebar-actions button:last-child').click();
          await $('button[data-settings-category="terminal"]').click();
          await selectSetting('terminal-position', 'bottom');
          await $('button[aria-label="Diff"]').click();
          await browser.waitUntil(
            () =>
              browser.execute(
                () =>
                  document
                    .querySelector('.terminal-panel')
                    ?.getAttribute('data-terminal-position') === 'bottom',
              ),
            { timeout: 20_000, timeoutMsg: 'The terminal dock did not return to the bottom.' },
          );
          await waitForTerminalRender(terminalRenderPath, rendersBeforeBottom);
          const returnedTop = await waitForStableTerminalTop();
          await saveScreenshot(
            visualQaDirectory,
            appearance,
            join('diff', 'terminal', 'bottom-returned.png'),
          );
          await expectTerminalTopToMatch(initialTop, returnedTop);

          await $('button[aria-label="Maximize terminal"]').click();
          await waitForStableTerminalTop();
          await saveScreenshot(
            visualQaDirectory,
            appearance,
            join('diff', 'terminal', 'maximized.png'),
          );
          await $('button[aria-label="Minimize terminal"]').click();

          const add = $('button[aria-label="Add terminal"]');
          await add.click();
          await browser.waitUntil(
            () => browser.execute(() => document.querySelectorAll('.terminal-pane').length === 2),
            { timeout: 20_000, timeoutMsg: 'Two terminal sessions were not displayed.' },
          );
          await waitForStableTerminalTop();
          await saveScreenshot(visualQaDirectory, appearance, join('diff', 'terminal', 'two.png'));

          for (let index = 0; index < 6; index += 1) {
            // oxlint-disable-next-line no-await-in-loop -- タブの更新後に次のセッションを追加する。
            await add.click();
          }
          await browser.waitUntil(
            () =>
              browser.execute(
                () =>
                  document.querySelectorAll('.terminal-tab').length === 8 &&
                  document.querySelectorAll('.terminal-host .xterm').length === 8,
              ),
            { timeout: 20_000, timeoutMsg: 'All terminals did not start.' },
          );
          expect(
            await browser.execute(
              () =>
                document.querySelectorAll('.terminal-tab').length === 8 &&
                document.querySelectorAll('.terminal-host .xterm').length === 8,
            ),
          ).toBe(true);
          await browser.waitUntil(
            async () => {
              try {
                return (await readFile(join(visualRoot, terminalMarkerFile), 'utf8')).length === 8;
              } catch {
                return false;
              }
            },
            { timeout: 20_000, timeoutMsg: 'All terminal shells did not start.' },
          );
          await waitForStableTerminalTop();
          await saveScreenshot(visualQaDirectory, appearance, join('diff', 'terminal', 'all.png'));
        } finally {
          for (;;) {
            // oxlint-disable-next-line no-await-in-loop -- 自然終了の反映後に次のタブを操作する。
            const currentCount = await browser.execute(
              () => document.querySelectorAll('.terminal-tab').length,
            );
            if (currentCount === 0) break;
            const selected = $('.terminal-tab[aria-selected="true"]');
            // oxlint-disable-next-line no-await-in-loop -- 現在のセッションへ入力してテストシェルを自然終了させる。
            await selected.click();
            // oxlint-disable-next-line no-await-in-loop -- 選択中のxterm入力へフォーカスを移す。
            const focused = await browser.execute(() => {
              const tab = document.querySelector<HTMLButtonElement>(
                '.terminal-tab[aria-selected="true"]',
              );
              const paneId = tab?.getAttribute('aria-controls');
              const input = paneId
                ? document
                    .getElementById(paneId)
                    ?.querySelector<HTMLTextAreaElement>('.xterm-helper-textarea')
                : undefined;
              input?.focus();
              return document.activeElement === input;
            });
            expect(focused).toBe(true);
            // oxlint-disable-next-line no-await-in-loop -- フォーカス済みのPTYへ終了用の改行を送る。
            await browser.keys(['Enter']);
            // oxlint-disable-next-line no-await-in-loop -- 自然終了によるタブ削除後に次のセッションを選ぶ。
            await browser.waitUntil(
              () =>
                browser.execute(
                  (expected) => document.querySelectorAll('.terminal-tab').length === expected,
                  currentCount - 1,
                ),
              { timeout: 20_000, timeoutMsg: 'Terminal session was not removed.' },
            );
          }
        }
      },
      async ({ visualRoot }) => {
        await writeExecutableRepositoryFile(
          visualRoot,
          terminalShellFile,
          `#!/bin/sh
script_directory=$(dirname "$0")
printf x >> "$script_directory/${terminalMarkerFile}"
render() {
  printf '\\033[2J\\033[H\\033[?25l'
  printf 'Stella visual terminal\n'
  printf 'Resize redraw is deterministic.\n'
  printf 'The first terminal row must remain visible.\n'
  printf 'ANSI fixture only.\n'
  printf 'x\n' >> "$script_directory/${terminalRenderFile}"
}
trap render WINCH
render
trap 'exit 0' TERM
while :; do
  IFS= read -r _ && exit 0
done
`,
        );
        await writeRepositoryFile(visualRoot, terminalMarkerFile, '');
        await writeRepositoryFile(visualRoot, terminalRenderFile, '');
      },
    );
  });

  it('履歴を視覚確認用に撮影する', async function () {
    await withVisualRepository(
      async ({ currentPath }, appearance) => {
        const mainOid = (await runGit(currentPath, ['rev-parse', 'main'])).trim();
        await $('button[aria-label="History"]').click();
        await expect($('.history-view')).toBeDisplayed();
        const mainCommit = $(`[data-history-commit-oid="${mainOid}"]`);
        await mainCommit.waitForClickable({ timeout: 20_000 });
        await mainCommit.click();
        await browser.waitUntil(
          async () =>
            browser.execute(() =>
              Boolean(
                document
                  .querySelector<HTMLElement>('.diff-surface diffs-container')
                  ?.shadowRoot?.querySelector('[data-line] span'),
              ),
            ),
          { timeout: 10_000, timeoutMsg: 'History syntax highlighting did not load.' },
        );
        await browser.waitUntil(
          async () =>
            browser.execute(() => {
              const images = [
                ...document.querySelectorAll<HTMLImageElement>(
                  '.history-view .image-diff-preview img',
                ),
              ];
              return (
                images.filter((image) => image.alt.endsWith('assets/number-17.svg')).length === 1 &&
                images.filter((image) => image.alt.endsWith('assets/uniform.svg')).length === 2 &&
                images.every(
                  (image) => image.complete && image.naturalWidth > 0 && image.naturalHeight > 0,
                )
              );
            }),
          { timeout: 10_000, timeoutMsg: 'History image previews did not load.' },
        );
        await blurActiveElement();
        await debugAt('history');
        await saveScreenshot(visualQaDirectory, appearance, join('history', 'segmented.png'));
      },
      async ({ currentPath }) => {
        const uniformPath = 'assets/uniform.svg';
        const uniform = await readFile(join(currentPath, uniformPath), 'utf8');
        await writeRepositoryFile(
          currentPath,
          'assets/number-17.svg',
          '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" fill="#005a9c"/><rect x="92" y="45" width="22" height="110" fill="#fff"/><rect x="175" y="45" width="70" height="22" fill="#fff"/><path d="M223 67h22l-48 88h-24z" fill="#fff"/></svg>\n',
        );
        await writeRepositoryFile(
          currentPath,
          uniformPath,
          uniform
            .replace('#ba0021', '#005a9c')
            .replace('Los Angeles Angels', 'Los Angeles Dodgers')
            .replace('ANGELS', 'DODGERS'),
        );
        await runGit(currentPath, ['add', 'README.md', 'assets/number-17.svg', uniformPath]);
        await runGit(currentPath, ['commit', '-m', 'test: add history image previews'], {
          ...process.env,
          GIT_AUTHOR_DATE: historyVisualCommitDate,
          GIT_COMMITTER_DATE: historyVisualCommitDate,
        });
        await writeRepositoryFile(currentPath, 'README.md', '# Stella Visual QA\n\nWorking tree\n');
      },
    );
  });

  it('リポジトリ切替ダイアログを撮影する', async function () {
    await withVisualRepository(async ({ currentPath, visualRoot }, appearance) => {
      const conflictPath = await copyE2EShowcaseRepository(visualRoot, 'stella-conflict');
      await openRepositoryFromSwitcher(conflictPath, 'en');
      await $('.repository-toggle').click();
      await dispatchDoubleClick('[data-switcher-item-label="stella-visual-qa"]');
      await $(`.repository-toggle[data-repository-path="${currentPath}"]`).waitForDisplayed({
        timeout: 10_000,
      });
      await $('.repository-toggle').click();
      await expect($('[role="dialog"] .switcher-list')).toBeDisplayed();
      await debugAt('repository-switcher');
      await saveScreenshot(visualQaDirectory, appearance, join('repositories', 'switcher.png'));
    });
  });

  it('ブランチ切替ダイアログを撮影する', async function () {
    await withVisualRepository(async (_repository, appearance) => {
      await $('.branch-toggle').click();
      await expect($('[role="dialog"] .switcher-list')).toHaveText(
        expect.stringContaining('feature/search'),
      );
      await debugAt('branch-switcher');
      await saveScreenshot(visualQaDirectory, appearance, join('branches', 'switcher.png'));
    });
  });

  it('設定を視覚確認用に撮影する', async function () {
    await withVisualRepository(async (_repository, appearance) => {
      const settings = $('.titlebar-actions button:last-child');
      await settings.click();
      await debugAt('settings');
      await saveScreenshot(visualQaDirectory, appearance, join('settings', 'en.png'));
      expect(
        await browser.execute(
          () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
        ),
      ).toBe(true);

      await $('button[data-settings-category="shortcuts"]').click();
      await expect($('#settings-category-shortcuts-title')).toBeDisplayed();
      await debugAt(`settings-shortcuts-en-${appearance}`);
      await saveScreenshot(visualQaDirectory, appearance, join('settings', 'shortcuts', 'en.png'));
      await $('.shortcut-binding-button').click();
      await expect($('#shortcut-recording-candidate')).toBeDisplayed();
      await debugAt(`settings-shortcuts-dialog-empty-en-${appearance}`);
      await saveScreenshot(
        visualQaDirectory,
        appearance,
        join('settings', 'shortcuts', 'dialog-empty-en.png'),
      );
      await browser.keys(['Meta', 'k']);
      await debugAt(`settings-shortcuts-dialog-candidate-en-${appearance}`);
      await saveScreenshot(
        visualQaDirectory,
        appearance,
        join('settings', 'shortcuts', 'dialog-candidate-en.png'),
      );
      await browser.keys(['Meta', 's']);
      await expect($('[role="alert"]')).toBeDisplayed();
      await debugAt(`settings-shortcuts-dialog-error-en-${appearance}`);
      await saveScreenshot(
        visualQaDirectory,
        appearance,
        join('settings', 'shortcuts', 'dialog-error-en.png'),
      );
      await browser.keys(['Escape']);

      await $('button[data-settings-category="general"]').click();
      await selectSetting('language', 'ja');
      await saveScreenshot(visualQaDirectory, appearance, join('settings', 'ja.png'));
      expect(
        await browser.execute(
          () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
        ),
      ).toBe(true);

      await $('button[data-settings-category="shortcuts"]').click();
      await expect($('#settings-category-shortcuts-title')).toBeDisplayed();
      await debugAt(`settings-shortcuts-ja-${appearance}`);
      await saveScreenshot(visualQaDirectory, appearance, join('settings', 'shortcuts', 'ja.png'));
      await $('.shortcut-binding-button').click();
      await expect($('#shortcut-recording-candidate')).toBeDisplayed();
      await debugAt(`settings-shortcuts-dialog-empty-ja-${appearance}`);
      await saveScreenshot(
        visualQaDirectory,
        appearance,
        join('settings', 'shortcuts', 'dialog-empty-ja.png'),
      );
      await browser.keys(['Meta', 'k']);
      await debugAt(`settings-shortcuts-dialog-candidate-ja-${appearance}`);
      await saveScreenshot(
        visualQaDirectory,
        appearance,
        join('settings', 'shortcuts', 'dialog-candidate-ja.png'),
      );
      await browser.keys(['Meta', 's']);
      await expect($('[role="alert"]')).toBeDisplayed();
      await debugAt(`settings-shortcuts-dialog-error-ja-${appearance}`);
      await saveScreenshot(
        visualQaDirectory,
        appearance,
        join('settings', 'shortcuts', 'dialog-error-ja.png'),
      );
      await browser.keys(['Escape']);
    });
  });

  it('Git設定のブランチ名プレフィックスを視覚確認用に撮影する', async function () {
    await withVisualRepository(async (_repository, appearance) => {
      await $('.titlebar-actions button:last-child').click();
      await $('button[data-settings-category="git"]').click();
      const branchNamePrefix = $('input[name="branch-name-prefix"]');
      await expect(branchNamePrefix).toHaveValue('feature/');
      await debugAt(`settings-git-branch-name-prefix-${appearance}`);
      await saveScreenshot(
        visualQaDirectory,
        appearance,
        join('settings', 'git', 'branch-name-prefix.png'),
      );
    });
  });

  it('ターミナル設定の自動表示を視覚確認用に撮影する', async function () {
    await withVisualRepository(async (_repository, appearance) => {
      await $('.titlebar-actions button:last-child').click();
      await $('button[data-settings-category="terminal"]').click();
      await expect($('select[name="terminal-auto-open"]')).toHaveValue('disabled');
      await selectSetting('terminal-auto-open', 'enabled');
      await debugAt(`settings-terminal-auto-open-${appearance}`);
      await saveScreenshot(
        visualQaDirectory,
        appearance,
        join('settings', 'terminal', 'auto-open.png'),
      );
    });
  });

  it('活動を視覚確認用に撮影する', async function () {
    await withVisualRepository(async ({ currentPath }, appearance) => {
      // 基底フィクスチャの日付に時計を固定し、撮影時刻による画像差分を防ぐ。
      const screenshotNow = new Date(
        (await runGit(currentPath, ['log', '-1', '--format=%cI'])).trim(),
      ).toISOString();
      await browser.execute((now) => {
        const fixedTime = Date.parse(now);
        window.Date = new Proxy(Date, {
          apply: (target) => new target(fixedTime).toString(),
          construct: (target, args) =>
            Reflect.construct(target, args.length === 0 ? [fixedTime] : args),
          get: (target, property, receiver) =>
            property === 'now' ? () => fixedTime : Reflect.get(target, property, receiver),
        });
      }, screenshotNow);
      await $('button[aria-label="Activity"]').click();
      await expect($('.activity-view')).toBeDisplayed();
      await browser.waitUntil(
        async () =>
          browser.execute(
            () => document.querySelectorAll('.activity-chart-data tbody tr').length > 0,
          ),
        { timeout: 10_000, timeoutMsg: 'Commit activity data did not load.' },
      );
      await $('.activity-chart .recharts-surface').waitForDisplayed({ timeout: 10_000 });
      await debugAt(`activity-${appearance}`);
      await saveScreenshot(visualQaDirectory, appearance, join('activity', 'en.png'));
    });
  });

  it('空のリポジトリ一覧を撮影する', async function () {
    if (!screenshotMode) return;
    for (const appearance of SCREENSHOT_APPEARANCES) {
      // 外観ごとに初期状態を復元して同じ画面を撮影するため直列に実行する。
      // oxlint-disable-next-line no-await-in-loop
      await resetApp({ language: 'en', appearance });
      // oxlint-disable-next-line no-await-in-loop
      await expect($('.repository-landing')).toBeDisplayed();
      // oxlint-disable-next-line no-await-in-loop
      await debugAt(`repository-list-empty-${appearance}`);
      // oxlint-disable-next-line no-await-in-loop
      await saveScreenshot(
        visualQaDirectory,
        appearance,
        join('repositories', 'landing', 'empty.png'),
      );
    }
  });

  it('リポジトリ追加ダイアログを撮影する', async function () {
    if (!screenshotMode) return;
    for (const appearance of SCREENSHOT_APPEARANCES) {
      // 外観ごとに初期状態を復元して同じダイアログを撮影するため直列に実行する。
      // oxlint-disable-next-line no-await-in-loop
      await resetApp({ language: 'en', appearance });
      // oxlint-disable-next-line no-await-in-loop
      await $('button=Add').click();
      // oxlint-disable-next-line no-await-in-loop
      await expect($('[role="dialog"][aria-labelledby="add-repository-title"]')).toBeDisplayed();
      // oxlint-disable-next-line no-await-in-loop
      await debugAt(`add-repository-dialog-${appearance}`);
      // oxlint-disable-next-line no-await-in-loop
      await saveScreenshot(visualQaDirectory, appearance, join('repositories', 'add.png'));
    }
  });

  it('Commitダイアログを撮影する', async function () {
    await withVisualRepository(async (_repository, appearance) => {
      const commit = $('.diff-action-bar .diff-action-button[aria-label="Commit"]');
      await commit.waitForClickable({ timeout: 10_000 });
      await commit.click();
      await expect($('[role="dialog"][aria-labelledby="commit-dialog-title"]')).toBeDisplayed();
      await captureDialog('diff/dialogs/commit', 'commit-dialog', appearance);
    });
  });

  it('コミット操作の進捗ダイアログを撮影する', async function () {
    await withVisualRepository(
      async (_repository, appearance) => {
        const commit = $('.diff-action-bar .diff-action-button[aria-label="Commit"]');
        await commit.waitForClickable({ timeout: 10_000 });
        await commit.click();
        const commitDialog = $('[role="dialog"][aria-labelledby="commit-dialog-title"]');
        await commitDialog.waitForDisplayed({ timeout: 10_000 });
        await commitDialog
          .$('[data-commit-field="description"]')
          .setValue('Capture operation progress');
        await commitDialog.$('.commit-form button[type="submit"]').click();

        const operationProgress = $('[role="dialog"]:has(.operation-progress-dialog)');
        try {
          await operationProgress.waitForDisplayed({ timeout: 10_000 });
          await expect(operationProgress.$('h2')).toHaveText('Commit');
          await expect(operationProgress).toHaveText(expect.stringContaining('stella-visual-qa'));
          await expect(operationProgress.$('progress[aria-label="Commit"]')).toExist();
          await expect(operationProgress.$('progress[aria-label="Commit"]')).not.toHaveAttribute(
            'value',
          );
          await expect(operationProgress.$('.operation-progress-track')).toBeDisplayed();
          const cancel = operationProgress.$('button=Cancel');
          await cancel.waitForClickable({ timeout: 10_000 });
          await expect(operationProgress.$('.operation-progress-summary')).toHaveText(
            'Operation in progress',
          );
          await captureDialog(
            'diff/dialogs/operation-progress',
            'operation-progress-dialog',
            appearance,
          );
        } finally {
          const cancel = operationProgress.$('button=Cancel');
          if (await cancel.isExisting()) {
            await cancel.click();
            await operationProgress.waitForExist({ reverse: true, timeout: 10_000 });
          }
        }
      },
      async ({ currentPath }) => {
        await writeExecutableRepositoryFile(
          currentPath,
          '.git/hooks/commit-msg',
          '#!/bin/sh\nsleep 300\n',
        );
        await runGit(currentPath, ['add', '--', 'README.md']);
      },
    );
  });

  it('Pullダイアログを撮影する', async function () {
    await withVisualRepository(async ({ currentPath, visualRoot }, appearance) => {
      await ensureLocalBareRemote(currentPath, join(visualRoot, 'visual-remote.git'));
      await browser.execute(() => window.dispatchEvent(new Event('focus')));
      await $('.diff-action-bar .diff-action-button[aria-label="Pull"]').click();
      const dialog = $('[role="dialog"][aria-labelledby="pull-dialog-title"]');
      await expect(dialog).toBeDisplayed();
      await expect(dialog.$('select')).toHaveValue('origin/main');
      await captureDialog('diff/dialogs/pull', 'pull-dialog', appearance);
    });
  });

  it('Pushダイアログを撮影する', async function () {
    await withVisualRepository(async ({ currentPath, visualRoot }, appearance) => {
      await ensureLocalBareRemote(currentPath, join(visualRoot, 'visual-remote.git'));
      await browser.execute(() => window.dispatchEvent(new Event('focus')));
      await $('.diff-action-bar .diff-action-button[aria-label="Push"]').click();
      const dialog = $('[role="dialog"][aria-labelledby="push-dialog-title"]');
      await expect(dialog).toBeDisplayed();
      await expect(dialog.$('select')).toHaveValue('origin');
      await captureDialog('diff/dialogs/push', 'push-dialog', appearance);
    });
  });

  it('Branch作成ダイアログを撮影する', async function () {
    await withVisualRepository(async (_repository, appearance) => {
      await $('.branch-toggle').click();
      const switcher = $('[role="dialog"][aria-labelledby]');
      await switcher.$('[role="option"][aria-current="true"]').click();
      const create = switcher.$('button=Create');
      await create.waitForEnabled();
      await create.click();
      await expect($('[role="dialog"][aria-labelledby="create-branch-title"]')).toBeDisplayed();
      await captureDialog('branches/dialogs/create', 'create-branch-dialog', appearance);
    });
  });

  it('Tag作成ダイアログを撮影する', async function () {
    await withVisualRepository(async ({ currentPath }, appearance) => {
      const mainOid = (await runGit(currentPath, ['rev-parse', 'main'])).trim();
      await $('button[aria-label="History"]').click();
      const mainCommit = $(`[data-history-commit-oid="${mainOid}"]`);
      await mainCommit.waitForClickable({ timeout: 20_000 });
      await mainCommit.click();
      const actions = $('.history-commit-item.is-current .history-action-trigger');
      await actions.waitForEnabled({ timeout: 20_000 });
      await actions.click();
      await $('[role="menu"]').$('button=Create Tag').click();
      await expect($('[role="dialog"][aria-labelledby="history-createTag-title"]')).toBeDisplayed();
      await captureDialog('history/dialogs/create-tag', 'history-tag-dialog', appearance);
    });
  });

  it('リポジトリ情報ダイアログを撮影する', async function () {
    await withVisualRepository(async (_repository, appearance) => {
      await $('.repository-toggle').click();
      const switcher = $('[role="dialog"]');
      await switcher.$('[role="option"][aria-current="true"] + .switcher-action-trigger').click();
      await $('button=Change Repository Information').click();
      await expect($('[role="dialog"][aria-labelledby="remote-manager-title"]')).toBeDisplayed();
      await captureDialog('repositories/dialogs/information', 'remote-manager-dialog', appearance);
    });
  });

  it('リポジトリ一覧を撮影する', async function () {
    if (!screenshotMode) return;
    const visualRoot = await createFixtureDirectory('visual-list');
    const extraRepositoryPaths: string[] = [];
    try {
      const currentPath = await copyE2EShowcaseRepository(visualRoot, 'stella-visual-qa');
      const conflictPath = await copyE2EShowcaseRepository(visualRoot, 'stella-conflict');
      const manualPath = await copyE2EShowcaseRepository(visualRoot, 'stella-manual');
      extraRepositoryPaths.push(
        ...(await Promise.all(
          Array.from({ length: 9 }, (_, index) =>
            createEmptyRepository(`stella-visual-list-${index + 1}`),
          ),
        )),
      );
      for (const appearance of SCREENSHOT_APPEARANCES) {
        // 外観ごとに初期状態を復元して同じ一覧状態を撮影するため直列に実行する。
        // oxlint-disable-next-line no-await-in-loop
        await resetApp({
          language: 'en',
          appearance,
          registeredRepoPaths: [manualPath, conflictPath, currentPath, ...extraRepositoryPaths],
        });
        // oxlint-disable-next-line no-await-in-loop
        await $('.registered-repositories').waitForDisplayed({ timeout: 10_000 });
        expect(
          // oxlint-disable-next-line no-await-in-loop
          await browser.execute(() => {
            const list = document.querySelector<HTMLElement>('.registered-repositories');
            return list ? list.scrollHeight > list.clientHeight : false;
          }),
        ).toBe(true);
        // oxlint-disable-next-line no-await-in-loop
        const tenthRowMetrics = await browser.execute(() => {
          const list = document.querySelector<HTMLElement>('.registered-repositories')!;
          const tenthRow = list.children.item(9)!;
          const listRect = list.getBoundingClientRect();
          return {
            contentBottom:
              listRect.bottom - Number.parseFloat(getComputedStyle(list).borderBottomWidth),
            rowBottom: tenthRow.getBoundingClientRect().bottom,
          };
        });
        expect(tenthRowMetrics.rowBottom).toBeLessThanOrEqual(tenthRowMetrics.contentBottom);
        // oxlint-disable-next-line no-await-in-loop
        await debugAt(`repository-list-${appearance}`);
        // oxlint-disable-next-line no-await-in-loop
        await saveScreenshot(
          visualQaDirectory,
          appearance,
          join('repositories', 'list', 'populated.png'),
        );

        // oxlint-disable-next-line no-await-in-loop
        await setLogicalWindowSize(1280, 800);
        // oxlint-disable-next-line no-await-in-loop
        await $('.registered-repositories .switcher-option').moveTo();
        // oxlint-disable-next-line no-await-in-loop
        await saveScreenshot(
          visualQaDirectory,
          appearance,
          join('repositories', 'list', 'hover.png'),
        );
        // oxlint-disable-next-line no-await-in-loop
        await $('.registered-repositories .switcher-action-trigger').click();
        // oxlint-disable-next-line no-await-in-loop
        await saveScreenshot(
          visualQaDirectory,
          appearance,
          join('repositories', 'list', 'selected.png'),
        );
      }
    } finally {
      await Promise.all(extraRepositoryPaths.map(removeFixture));
      await removeFixture(visualRoot);
    }
  });
});
