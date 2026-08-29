/// <reference types="@wdio/globals/types" />
/// <reference types="@wdio/tauri-service" />

import { resolve } from 'node:path';

import { afterEach, describe, expect, test, vi } from 'vitest';

type TestMode = 'e2e' | 'vrt' | 'scr';

async function loadConfig(mode: TestMode, ciApp: boolean) {
  vi.resetModules();
  vi.stubEnv('STELLA_TEST_MODE', mode);
  vi.stubEnv('STELLA_CI_APP', ciApp ? 'true' : '');
  vi.stubEnv('WDIO_WORKER_ID', '0');
  return (await import('../wdio.conf.ts')).config;
}

function expectTauriService(
  config: Awaited<ReturnType<typeof loadConfig>>,
  appBinaryPath: string,
  port: number,
  dataDirectory: string,
) {
  expect(config.services).toEqual([
    [
      '@wdio/tauri-service',
      expect.objectContaining({
        appBinaryPath: resolve(appBinaryPath),
        embeddedPort: port,
        env: { TAURI_DATA_DIR: resolve('tmp', 'tauri-data', dataDirectory) },
      }),
    ],
  ]);
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('WebdriverIO application identity', () => {
  test('uses the CI identity without changing E2E or VRT test routing', async () => {
    const e2e = await loadConfig('e2e', true);
    expectTauriService(e2e, './target/release/Stella (CI)', 4445, 'e2e');
    expect(e2e.specs).toEqual(['./app/test/e2e/**/*.spec.ts']);
    expect(e2e.exclude).toEqual([
      './app/test/e2e/readme-screenshots.spec.ts',
      './app/test/e2e/visual-qa.spec.ts',
    ]);

    const vrt = await loadConfig('vrt', true);
    expectTauriService(vrt, './target/release/Stella (CI)', 4465, 'vrt');
    expect(vrt.specs).toEqual(['./app/test/e2e/visual-qa.spec.ts']);
    expect(vrt.exclude).toEqual([]);
  });

  test.each([
    ['e2e', './target/release/Stella (E2E)', 4445],
    ['vrt', './target/release/Stella (VRT)', 4465],
    ['scr', './target/release/Stella (SCR)', 4485],
  ] as const)('keeps the %s identity for direct execution', async (mode, appBinaryPath, port) => {
    const config = await loadConfig(mode, false);
    expect(config.services).toHaveLength(1);
    expectTauriService(config, appBinaryPath, port, mode);
  });
});
