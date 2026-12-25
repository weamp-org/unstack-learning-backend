import type { INestApplication } from '@nestjs/common';
import type { App } from 'supertest/types';

import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { createIntegrationApp, type IntegrationApp } from './app.js';
import { connectVerifiedPrisma } from './db/guard.js';
import { truncateAll } from './db/truncate.js';
import { resolveIntegrationDatabaseUrl } from './env.js';

export interface IntegrationHarness {
  prisma: PrismaClient;
  ctx: IntegrationApp;
  app: INestApplication<App>;
}

/**
 * One real Prisma client and one booted application per test, with every table
 * emptied first. `test/jest-integration.json` runs a single worker, so the
 * shared database is never accessed concurrently by two spec files.
 *
 * Must be called inside a `describe` block.
 */
export function useIntegrationHarness(): IntegrationHarness {
  const harness = {} as IntegrationHarness;

  beforeAll(async () => {
    harness.prisma = await connectVerifiedPrisma(
      resolveIntegrationDatabaseUrl(),
    );
  });

  afterAll(async () => {
    if (harness.prisma) await harness.prisma.$disconnect();
  });

  beforeEach(async () => {
    await truncateAll(harness.prisma);
    harness.ctx = await createIntegrationApp(harness.prisma);
    harness.app = harness.ctx.app;
  });

  afterEach(async () => {
    if (harness.app) await harness.app.close();
  });

  return harness;
}

/** Prisma error codes are stable; assert the database actually enforced it. */
export async function expectDatabaseError(
  operation: Promise<unknown>,
  code: string,
): Promise<void> {
  await expect(operation).rejects.toMatchObject({ code });
}
