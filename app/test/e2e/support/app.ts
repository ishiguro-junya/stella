import { $, browser, expect } from '@wdio/globals';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

type Language = 'en' | 'ja';
export type ScreenshotAppearance = 'light' | 'dark';
type Appearance = 'system' | ScreenshotAppearance;
type FontSize = 80 | 90 | 100 | 110 | 120;
type UiFont = 'system' | 'hiraginoSans' | 'helveticaNeue' | 'avenirNext';
type CodeFont = 'sfMono' | 'menlo' | 'monaco';

export const SCREENSHOT_APPEARANCES: readonly ScreenshotAppearance[] = ['light', 'dark'];
const SCREENSHOT_SIZE = { width: 1280, height: 800 } as const;

export interface ScreenshotCrop {
  height: number;
  width: number;
  x: number;
  y: number;
}

interface ScreenshotPixelDifference {
  changedPixels: number;
  dimensionsMatch: boolean;
  foregroundPixels: number;
  totalPixels: number;
}

export async function compareScreenshotPixels(
  baseline: string,
  current: string,
  options: {
    backgroundSelector?: string;
    crop?: ScreenshotCrop;
    maxChannelDifference: number;
  },
): Promise<ScreenshotPixelDifference> {
  return browser.execute(
    async ({ baselineData, currentData, comparison }) => {
      // oxlint-disable-next-line unicorn/consistent-function-scoping -- Browser execution cannot reference module helpers.
      const load = (data: string): Promise<HTMLImageElement> =>
        new Promise((resolve, reject) => {
          const image = new Image();
          image.addEventListener('load', () => resolve(image), { once: true });
          image.addEventListener('error', () => reject(new Error('画像を読み込めませんでした。')), {
            once: true,
          });
          image.src = `data:image/png;base64,${data}`;
        });
      const [baselineImage, currentImage] = await Promise.all([
        load(baselineData),
        load(currentData),
      ]);
      if (
        baselineImage.naturalWidth !== currentImage.naturalWidth ||
        baselineImage.naturalHeight !== currentImage.naturalHeight
      ) {
        return {
          changedPixels: 0,
          dimensionsMatch: false,
          foregroundPixels: 0,
          totalPixels: 1,
        };
      }

      const crop = comparison.crop ?? {
        height: baselineImage.naturalHeight,
        width: baselineImage.naturalWidth,
        x: 0,
        y: 0,
      };
      const canvas = document.createElement('canvas');
      canvas.width = crop.width;
      canvas.height = crop.height;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (!context) throw new Error('画像比較用Canvasを作成できませんでした。');
      context.drawImage(
        baselineImage,
        crop.x,
        crop.y,
        crop.width,
        crop.height,
        0,
        0,
        crop.width,
        crop.height,
      );
      const baselinePixels = context.getImageData(0, 0, crop.width, crop.height).data;
      context.clearRect(0, 0, crop.width, crop.height);
      context.drawImage(
        currentImage,
        crop.x,
        crop.y,
        crop.width,
        crop.height,
        0,
        0,
        crop.width,
        crop.height,
      );
      const currentPixels = context.getImageData(0, 0, crop.width, crop.height).data;

      let background: Uint8ClampedArray | undefined;
      if (comparison.backgroundSelector) {
        const backgroundElement = document.querySelector<HTMLElement>(
          comparison.backgroundSelector,
        );
        if (!backgroundElement) throw new Error('背景色の取得対象が見つかりませんでした。');
        context.clearRect(0, 0, 1, 1);
        context.fillStyle = getComputedStyle(backgroundElement).backgroundColor;
        context.fillRect(0, 0, 1, 1);
        background = context.getImageData(0, 0, 1, 1).data;
      }

      let changedPixels = 0;
      let foregroundPixels = 0;
      for (let index = 0; index < baselinePixels.length; index += 4) {
        if (
          Math.max(
            Math.abs(baselinePixels[index]! - currentPixels[index]!),
            Math.abs(baselinePixels[index + 1]! - currentPixels[index + 1]!),
            Math.abs(baselinePixels[index + 2]! - currentPixels[index + 2]!),
            Math.abs(baselinePixels[index + 3]! - currentPixels[index + 3]!),
          ) > comparison.maxChannelDifference
        )
          changedPixels += 1;
        if (
          background &&
          (currentPixels[index] !== background[0] ||
            currentPixels[index + 1] !== background[1] ||
            currentPixels[index + 2] !== background[2])
        )
          foregroundPixels += 1;
      }
      return {
        changedPixels,
        dimensionsMatch: true,
        foregroundPixels,
        totalPixels: crop.width * crop.height,
      };
    },
    { baselineData: baseline, currentData: current, comparison: options },
  );
}

