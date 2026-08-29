import { execFile as execFileCallback } from 'node:child_process';
import { promisify } from 'node:util';

import { describe, expect, test } from 'vitest';

import {
  visualRegressionOptions,
  shouldCompareVisualInventory,
} from './visual-regression-options.mts';

const execFile = promisify(execFileCallback);

describe('visual regression options', () => {
  test('identifies every supported focused argument only when it has a value', () => {
    expect(visualRegressionOptions(['--logLevel', 'error'], false)).toEqual({
      focused: false,
      updateAllowed: true,
    });
    for (const [option, value] of [
      ['--spec', 'app/test/e2e/visual-qa.spec.ts'],
      ['--suite', 'visual'],
      ['--exclude', 'app/test/e2e/activity.spec.ts'],
      ['--shard', '1/2'],
      ['--mochaOpts.grep', 'terminal'],
      ['--mochaOpts.fgrep', 'terminal'],
    ] as const) {
      expect(visualRegressionOptions([option, value], false)).toEqual({
        focused: true,
        updateAllowed: true,
      });
      expect(visualRegressionOptions([`${option}=${value}`], false)).toEqual({
        focused: true,
        updateAllowed: true,
      });
      expect(visualRegressionOptions([option], false)).toEqual({
        focused: false,
        updateAllowed: true,
      });
    }
  });

  test('rejects every baseline update with WebdriverIO arguments', () => {
    expect(visualRegressionOptions([], true)).toEqual({ focused: false, updateAllowed: true });
    expect(visualRegressionOptions(['--logLevel', 'error'], true)).toEqual({
      focused: false,
      updateAllowed: false,
    });
    expect(visualRegressionOptions(['--mochaOpts.fgrep', 'terminal'], true)).toEqual({
      focused: true,
      updateAllowed: false,
    });
  });

  test('compares the inventory only for a normal VRT run', () => {
    expect(
      shouldCompareVisualInventory({ mode: 'vrt', smoke: false, update: false, focused: false }),
    ).toBe(true);
    expect(
      shouldCompareVisualInventory({ mode: 'vrt', smoke: false, update: false, focused: true }),
    ).toBe(false);
    expect(
      shouldCompareVisualInventory({ mode: 'vrt', smoke: true, update: false, focused: false }),
    ).toBe(false);
  });

  test('rejects every baseline update with WebdriverIO arguments at the options boundary', async () => {
    await expect(
      execFile('node', [
        '--import',
        'tsx',
        'scripts/visual-regression-options.mts',
        'true',
        '--spec=app/test/e2e/visual-qa.spec.ts',
      ]),
    ).rejects.toThrow('Baseline updates cannot include WebdriverIO arguments.');

    await expect(
      execFile('node', [
        '--import',
        'tsx',
        'scripts/visual-regression-options.mts',
        'true',
        '--logLevel',
        'error',
      ]),
    ).rejects.toThrow('Baseline updates cannot include WebdriverIO arguments.');
  });

  test('rejects WebdriverIO arguments through the mise CLI boundary', async () => {
    await expect(
      execFile('mise', ['run', 'test:visual-regression', '--update', '--', '--logLevel', 'error']),
    ).rejects.toThrow('Baseline updates cannot include WebdriverIO arguments.');
  });
});
