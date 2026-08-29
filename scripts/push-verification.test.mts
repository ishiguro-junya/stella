import { execFile as execFileCallback } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';

import { afterEach, describe, expect, test } from 'vitest';

import {
  checkPushVerification,
  createPushVerification,
  PUSH_VERIFICATION_SCHEMA_VERSION,
  readPushVerification,
  writePushVerification,
} from './push-verification.mts';

const execFile = promisify(execFileCallback);
const sha = '0123456789abcdef0123456789abcdef01234567';
const otherSha = '89abcdef0123456789abcdef0123456789abcdef';
const temporaryDirectories: string[] = [];

async function temporaryDirectory(prefix: string): Promise<string> {
  const temporaryRoot = resolve('tmp');
  await mkdir(temporaryRoot, { recursive: true });
  const directory = await mkdtemp(join(temporaryRoot, prefix));
  temporaryDirectories.push(directory);
  return directory;
}

async function git(directory: string, arguments_: string[]): Promise<string> {
  const { stdout } = await execFile('git', arguments_, { cwd: directory });
  return stdout.trim();
}

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true })),
  );
});

describe('push verification', () => {
  test('accepts branch and annotated tag updates for the recorded commit', async () => {
    const evidence = { schemaVersion: PUSH_VERIFICATION_SCHEMA_VERSION, commitSha: sha };
    const updates = [
      `refs/heads/feature ${sha} refs/heads/feature ${'0'.repeat(40)}`,
      `refs/tags/v1 ${otherSha} refs/tags/v1 ${'0'.repeat(40)}`,
    ].join('\n');

    await expect(
      checkPushVerification(updates, evidence, async (object) =>
        object === otherSha ? sha : object,
      ),
    ).resolves.toBeUndefined();
  });

  test('ignores branch deletions without requiring evidence', async () => {
    await expect(
      checkPushVerification(
        `refs/heads/feature ${'0'.repeat(40)} refs/heads/feature ${sha}`,
        undefined,
        async (object) => object,
      ),
    ).resolves.toBeUndefined();
  });

  test('rejects missing push references', async () => {
    await expect(checkPushVerification('', undefined, async (object) => object)).rejects.toThrow(
      'mise run verify:push',
    );
  });

  test.each([
    ['missing evidence', undefined, `refs/heads/main ${sha} refs/heads/main ${'0'.repeat(40)}`],
    [
      'a different commit',
      { schemaVersion: PUSH_VERIFICATION_SCHEMA_VERSION, commitSha: sha },
      `refs/heads/main ${otherSha} refs/heads/main ${'0'.repeat(40)}`,
    ],
    [
      'multiple commits',
      { schemaVersion: PUSH_VERIFICATION_SCHEMA_VERSION, commitSha: sha },
      [
        `refs/heads/main ${sha} refs/heads/main ${'0'.repeat(40)}`,
        `refs/heads/feature ${otherSha} refs/heads/feature ${'0'.repeat(40)}`,
      ].join('\n'),
    ],
  ])('rejects %s', async (_name, evidence, updates) => {
    await expect(
      checkPushVerification(updates, evidence, async (object) => object),
    ).rejects.toThrow('mise run verify:push');
  });

  test('rejects malformed evidence', async () => {
    const directory = await temporaryDirectory('stella-push-verification-');
    const path = join(directory, 'pre-push.json');
    await writeFile(path, '{');

    await expect(readPushVerification(path)).rejects.toThrow('invalid');
  });

  test('records only a clean successful smoke check and removes stale evidence on failure', async () => {
    const directory = await temporaryDirectory('stella-push-verification-');
    const path = join(directory, 'pre-push.json');
    await writePushVerification(path, {
      schemaVersion: PUSH_VERIFICATION_SCHEMA_VERSION,
      commitSha: otherSha,
    });

    await expect(
      createPushVerification({
        path,
        workingTreeStatus: async () => '',
        runSmokeCheck: async () => undefined,
        commitSha: async () => sha,
      }),
    ).resolves.toEqual({ schemaVersion: PUSH_VERIFICATION_SCHEMA_VERSION, commitSha: sha });
    await expect(readFile(path, 'utf8')).resolves.toContain(`"commitSha": "${sha}"`);

    await expect(
      createPushVerification({
        path,
        workingTreeStatus: async () => ' M app.ts',
        runSmokeCheck: async () => undefined,
        commitSha: async () => sha,
      }),
    ).rejects.toThrow('working tree');
    await expect(readFile(path, 'utf8')).rejects.toThrow('ENOENT');
  });

  test('removes evidence when the verified commit changes during the smoke check', async () => {
    const directory = await temporaryDirectory('stella-push-verification-');
    const path = join(directory, 'pre-push.json');
    const commits = [sha, otherSha];

    await expect(
      createPushVerification({
        path,
        workingTreeStatus: async () => '',
        runSmokeCheck: async () => undefined,
        commitSha: async () => commits.shift() ?? otherSha,
      }),
    ).rejects.toThrow('changed during');
    await expect(readFile(path, 'utf8')).rejects.toThrow('ENOENT');
  });

  test('removes evidence when the working tree changes during the smoke check', async () => {
    const directory = await temporaryDirectory('stella-push-verification-');
    const path = join(directory, 'pre-push.json');
    const statuses = ['', ' M app.ts'];

    await expect(
      createPushVerification({
        path,
        workingTreeStatus: async () => statuses.shift() ?? '',
        runSmokeCheck: async () => undefined,
        commitSha: async () => sha,
      }),
    ).rejects.toThrow('remain clean');
    await expect(readFile(path, 'utf8')).rejects.toThrow('ENOENT');
  });

  test('accepts a recorded commit and rejects an unverified commit through a local pre-push hook', async () => {
    const root = await temporaryDirectory('stella-push-hook-');
    const remote = join(root, 'remote.git');
    const local = join(root, 'local');
    await git(root, ['init', '--bare', remote]);
    await git(root, ['init', local]);
    await git(local, ['config', 'user.email', 'test@example.com']);
    await git(local, ['config', 'user.name', 'Test User']);
    await writeFile(join(local, 'README.md'), 'first\n');
    await git(local, ['add', 'README.md']);
    await git(local, ['commit', '-m', 'first']);
    await git(local, ['remote', 'add', 'origin', remote]);
    const commit = await git(local, ['rev-parse', 'HEAD']);
    const evidencePath = join(local, 'tmp', 'verification', 'pre-push.json');
    await writePushVerification(evidencePath, {
      schemaVersion: PUSH_VERIFICATION_SCHEMA_VERSION,
      commitSha: commit,
    });
    const hookPath = join(local, '.git', 'hooks', 'pre-push');
    await writeFile(
      hookPath,
      `#!/bin/sh\nexec node --import ${resolve('node_modules/tsx/dist/loader.mjs')} ${resolve('scripts/push-verification.mts')} check\n`,
      { mode: 0o755 },
    );

    await expect(git(local, ['push', 'origin', 'HEAD:refs/heads/main'])).resolves.toContain('');

    await writeFile(join(local, 'README.md'), 'second\n');
    await git(local, ['add', 'README.md']);
    await git(local, ['commit', '-m', 'second']);
    await expect(git(local, ['push', 'origin', 'HEAD:refs/heads/main'])).rejects.toThrow(
      'mise run verify:push',
    );
  });
});