export async function debugAt(name: string): Promise<void> {
  if (process.env.STELLA_E2E_BREAKPOINT === name) await browser.debug();
}

interface ResetAppOptions {
  language?: Language;
  appearance?: Appearance;
  fontSize?: FontSize;
  uiFont?: UiFont;
  codeFont?: CodeFont;
  automaticUpdateChecks?: boolean;
  splitStageView?: boolean;
  useConventionalCommits?: boolean;
  stickyFileHeaders?: boolean;
  editorLineWrapping?: boolean;
  editorWrapColumn?: number;
  branchNamePrefix?: string;
  terminalOpenOnRepositoryOpen?: boolean;
  terminalShell?: string;
  registeredRepoPaths?: string[];
}

export async function setLogicalWindowSize(width: number, height: number): Promise<number> {
  const scaleFactor = await browser.execute(() => window.devicePixelRatio);
  await browser.setWindowSize(Math.round(width * scaleFactor), Math.round(height * scaleFactor));
  return scaleFactor;
}

export async function installHeadlessAnimationDriver(): Promise<void> {
  if (process.env.STELLA_E2E_HEADLESS === 'false') return;

  await browser.execute(() => {
    // 非表示のWebViewではフレームとタイマーが間引かれるため、E2E中だけタスクで進める。
    const style = document.createElement('style');
    style.textContent = '* { animation: none !important; }';
    document.head.append(style);
    const callbacks = new Map<number, FrameRequestCallback>();
    let nextHandle = 0;
    window.requestAnimationFrame = (callback) => {
      const handle = --nextHandle;
      callbacks.set(handle, callback);
      queueMicrotask(() => {
        const nextCallback = callbacks.get(handle);
        if (!nextCallback) return;
        callbacks.delete(handle);
        nextCallback(performance.now());
      });
      return handle;
    };
    window.cancelAnimationFrame = (handle) => {
      callbacks.delete(handle);
    };
  });
}

export async function resetApp(options: ResetAppOptions = {}): Promise<void> {
  const preferences = {
    version: 1,
    appearance: options.appearance ?? 'system',
    language: options.language ?? 'ja',
    fontSize: options.fontSize ?? 100,
    uiFont: options.uiFont ?? 'system',
    codeFont: options.codeFont ?? 'sfMono',
    automaticUpdateChecks: options.automaticUpdateChecks ?? true,
    diffStyle: 'unified',
    splitStageView: options.splitStageView ?? false,
    useConventionalCommits: options.useConventionalCommits ?? false,
    stickyFileHeaders: options.stickyFileHeaders ?? false,
    editorLineWrapping: options.editorLineWrapping ?? false,
    editorWrapColumn: options.editorWrapColumn ?? 120,
    branchNamePrefix: options.branchNamePrefix ?? 'feature/',
    terminal: {
      openOnRepositoryOpen: options.terminalOpenOnRepositoryOpen ?? false,
      position: 'bottom',
      display: 'split',
      shell: options.terminalShell ?? '',
      startupScript: '',
      scrollback: 10000,
    },
    repositoryTerminals: {},
    registeredRepoPaths: options.registeredRepoPaths ?? [],
    repositoryNames: {},
    paneWidths: {
      diff: { left: 360, right: 336 },
      history: { left: 472 },
      activity: { left: 590 },
    },
    commitDrafts: {},
  };

  await browser.execute((nextPreferences) => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem('stella.preferences.v1', JSON.stringify(nextPreferences));
  }, preferences);
  await browser.refresh();
  await setLogicalWindowSize(SCREENSHOT_SIZE.width, SCREENSHOT_SIZE.height);
  await $('[data-testid="app-shell"]').waitForDisplayed({ timeout: 10_000 });
  await installHeadlessAnimationDriver();
}

export async function selectSetting(name: string, value: string): Promise<void> {
  const changed = await browser.execute(
    ({ settingName, settingValue }) => {
      const select = document.querySelector<HTMLSelectElement>(`select[name="${settingName}"]`);
      if (!select) return false;
      if (![...select.options].some((option) => option.value === settingValue)) return false;
      select.value = settingValue;
      select.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    },
    { settingName: name, settingValue: value },
  );
  expect(changed).toBe(true);
}

