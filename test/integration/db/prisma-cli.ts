import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

import { assertSafeIntegrationTarget } from '../env.js';

/**
 * Runs the Prisma CLI with an explicit `DATABASE_URL`.
 *
 * The CLI resolves its datasource from `DATABASE_URL` (see prisma.config.ts).
 * The child process receives the guard-validated canonical integration URL in
 * its own environment; the parent's environment and `.env` files are left
 * untouched. The URL is re-validated here so a future caller cannot pass a raw
 * URL with driver-overriding query parameters. dotenv in prisma.config.ts does
 * not override an existing process variable, so the explicit value always
 * wins.
 */
export function runPrismaCli(args: string[], connectionUrl: string): string {
  const target = assertSafeIntegrationTarget(connectionUrl);
  const repoRoot = resolve(process.cwd());
  return execFileSync('pnpm', ['exec', 'prisma', ...args], {
    cwd: repoRoot,
    env: { ...process.env, DATABASE_URL: target.connectionString },
    stdio: 'pipe',
    encoding: 'utf8',
  });
}
