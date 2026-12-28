import { INestApplication } from '@nestjs/common';
import type { Request, Response } from 'express';
import request from 'supertest';
import { App } from 'supertest/types';

import { PrismaService } from './../src/prisma/prisma.service';
import { WebhooksService } from './../src/webhooks/webhooks.service';
import { createTestApp } from './utils/create-test-app';

describe('AppController (e2e)', () => {
  let app: INestApplication<App>;

  beforeEach(async () => {
    app = await createTestApp({
      configure: (builder) =>
        builder.overrideProvider(PrismaService).useValue({}),
    });
  });

  it('/api/v1 (GET)', () => {
    return request(app.getHttpServer())
      .get('/api/v1')
      .expect(200)
      .expect({ status: 'ok', service: 'unstack-learning-backend' });
  });

  // Regression guard for the ALL_ROUTES wildcard in src/logging/routes.ts.
  // LoggingMiddleware sets x-request-id, so the header's presence proves the
  // middleware matched. path-to-regexp v8 compiles the plain `*path` wildcard
  // to require a trailing slash before the wildcard, so a regression to `*path`
  // drops the header here while every other test still passes. `/api/v1/` is
  // used rather than the bare prefix root, which no form of the pattern matches.
  it('applies LoggingMiddleware to /api/v1/ (GET)', () => {
    return request(app.getHttpServer())
      .get('/api/v1/')
      .expect(200)
      .expect('x-request-id', /.+/);
  });

  // Webhook signature verification reads the unparsed bytes. Production boots
  // with `rawBody: true`; createTestApp must do the same or signature checks
  // would pass in tests and fail in production (or vice versa).
  it('preserves the raw request body for webhook handlers', async () => {
    let rawBody: Buffer | undefined;
    const webhookApp = await createTestApp({
      configure: (builder) =>
        builder
          .overrideProvider(PrismaService)
          .useValue({})
          .overrideProvider(WebhooksService)
          .useValue({
            handleClerkWebhook: (
              req: Request & { rawBody?: Buffer },
              res: Response,
            ) => {
              rawBody = req.rawBody;
              res.sendStatus(204);
            },
          }),
    });

    try {
      await request(webhookApp.getHttpServer())
        .post('/api/v1/webhooks/clerk')
        .send({ type: 'user.created', data: { id: 'clerk_1' } })
        .expect(204);

      expect(rawBody?.toString()).toContain('"type":"user.created"');
    } finally {
      await webhookApp.close();
    }
  });

  afterEach(async () => {
    await app.close();
  });
});