export async function expectInteractiveSelectedColors(
  selector: string,
  options: {
    foreground?: readonly string[];
    mutedForeground?: readonly string[];
    palette?: 'accent' | 'neutral';
  } = {},
): Promise<void> {
  const result = await browser.execute(
    ({ targetSelector, foregroundSelectors, mutedForegroundSelectors, palette }) => {
      const target = document.querySelector<HTMLElement>(targetSelector);
      if (!target) return { missing: [targetSelector] };

      const primaryProbe = document.createElement('button');
      if (palette === 'accent') primaryProbe.className = 'primary';
      else {
        primaryProbe.style.background = 'var(--list-selection-surface)';
        primaryProbe.style.color = 'var(--text-primary)';
      }
      primaryProbe.style.position = 'fixed';
      primaryProbe.style.visibility = 'hidden';
      const mutedProbe = document.createElement('span');
      mutedProbe.style.color =
        palette === 'accent'
          ? 'var(--interactive-selected-muted-foreground)'
          : 'var(--text-secondary)';
      primaryProbe.append(mutedProbe);
      document.body.append(primaryProbe);

      const targetStyle = getComputedStyle(target);
      const primaryStyle = getComputedStyle(primaryProbe);
      const expectedMutedForeground = getComputedStyle(mutedProbe).color;
      const foreground = foregroundSelectors.map((childSelector) => {
        const child = target.querySelector<HTMLElement>(childSelector);
        return [childSelector, child ? getComputedStyle(child).color : undefined] as const;
      });
      const mutedForeground = mutedForegroundSelectors.map((childSelector) => {
        const child = target.querySelector<HTMLElement>(childSelector);
        return [childSelector, child ? getComputedStyle(child).color : undefined] as const;
      });
      const computed = {
        missing: [...foreground, ...mutedForeground]
          .filter(([, color]) => color === undefined)
          .map(([childSelector]) => childSelector),
        background: targetStyle.backgroundColor,
        selectedForeground: targetStyle.color,
        expectedBackground: primaryStyle.backgroundColor,
        expectedForeground: primaryStyle.color,
        expectedMutedForeground,
        foregroundChildren: foreground.map(
          ([childSelector, color]) => [childSelector, color] as const,
        ),
        mutedForegroundChildren: mutedForeground.map(
          ([childSelector, color]) => [childSelector, color] as const,
        ),
      };
      primaryProbe.remove();
      return computed;
    },
    {
      targetSelector: selector,
      foregroundSelectors: options.foreground ?? [],
      mutedForegroundSelectors: options.mutedForeground ?? [],
      palette: options.palette ?? 'accent',
    },
  );

  expect(result.missing).toEqual([]);
  if (!('expectedBackground' in result)) throw new Error(`Selected element not found: ${selector}`);
  expect(result.background).toBe(result.expectedBackground);
  expect(result.selectedForeground).toBe(result.expectedForeground);
  expect(result.foregroundChildren.every(([, color]) => color === result.expectedForeground)).toBe(
    true,
  );
  expect(
    result.mutedForegroundChildren.every(([, color]) => color === result.expectedMutedForeground),
  ).toBe(true);
}

export async function expectAttachedTabs(selector: string): Promise<void> {
  const result = await browser.execute((containerSelector) => {
    const container = document.querySelector<HTMLElement>(containerSelector);
    if (!container) return { missing: true };
    const tabs = [...container.children].filter(
      (element): element is HTMLElement =>
        element instanceof HTMLElement && element.getAttribute('role') === 'tab',
    );
    if (tabs.length < 2) return { missing: true };

    const containerStyle = getComputedStyle(container);
    const first = tabs[0];
    const last = tabs.at(-1);
    if (!first || !last) return { missing: true };
    const firstStyle = getComputedStyle(first);
    const lastStyle = getComputedStyle(last);
    const rects = tabs.map((tab) => tab.getBoundingClientRect());
    return {
      missing: false,
      gap: containerStyle.gap,
      outerBorderWidth: containerStyle.borderTopWidth,
      outerBorderColor: containerStyle.borderTopColor,
      attached: rects.slice(1).every((rect, index) => {
        const previous = rects[index];
        return previous ? Math.abs(previous.right - rect.left) <= 0.5 : false;
      }),
      firstRadii: [firstStyle.borderTopLeftRadius, firstStyle.borderTopRightRadius],
      lastRadii: [lastStyle.borderTopLeftRadius, lastStyle.borderTopRightRadius],
      innerBordersTransparent: tabs.every(
        (tab) => getComputedStyle(tab).borderRightColor === 'rgba(0, 0, 0, 0)',
      ),
    };
  }, selector);

  expect(result.missing).toBe(false);
  if (result.missing) throw new Error(`Tab group not found: ${selector}`);
  expect(result.gap).toBe('0px');
  expect(result.outerBorderWidth).toBe('1px');
  expect(result.outerBorderColor).not.toBe('rgba(0, 0, 0, 0)');
  expect(result.attached).toBe(true);
  expect(result.firstRadii).toEqual(['6px', '0px']);
  expect(result.lastRadii).toEqual(['0px', '6px']);
  expect(result.innerBordersTransparent).toBe(true);
}

