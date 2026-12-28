import type { INestApplication } from '@nestjs/common';
import type { Request } from 'express';
import type { App } from 'supertest/types';

import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { PushService } from '../../src/push/push.service.js';
import { StorageService } from '../../src/storage/storage.service.js';
import { createTestApp } from '../utils/create-test-app.js';
import {
  createPushRecorder,
  InMemoryStorage,
  type PushRecorder,
} from './doubles.js';

export interface IntegrationApp {
  app: INestApplication<App>;
  storage: InMemoryStorage;
  push: PushRecorder;
}

/**
 * Per-request identity from the `x-test-user` header. `handshake` mimics
 * Clerk's callable returning null; no header means anonymous.
 */
export function resolveAuthUserFromHeader(req: Request): string | null {
  const header = req.headers['x-test-user'];
  const value = Array.isArray(header) ? header[0] : header;
  if (typeof value !== 'string' || value === 'handshake') return null;
  return value;
}

/**
 * Boots the real application with a real Prisma client connected to the
 * verified integration database. Clerk is replaced by the Stage 1 stub auth,
 * storage by an in-memory double, and web-push by a recorder — nothing else is
 * mocked, so HTTP, guards, the exception filter, transactions and SQL are real.
 */
export async function createIntegrationApp(
  prisma: PrismaClient,
  options: { authUserId?: string | ((req: Request) => string | null) } = {},
): Promise<IntegrationApp> {
  const storage = new InMemoryStorage();
  const push = createPushRecorder();

  const app = await createTestApp({
    authUserId: options.authUserId ?? resolveAuthUserFromHeader,
    configure: (builder) =>
      builder
        .overrideProvider(PrismaService)
        .useValue(prisma)
        .overrideProvider(StorageService)
        .useValue(storage)
        .overrideProvider(PushService)
        .useValue(push),
  });

  return { app, storage, push };
}
