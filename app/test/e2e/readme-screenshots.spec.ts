import { $, browser, expect } from '@wdio/globals';
import '@wdio/tauri-service';
import { join } from 'node:path';

import {
  SCREENSHOT_APPEARANCES,
  debugAt,
  openRepository,
  resetApp,
  saveScreenshot,
  selectSetting,
  type ScreenshotAppearance,
} from './support/app.js';
import {
  createFixtureDirectory,
  removeFixture,
  runGit,
  writeExecutableRepositoryFile,
} from './support/fixtures.js';
import { copyE2EShowcaseRepository } from './support/showcaseRepository.js';

const screenshotMode = process.env.STELLA_TEST_MODE === 'scr';
const outputDirectory = process.env.STELLA_SCREENSHOT_OUTPUT ?? 'screenshots';

async function waitForDiff(): Promise<void> {
  await browser.waitUntil(
    async () =>
      browser.execute(() =>
        Boolean(
          document
            .querySelector<HTMLElement>('.diff-surface diffs-container')
            ?.shadowRoot?.querySelector('[data-line]'),
        ),
      ),
    { timeout: 10_000, timeoutMsg: '差分が表示されませんでした。' },
  );
}

async function waitForAddedAndDeletedLines(): Promise<void> {
  await browser.waitUntil(
    async () =>
      browser.execute(() => {
        let hasAddition = false;
        let hasDeletion = false;
        document.querySelectorAll<HTMLElement>('.diff-surface diffs-container').forEach((host) => {
          hasAddition ||= Boolean(
            host.shadowRoot?.querySelector("[data-line-type='change-addition']"),
          );
          hasDeletion ||= Boolean(
            host.shadowRoot?.querySelector("[data-line-type='change-deletion']"),
          );
        });
        return hasAddition && hasDeletion;
      }),
    { timeout: 10_000, timeoutMsg: '追加行と削除行が両方表示されませんでした。' },
  );
}

