import { spawn, spawnSync } from 'node:child_process';
import { access, mkdir, mkdtemp, readlink, rm, symlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import { afterEach, describe, expect, test } from 'vitest';

import { acquireNativeSlot } from './native-slot.mts';

const temporaryDirectories: string[] = [];
const nativeSlotScript = resolve('scripts/native-slot.mts');
const tsxLoader = import.meta.resolve('tsx');

async function temporaryDirectory(): Promise<string> {
  await mkdir('tmp', { recursive: true });
  const directory = await mkdtemp(resolve('tmp', 'native-slot-'));
  temporaryDirectories.push(directory);
  return directory;
}

async function temporaryLockPath(): Promise<string> {
  return join(await temporaryDirectory(), 'lock');
}

async function temporaryGitDirectory(): Promise<string> {
  const directory = await temporaryDirectory();
  const result = spawnSync('git', ['init', '--quiet'], { cwd: directory, encoding: 'utf8' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr);
  return directory;
}

function startAppSlot(
  command: string,
  cwd: string,
): {
  child: ReturnType<typeof spawn>;
  result: Promise<{ code: number | null; stderr: string }>;
} {
  const child = spawn(
    process.execPath,
    ['--import', tsxLoader, nativeSlotScript, '--app', process.execPath, '-e', command],
    {
      cwd,
      stdio: ['ignore', 'ignore', 'pipe'],
    },
  );
  const result = new Promise<{ code: number | null; stderr: string }>((resolveExit, reject) => {
    let stderr = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk;
    });
    child.once('error', reject);
    child.once('exit', (code) => resolveExit({ code, stderr }));
  });
  return { child, result };
}

function runAppSlot(
  command: string,
  cwd: string,
): Promise<{ code: number | null; stderr: string }> {
  return startAppSlot(command, cwd).result;
}

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true })),
  );
});

describe('acquireNativeSlot', () => {
  test('waits until the active slot is released', async () => {
    const lockPath = await temporaryLockPath();
    const releaseFirst = await acquireNativeSlot(lockPath);
    let acquiredSecond = false;
    const second = acquireNativeSlot(lockPath, () => undefined).then((release) => {
      acquiredSecond = true;
      return release;
    });

    await delay(50);
    expect(acquiredSecond).toBe(false);
    await releaseFirst();

    const releaseSecond = await second;
    expect(acquiredSecond).toBe(true);
    await releaseSecond();
  });

  test('replaces a stale slot', async () => {
    const lockPath = await temporaryLockPath();
    await symlink('999999999', lockPath);

    const release = await acquireNativeSlot(lockPath);
    expect(await readlink(lockPath)).toBe(String(process.pid));
    await release();
  });

  test('rejects an active app slot without waiting', async () => {
    const lockPath = await temporaryLockPath();
    const release = await acquireNativeSlot(lockPath);

    await expect(acquireNativeSlot(lockPath, undefined, false)).rejects.toThrow(
      `Stella app execution slot is held by PID ${process.pid}`,
    );

    await release();
  });

  test('replaces a stale app slot', async () => {
    const lockPath = await temporaryLockPath();
    await symlink('999999999', lockPath);

    const release = await acquireNativeSlot(lockPath, undefined, false);
    expect(await readlink(lockPath)).toBe(String(process.pid));
    await release();
  });
});

describe('native-slot --app', () => {
  test('releases the app slot after a successful child command', async () => {
    const repository = await temporaryGitDirectory();
    const result = await runAppSlot('process.exit(0)', repository);

    expect(result.code).toBe(0);
    await expect(readlink(join(repository, '.git', 'stella-app.lock'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
  });

  test('releases the app slot after a failing child command', async () => {
    const repository = await temporaryGitDirectory();
    const result = await runAppSlot('process.exit(1)', repository);

    expect(result.code).toBe(1);
    await expect(readlink(join(repository, '.git', 'stella-app.lock'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
  });

  test('rejects a second app slot without waiting', async () => {
    const repository = await temporaryGitDirectory();
    const holder = startAppSlot('setInterval(() => {}, 1_000)', repository);
    const lockPath = join(repository, '.git', 'stella-app.lock');

    try {
      await expect.poll(() => readlink(lockPath).catch(() => '')).toBe(String(holder.child.pid));
      const contender = await runAppSlot('process.exit(0)', repository);

      expect(contender.code).toBe(1);
      expect(contender.stderr).toContain(
        `Stella app execution slot is held by PID ${holder.child.pid}`,
      );
    } finally {
      holder.child.kill('SIGTERM');
      await holder.result;
    }
  });

  test('releases the app slot after forwarding a signal to the child command', async () => {
    const repository = await temporaryGitDirectory();
    const { child, result } = startAppSlot(
      'require("node:fs").writeFileSync("ready", ""); setInterval(() => {}, 1_000)',
      repository,
    );
    const lockPath = join(repository, '.git', 'stella-app.lock');

    try {
      await expect
        .poll(() =>
          access(join(repository, 'ready')).then(
            () => true,
            () => false,
          ),
        )
        .toBe(true);
      child.kill('SIGTERM');

      expect((await result).code).toBe(1);
      await expect(readlink(lockPath)).rejects.toMatchObject({ code: 'ENOENT' });
    } finally {
      child.kill('SIGTERM');
      await result;
    }
  });
});
