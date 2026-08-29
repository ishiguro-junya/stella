import { execFile as execFileCallback } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';

import { afterEach, describe, expect, test } from 'vitest';

const execFile = promisify(execFileCallback);
const temporaryDirectories: string[] = [];
const modeAppScript = resolve('scripts/mode-app.mts');

async function temporaryDirectory(): Promise<string> {
  await mkdir('tmp', { recursive: true });
  const directory = await mkdtemp(resolve('tmp', 'mode-app-'));
  temporaryDirectories.push(directory);
  return directory;
}

async function executable(directory: string): Promise<string> {
  const path = join(directory, 'stella');
  await writeFile(path, '#!/bin/sh\nexit 0\n');
  await chmod(path, 0o755);
  return path;
}

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true })),
  );
});

describe('mode-app', () => {
  test.each([
    ['dev', 'Stella (DEV)'],
    ['e2e', 'Stella (E2E)'],
    ['vrt', 'Stella (VRT)'],
    ['scr', 'Stella (SCR)'],
    ['ci', 'Stella (CI)'],
  ] as const)('creates the %s executable identity', async (mode, name) => {
    const directory = await temporaryDirectory();
    const source = await executable(directory);
    const args = [
      '--import',
      'tsx',
      modeAppScript,
      mode,
      source,
      ...(mode === 'dev' ? [] : [process.execPath, '-e', 'process.exit(0)']),
    ];

    await execFile(process.execPath, args);

    await expect(readFile(join(directory, name), 'utf8')).resolves.toBe('#!/bin/sh\nexit 0\n');
  });
});