async function blurActiveElement(): Promise<void> {
  await browser.execute(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
}

async function recordStageActivity(path: string): Promise<void> {
  const stage = $(`input[aria-label="ステージ ${path}"]`);
  await stage.waitForClickable({ timeout: 10_000 });
  await stage.click();
  const unstage = $(`input[aria-label="ステージ解除 ${path}"]`);
  await unstage.waitForClickable({ timeout: 10_000 });
  await unstage.click();
  await $(`input[aria-label="ステージ ${path}"]`).waitForDisplayed({ timeout: 20_000 });
}

async function recordScreenshotActivity(): Promise<void> {
  for (const path of [
    'src/records.ts',
    'README.md',
    'tests/records.test.ts',
    'tests/fifty-fifty.test.ts',
    'src/career.ts',
  ]) {
    // StageとUnstageは同じ画面状態を順番に更新するため直列に実行する。
    // oxlint-disable-next-line no-await-in-loop
    await recordStageActivity(path);
  }
}

async function prepareDiffScreenshot(): Promise<void> {
  await recordScreenshotActivity();
  await $('button[aria-label="設定"]').click();
  await $('#settings-title').waitForDisplayed({ timeout: 10_000 });
  await $('button[data-settings-category="diff"]').click();
  await selectSetting('stage-display', 'hide');
  await $('button[aria-label="変更差分"]').click();
  await expect($('.diff-view')).toBeDisplayed();
  await expect($('.change-groups')).toHaveElementClass('is-stage-hidden');
  await expect($('.stage-toggle')).not.toExist();

  const records = $('button.change-row[aria-label$="src/records.ts"]');
  await records.click();
  await expect(records).toHaveAttribute('aria-current', 'true');
  await waitForDiff();
  await waitForAddedAndDeletedLines();
}

async function withReadmeRepository(
  run: (
    repositoryPath: string,
    appearance: ScreenshotAppearance,
    fixtureRoot: string,
  ) => Promise<void>,
): Promise<void> {
  if (!screenshotMode) return;
  const fixtureRoot = await createFixtureDirectory('readme-screenshots');
  try {
    const repositoryPath = await copyE2EShowcaseRepository(fixtureRoot, 'major-league-baseball', {
      preserveChanges: true,
    });
    for (const appearance of SCREENSHOT_APPEARANCES) {
      // 外観ごとに初期状態を復元して同じ操作を撮影するため直列に実行する。
      // oxlint-disable-next-line no-await-in-loop
      await resetApp({ language: 'ja', appearance, splitStageView: true });
      // oxlint-disable-next-line no-await-in-loop
      await openRepository(repositoryPath);
      // oxlint-disable-next-line no-await-in-loop
      await run(repositoryPath, appearance, fixtureRoot);
    }
  } finally {
    await removeFixture(fixtureRoot);
  }
}

describe('README用スクリーンショット', () => {
  it('履歴を撮影する', async function () {
    await withReadmeRepository(async (_repositoryPath, appearance) => {
      await $('button[aria-label="変更履歴"]').click();
      await expect($('.history-view')).toBeDisplayed();
      const worldSeriesSelected = await browser.execute(() => {
        const row = [
          ...document.querySelectorAll<HTMLButtonElement>('.history-commit-item > .commit-row'),
        ].find((candidate) =>
          candidate.textContent?.includes('feat: ドジャースがワールドシリーズ2連覇'),
        );
        row?.click();
        return Boolean(row);
      });
      expect(worldSeriesSelected).toBe(true);
      await expect($('.commit-detail-pane')).toHaveText(
        expect.stringContaining('feat: ドジャースがワールドシリーズ2連覇'),
      );
      await expect($('.commit-detail-pane')).toHaveText(
        expect.stringContaining('2025/11/02 13:08'),
      );
      await waitForDiff();
      await waitForAddedAndDeletedLines();
      await blurActiveElement();
      await debugAt('history');
      await saveScreenshot(outputDirectory, appearance, join('history', 'history.png'));
    });
  });

  it('差分を撮影する', async function () {
    await withReadmeRepository(async (_repositoryPath, appearance, fixtureRoot) => {
      const terminalShell = '.stella-readme-terminal-shell';
      await writeExecutableRepositoryFile(
        fixtureRoot,
        terminalShell,
        `#!/bin/sh
printf '\\033]0;zsh\\007'
printf 'major-league-baseball %% '
trap 'exit 0' TERM
read -r _ || exit 0
`,
      );
      await $('button[aria-label="設定"]').click();
      await $('button[data-settings-category="terminal"]').click();
      const shell = $('input[name="terminal-shell"]');
      await shell.setValue(join(fixtureRoot, terminalShell));
      await browser.keys(['Enter']);
      await $('button[aria-label="変更差分"]').click();

      await prepareDiffScreenshot();
      const dodgersRoster = $(
        'button.change-row[aria-label$="src/teams/dodgers/shohei-ohtani.ts"]',
      );
      await dodgersRoster.click();
      await expect(dodgersRoster).toHaveAttribute('aria-current', 'true');
      await expect($('#selected-file-title')).toHaveText('src/teams/dodgers/shohei-ohtani.ts');
      await waitForDiff();
      await browser.execute(() => {
        const root = document.querySelector<HTMLElement>(
          '.diff-surface diffs-container',
        )?.shadowRoot;
        const lineNumber = [
          ...(root?.querySelectorAll<HTMLElement>('[data-column-number]') ?? []),
        ].find((element) => element.textContent?.trim() === '17');
        if (!lineNumber) throw new Error('差分の17行目が見つかりません。');
        lineNumber.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true }));
      });
      await browser.waitUntil(
        async () =>
          browser.execute(() => {
            const root = document.querySelector<HTMLElement>(
              '.diff-surface diffs-container',
            )?.shadowRoot;
            return [...(root?.querySelectorAll<HTMLElement>('[data-selected-line]') ?? [])].some(
              (element) => element.textContent?.trim() === '17',
            );
          }),
        { timeout: 10_000, timeoutMsg: '差分の17行目を選択できませんでした。' },
      );
      await $('.diff-file-toolbar .file-view-mode-toggle').click();
      const editor = $('.file-editor-pane');
      await editor.waitForDisplayed({ timeout: 10_000 });
      await expect(editor.$('[role="textbox"]')).toHaveAttribute(
        'aria-label',
        'src/teams/dodgers/shohei-ohtani.tsを編集',
      );
      await expect(editor.$('.cm-activeLineGutter')).toHaveText('17');

      try {
        await browser.keys(['Meta', 'j']);
        await $('.terminal-panel').waitForDisplayed({ timeout: 20_000 });
        await $('.terminal-host .xterm').waitForDisplayed({ timeout: 20_000 });
        await expect($('.terminal-tab-name')).toHaveText('zsh');
        // OSCタイトルの反映後、同じ出力に含まれるWebGL描画の完了を待つ。
        await browser.pause(250);
        await blurActiveElement();
        await debugAt('diff-editor-terminal');
        await saveScreenshot(outputDirectory, appearance, join('diff', 'diff.png'));
      } finally {
        await $('.terminal-host .xterm-helper-textarea').click();
        await browser.keys(['Enter']);
        await $('.terminal-panel').waitForExist({ reverse: true, timeout: 20_000 });
      }
    });
  });

  it('活動を撮影する', async function () {
    await withReadmeRepository(async (repositoryPath, appearance) => {
      // 基底フィクスチャの日付に時計を固定し、撮影時刻による画像差分を防ぐ。
      const commitDates = (await runGit(repositoryPath, ['log', '--all', '--format=%cI']))
        .trim()
        .split('\n')
        .map((value) => Date.parse(value));
      const screenshotNow = new Date(Math.max(...commitDates)).toISOString();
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
      await recordScreenshotActivity();
      await $('button[aria-label="アクティビティ"]').click();
      await expect($('.activity-view')).toBeDisplayed();
      await browser.waitUntil(
        async () =>
          (await browser.execute(
            () => document.querySelectorAll('.activity-list tbody tr').length,
          )) >= 10,
        { timeout: 10_000, timeoutMsg: '活動の操作一覧が10件まで揃いませんでした。' },
      );
      expect(
        await browser.execute((now) => {
          const timestamps = [...document.querySelectorAll<HTMLTimeElement>('.activity-view time')];
          return timestamps.length >= 10 && timestamps.every((time) => time.dateTime === now);
        }, screenshotNow),
      ).toBe(true);
      await browser.waitUntil(
        async () => /[1-9]\d*件/.test(await $('.activity-chart-data').getText()),
        { timeout: 10_000, timeoutMsg: '活動の初期集計が完了しませんでした。' },
      );
      await browser.execute(() => {
        const range = document.querySelector<HTMLSelectElement>('select[aria-label="活動の期間"]');
        if (!range) throw new Error('活動の期間が見つかりません。');
        range.value = '1y';
        range.dispatchEvent(new Event('change', { bubbles: true }));
      });
      await browser.waitUntil(
        async () =>
          browser.execute(
            () =>
              document.querySelector<HTMLSelectElement>('select[aria-label="活動の期間"]')
                ?.value === '1y' &&
              document.querySelector<HTMLSelectElement>('select[aria-label="活動の指標"]')
                ?.value === 'commits' &&
              document.querySelector('.activity-chart-data')?.textContent?.includes('件') === true,
          ),
        { timeout: 10_000, timeoutMsg: '1年のコミット集計が整いませんでした。' },
      );
      await $('.activity-chart .recharts-surface').waitForDisplayed({ timeout: 10_000 });
      await browser.pause(1_000);
      const barHeights = await browser.execute(() =>
        [...document.querySelectorAll<SVGPathElement>('.activity-chart .recharts-rectangle')].map(
          (bar) => bar.getBoundingClientRect().height,
        ),
      );
      expect(barHeights).toHaveLength(13);
      expect(barHeights.every((height) => height > 0)).toBe(true);
      expect(barHeights.at(-1)).toBeGreaterThan(barHeights[0]! * 10);
      await browser.execute(() => {
        const accent = getComputedStyle(document.documentElement)
          .getPropertyValue('--accent')
          .trim();
        document
          .querySelectorAll<SVGPathElement>('.activity-chart .recharts-rectangle')
          .forEach((bar) => bar.setAttribute('fill', accent));
      });
      await blurActiveElement();
      await debugAt('activity');
      await saveScreenshot(outputDirectory, appearance, join('activity', 'activity.png'));
    });
  });

  it('設定を撮影する', async function () {
    await withReadmeRepository(async (_repositoryPath, appearance) => {
      await $('button[aria-label="設定"]').click();
      await $('#settings-title').waitForDisplayed({ timeout: 10_000 });
      await $('button[data-settings-category="editor"]').click();
      await $('#settings-category-editor-title').waitForDisplayed({ timeout: 10_000 });
      await expect($('#settings-category-editor-title')).toBeDisplayed();
      await blurActiveElement();
      await debugAt('settings');
      await saveScreenshot(outputDirectory, appearance, join('settings', 'settings.png'));
    });
  });
});