export async function expectHistoryCommitLayout(width: number, height: number): Promise<void> {
  await setLogicalWindowSize(width, height);
  const layout = await browser.execute(() => {
    const selectors = {
      graph: '.history-commit-item.is-current .history-graph',
      oid: '.history-commit-item.is-current .commit-oid',
      ref: '.history-commit-item.is-current .ref-chip',
      time: '.history-commit-item.is-current time',
      menu: '.history-commit-item.is-current .history-action-trigger',
    };
    const entries = Object.entries(selectors).map(
      ([name, selector]) =>
        [name, document.querySelector<HTMLElement>(selector)?.getBoundingClientRect()] as const,
    );
    const missing = entries.filter(([, rect]) => !rect).map(([name]) => name);
    const overlaps: string[] = [];
    for (let index = 0; index < entries.length; index += 1) {
      const [leftName, leftRect] = entries[index]!;
      if (!leftRect) continue;
      for (let other = index + 1; other < entries.length; other += 1) {
        const [rightName, rightRect] = entries[other]!;
        if (!rightRect) continue;
        if (
          leftRect.left < rightRect.right &&
          leftRect.right > rightRect.left &&
          leftRect.top < rightRect.bottom &&
          leftRect.bottom > rightRect.top
        ) {
          overlaps.push(`${leftName}:${rightName}`);
        }
      }
    }
    return { missing, overlaps };
  });
  expect(layout.missing).toEqual([]);
  expect(layout.overlaps).toEqual([]);
}

async function waitForDiffOrThrow(): Promise<void> {
  const runtimeErrorSelector = '[role="alertdialog"][aria-labelledby="runtime-error-title"]';
  await browser.waitUntil(
    async () =>
      (await $('.diff-view').isExisting()) || (await $(runtimeErrorSelector).isExisting()),
    {
      timeout: 10_000,
      timeoutMsg: 'Neither the Diff view nor an error dialog appeared.',
    },
  );

  const error = $(runtimeErrorSelector);
  if (await error.isExisting()) {
    throw new Error(`Adding the repository failed: ${await error.getText()}`);
  }
}

export async function openRepository(
  path: string,
  options: { language?: Language; inspectDialog?: boolean } = {},
): Promise<void> {
  const language = options.language ?? 'ja';
  await $(`button=${language === 'ja' ? '追加' : 'Add'}`).click();
  const dialog = $('[role="dialog"][aria-labelledby="add-repository-title"]');
  await expect(dialog).toBeDisplayed();
  await dialog.$(`button=${language === 'ja' ? 'ローカル' : 'Local'}`).click();
  await debugAt('add-repository-dialog');
  if (options.inspectDialog) {
    await expect(dialog.$('[role="tab"][aria-selected="true"]')).toHaveText(
      language === 'ja' ? 'ローカル' : 'Local',
    );
    await expect(dialog.$('#repository-location')).toExist();
    await expect(dialog.$('.directory-picker-button')).toExist();
    await expect(dialog.$('#repository-local-name')).toExist();
  }
  await dialog.$('#repository-location').setValue(path);
  await dialog.$(`button=${language === 'ja' ? '追加' : 'Add'}`).click();
  await waitForDiffOrThrow();
  await debugAt('diff');
}

export async function openRepositoryFromSwitcher(path: string, language: Language): Promise<void> {
  await $('.repository-toggle').click();
  const switcher = $('[role="dialog"]');
  await expect(switcher).toBeDisplayed();
  await debugAt('repository-switcher');
  await switcher.$(`button=${language === 'ja' ? '追加' : 'Add'}`).click();
  const dialog = $('[role="dialog"][aria-labelledby="add-repository-title"]');
  await expect(dialog).toBeDisplayed();
  await dialog.$(`button=${language === 'ja' ? 'ローカル' : 'Local'}`).click();
  await debugAt('add-repository-dialog');
  await dialog.$('#repository-location').setValue(path);
  await dialog.$(`button=${language === 'ja' ? '追加' : 'Add'}`).click();
  await $(`.repository-toggle[data-repository-path="${path}"]`).waitForDisplayed({
    timeout: 10_000,
  });
}

