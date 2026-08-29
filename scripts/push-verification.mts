import { execFile as execFileCallback, spawn } from 'node:child_process';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { promisify } from 'node:util';

const execFile = promisify(execFileCallback);

export const PUSH_VERIFICATION_SCHEMA_VERSION = 1;
const PUSH_VERIFICATION_PATH = 'tmp/verification/pre-push.json';

export interface PushVerification {
  schemaVersion: number;
  commitSha: string;
}

interface PushVerificationOptions {
  path: string;
  workingTreeStatus: () => Promise<string>;
  runSmokeCheck: () => Promise<void>;
  commitSha: () => Promise<string>;
}

interface PushUpdate {
  localObject: string;
}

function verificationError(reason: string): Error {
  return new Error(`${reason} Run mise run verify:push before pushing.`);
}

function validCommitSha(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{40}$/.test(value);
}

function parsePushUpdates(input: string): PushUpdate[] {
  const updates: PushUpdate[] = [];
  for (const line of input.split('\n')) {
    if (!line) continue;
    const fields = line.split(' ');
    if (fields.length !== 4 || fields.some((field) => !field))
      throw verificationError('The push references are invalid.');
    updates.push({ localObject: fields[1]! });
  }
  return updates;
}

function isDeletion(localObject: string): boolean {
  return /^0+$/.test(localObject);
}

function validPushVerification(value: unknown): value is PushVerification {
  return (
    typeof value === 'object' &&
    value !== null &&
    'schemaVersion' in value &&
    'commitSha' in value &&
    value.schemaVersion === PUSH_VERIFICATION_SCHEMA_VERSION &&
    validCommitSha(value.commitSha)
  );
}

export async function readPushVerification(path: string): Promise<PushVerification> {
  let value: unknown;
  try {
    value = JSON.parse(await readFile(path, 'utf8'));
  } catch (error) {
    const reason =
      typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT'
        ? 'Push verification evidence is missing.'
        : 'Push verification evidence is invalid.';
    throw verificationError(reason);
  }
  if (!validPushVerification(value))
    throw verificationError('Push verification evidence is invalid.');
  return value;
}

export async function writePushVerification(
  path: string,
  verification: PushVerification,
): Promise<void> {
  if (!validPushVerification(verification))
    throw new Error('Push verification evidence is invalid.');
  await mkdir(dirname(path), { recursive: true });
  const temporaryPath = `${path}.${process.pid}-${Date.now()}.tmp`;
  try {
    await writeFile(temporaryPath, `${JSON.stringify(verification, null, 2)}\n`, { mode: 0o600 });
    await rename(temporaryPath, path);
  } catch (error) {
    await rm(temporaryPath, { force: true });
    throw error;
  }
}

export async function createPushVerification({
  path,
  workingTreeStatus,
  runSmokeCheck: executeSmokeCheck,
  commitSha,
}: PushVerificationOptions): Promise<PushVerification> {
  await rm(path, { force: true });
  try {
    if (await workingTreeStatus()) {
      throw new Error('The working tree must be clean before push verification.');
    }
    const verifiedCommitSha = await commitSha();
    await executeSmokeCheck();
    if (await workingTreeStatus()) {
      throw new Error('The working tree must remain clean during push verification.');
    }
    if ((await commitSha()) !== verifiedCommitSha) {
      throw new Error('The verified commit changed during the smoke check.');
    }
    const verification = {
      schemaVersion: PUSH_VERIFICATION_SCHEMA_VERSION,
      commitSha: verifiedCommitSha,
    };
    await writePushVerification(path, verification);
    return verification;
  } catch (error) {
    await rm(path, { force: true });
    throw error;
  }
}

export async function checkPushVerification(
  input: string,
  verification: PushVerification | undefined,
  resolveCommit: (object: string) => Promise<string>,
): Promise<void> {
  const parsedUpdates = parsePushUpdates(input);
  if (parsedUpdates.length === 0) throw verificationError('The push references are missing.');
  const updates = parsedUpdates.filter(({ localObject }) => !isDeletion(localObject));
  if (updates.length === 0) return;
  if (!verification || !validPushVerification(verification))
    throw verificationError('Push verification evidence is missing or invalid.');

  const commits = new Set<string>();
  try {
    for (const { localObject } of updates) {
      // タグを含むGitオブジェクトをコミットへ解決して同じ検証済みSHAだけを許可する。
      // oxlint-disable-next-line no-await-in-loop
      commits.add(await resolveCommit(localObject));
    }
  } catch {
    throw verificationError('A push reference does not resolve to a commit.');
  }
  if (commits.size !== 1) throw verificationError('The push contains multiple different commits.');
  if (commits.values().next().value !== verification.commitSha)
    throw verificationError('The push commit does not match the recorded verification.');
}

async function gitOutput(arguments_: string[]): Promise<string> {
  const { stdout } = await execFile('git', arguments_, { encoding: 'utf8' });
  return stdout.trim();
}

function runSmokeCheck(): Promise<void> {
  return new Promise((complete, reject) => {
    const child = spawn('mise', ['run', 'ci', '--smoke'], { stdio: 'inherit' });
    child.once('error', reject);
    child.once('exit', (code) => {
      if (code === 0) complete();
      else reject(new Error(`mise run ci --smoke failed with exit code ${code ?? 'unknown'}.`));
    });
  });
}

async function readStandardInput(): Promise<string> {
  let input = '';
  for await (const chunk of process.stdin) input += String(chunk);
  return input;
}

async function main(): Promise<void> {
  const mode = process.argv[2];
  if (mode === 'verify') {
    const verification = await createPushVerification({
      path: PUSH_VERIFICATION_PATH,
      workingTreeStatus: () => gitOutput(['status', '--porcelain', '--untracked-files=all']),
      runSmokeCheck,
      commitSha: () => gitOutput(['rev-parse', 'HEAD']),
    });
    process.stdout.write(`Recorded push verification for ${verification.commitSha}.\n`);
    return;
  }
  if (mode === 'check') {
    const input = await readStandardInput();
    const updates = parsePushUpdates(input);
    const verification = updates.some(({ localObject }) => !isDeletion(localObject))
      ? await readPushVerification(PUSH_VERIFICATION_PATH)
      : undefined;
    await checkPushVerification(input, verification, (object) =>
      gitOutput(['rev-parse', '--verify', `${object}^{commit}`]),
    );
    return;
  }
  throw new Error('Usage: push-verification.mts <verify|check>');
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
