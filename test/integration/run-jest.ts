import { spawnSync } from 'node:child_process';

/**
 * Jest runner for the integration suite.
 *
 * Prisma 7's client engine loads its query compiler through a dynamic
 * `import()`. Jest's CommonJS VM only supports that with Node's
 * `--experimental-vm-modules` flag, and the flag must be set before the Jest
 * process starts. Keeping it in a runner keeps the npm script portable (no
 * shell-specific env syntax).
 */
const nodeOptions = [process.env.NODE_OPTIONS, '--experimental-vm-modules']
  .filter((value): value is string => Boolean(value))
  .join(' ');

const result = spawnSync(
  'pnpm',
  ['exec', 'jest', '--config', './test/jest-integration.json', '--runInBand'],
  {
    stdio: 'inherit',
    env: { ...process.env, NODE_OPTIONS: nodeOptions },
    shell: process.platform === 'win32',
  },
);

process.exit(result.status ?? 1);