export async function commitCurrentChange(description: string): Promise<void> {
  const stage = $('input[aria-label^="ステージ "]');
  await stage.waitForClickable({ timeout: 20_000 });
  await stage.click();
  await $('input[aria-label^="ステージ解除 "]').waitForDisplayed({ timeout: 10_000 });
  const trigger = $('.diff-action-bar .diff-action-button[aria-label="コミット"]');
  await trigger.waitForClickable();
  await trigger.click();
  const dialog = $('[role="dialog"][aria-labelledby="commit-dialog-title"]');
  await debugAt('commit-dialog');
  const type = dialog.$('[data-commit-field="type"]');
  if (await type.isExisting()) await type.setValue('feat');
  await dialog.$('[data-commit-field="description"]').setValue(description);
  const submit = dialog.$('.commit-form button[type="submit"]');
  await submit.waitForClickable();
  await submit.click();
  await expect(dialog).not.toExist();
  await browser.waitUntil(
    async () =>
      (await browser.execute(() => document.querySelectorAll('.change-row').length)) === 0,
    { timeout: 10_000, timeoutMsg: 'Committed changes did not disappear from the change list.' },
  );
}

export async function dispatchDoubleClick(selector: string): Promise<void> {
  // 内蔵のTauri WebDriverは`detail=0`のクリックを2回送るため、ダブルクリックを補う。
  const dispatched = await browser.execute((targetSelector) => {
    const target = document.querySelector<HTMLElement>(targetSelector);
    if (!target) return false;
    target.dispatchEvent(
      new MouseEvent('dblclick', {
        bubbles: true,
        cancelable: true,
        detail: 2,
        view: window,
      }),
    );
    return true;
  }, selector);
  expect(dispatched).toBe(true);
}

async function saveLogicalScreenshot(path: string): Promise<void> {
  await mkdir(path.slice(0, path.lastIndexOf('/')), { recursive: true });
  const scaleFactor = await browser.execute(() => window.devicePixelRatio);
  await browser.execute(() => {
    const header = document.querySelector<HTMLElement>('.app-header');
    if (!header) return;
    header.style.backgroundImage = [
      'radial-gradient(circle at 16px 24px, #ff5f57 0 7px, transparent 7.5px)',
      'radial-gradient(circle at 39px 24px, #febc2e 0 7px, transparent 7.5px)',
      'radial-gradient(circle at 62px 24px, #28c840 0 7px, transparent 7.5px)',
    ].join(', ');
  });
  await browser.pause(500);
  await browser.saveScreenshot(path);
  if (scaleFactor !== 1) {
    const { execFile } = await import('node:child_process');
    const { promisify } = await import('node:util');
    await promisify(execFile)('/usr/bin/sips', [
      '-z',
      String(SCREENSHOT_SIZE.height),
      String(SCREENSHOT_SIZE.width),
      path,
    ]);
  }
  if (process.env.STELLA_TEST_MODE !== 'vrt' || process.env.STELLA_VRT_UPDATE === 'true') return;

  const baselinePath = path.replace(
    'tmp/visual-regression/current/',
    'tmp/visual-regression/baseline/',
  );
  let baseline: Buffer;
  try {
    baseline = await readFile(baselinePath);
  } catch {
    throw new Error(`基準画像がありません: ${baselinePath}`);
  }
  const current = await readFile(path);
  const difference = await compareScreenshotPixels(
    baseline.toString('base64'),
    current.toString('base64'),
    { maxChannelDifference: 16 },
  );
  if (!difference.dimensionsMatch) throw new Error(`画像の寸法が一致しません: ${path}`);
  const changedRatio = difference.changedPixels / difference.totalPixels;
  if (changedRatio > 0.001) {
    throw new Error(
      `画像差分が許容範囲を超えました: ${path} (${difference.changedPixels}/${difference.totalPixels} pixels)`,
    );
  }
}

export async function saveScreenshot(
  outputDirectory: string,
  appearance: ScreenshotAppearance,
  relativePath: string,
): Promise<void> {
  await saveLogicalScreenshot(join(outputDirectory, appearance, relativePath));
}
