import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

export interface VisualRegressionOptions {
  focused: boolean;
  updateAllowed: boolean;
}

export function visualRegressionOptions(
  arguments_: readonly string[],
  update: boolean,
): VisualRegressionOptions {
  const focusedOptions = [
    '--spec',
    '--suite',
    '--exclude',
    '--shard',
    '--mochaOpts.grep',
    '--mochaOpts.fgrep',
  ];
  const focused = arguments_.some((argument, index) =>
    focusedOptions.some(
      (option) =>
        (argument === option && index + 1 < arguments_.length) || argument.startsWith(`${option}=`),
    ),
  );
  return { focused, updateAllowed: !update || arguments_.length === 0 };
}

export function shouldCompareVisualInventory({
  mode,
  smoke,
  update,
  focused,
}: {
  mode: string | undefined;
  smoke: boolean;
  update: boolean;
  focused: boolean;
}): boolean {
  return mode === 'vrt' && !smoke && !update && !focused;
}

function main(): void {
  const update = process.argv[2] === 'true';
  const options = visualRegressionOptions(process.argv.slice(3), update);
  if (!options.updateAllowed) {
    throw new Error('Baseline updates cannot include WebdriverIO arguments.');
  }
  process.stdout.write(`${options.focused}\n`);
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
