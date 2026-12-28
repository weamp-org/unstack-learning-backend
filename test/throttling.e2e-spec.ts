import { INestApplication } from '@nestjs/common';
import type { Request } from 'express';
import request from 'supertest';
import { App } from 'supertest/types';

import { PrismaService } from './../src/prisma/prisma.service';
import { createTestApp } from './utils/create-test-app';

/**
 * The global limit configured in `src/app.module.ts` (100 requests per
 * minute). It is repeated here as a literal because the module options are
 * inline; if the production limit changes, this test must change with it.
 */
const LIMIT = 100;

/**
 * Exercise the real throttler end to end: the global `ThrottlerGuard`, the
 * `getTracker` from `src/app.module.ts`, and `src/throttling/throttle-tracker`
 * itself. Requests go through HTTP and a single booted application keeps the
 * in-memory bucket state, so a sequence of requests genuinely accumulates.
 */
describe('Rate limiting (e2e)', () => {
  let app: INestApplication<App>;

  const prismaMock = {
    subject: { findMany: jest.fn() },
  };

  // Every request carries a branded Clerk-style auth callable (installed by
  // createTestApp); the header picks the identity so one app instance can
  // serve several callers. `handshake` mimics Clerk's callable returning null.
  function resolveUserId(req: Request): string | null {
    const header = req.headers['x-test-user'];
    const value = Array.isArray(header) ? header[0] : header;
    if (typeof value !== 'string' || value === 'handshake') return null;
    return value;
  }

  beforeEach(async () => {
    jest.clearAllMocks();
    // Public route: no role lookup, so only this query has to be mocked.
    prismaMock.subject.findMany.mockResolvedValue([]);
    app = await createTestApp({
      authUserId: resolveUserId,
      configure: (builder) =>
        builder.overrideProvider(PrismaService).useValue(prismaMock),
    });
  });

  afterEach(async () => {
    await app.close();
  });

  function get(user?: string) {
    const req = request(app.getHttpServer()).get('/api/v1/subjects');
    return user === undefined ? req : req.set('x-test-user', user);
  }

  async function spendBucket(user?: string): Promise<void> {
    for (let i = 0; i < LIMIT; i += 1) {
      await get(user).expect(200);
    }
  }

  it('enforces the configured limit for one authenticated user', async () => {
    await spendBucket('alice');

    // 101st request in the window for the same user.
    await get('alice').expect(429);
  });

  it('gives each authenticated user an independent bucket', async () => {
    await spendBucket('alice');

    // Bob is unaffected by Alice's exhausted bucket...
    await get('bob').expect(200);
    // ...and Alice stays limited, so Bob's request did not reset or share it.
    await get('alice').expect(429);
    await get('bob').expect(200);
  });

  it('falls back to the client IP for anonymous requests', async () => {
    await spendBucket();
    await get().expect(429);

    // Anonymous traffic must not consume an authenticated user's bucket.
    await get('alice').expect(200);
  });

  it('treats an auth callable returning null as anonymous, not an error', async () => {
    // Clerk returns null from req.auth() while a handshake is pending. The
    // request must succeed (not 500) and count against the IP bucket.
    await get('handshake').expect(200);

    for (let i = 0; i < LIMIT - 1; i += 1) {
      await get().expect(200);
    }

    // The handshake request was request 1 of 100 on the IP bucket, so this is
    // the 101st and must be rejected. A thrown tracker would have 500'd above.
    await get().expect(429);
  });
});
