# Deployment (Render)

## Prerequisites

- Node.js 24+
- pnpm 11.2.2
- A PostgreSQL database (Render Postgres; local development uses `compose.yaml`)
- A Clerk application with API keys configured

---

## Environment checklist

Ensure these variables are set in production:

| Variable                       | Required | Notes                                                          |
| ------------------------------ | -------- | -------------------------------------------------------------- |
| `DATABASE_URL`                 | Yes      | Production PostgreSQL connection string (Render Postgres)      |
| `CLERK_PUBLISHABLE_KEY`        | Yes      | From Clerk Dashboard → API Keys                                |
| `CLERK_SECRET_KEY`             | Yes      | From Clerk Dashboard → API Keys                                |
| `CLERK_WEBHOOK_SIGNING_SECRET` | Yes      | Required for the Clerk webhook flow                            |
| `FRONTEND_BASE_URL`            | Yes      | Your Vercel frontend domain (CORS origin); enforced at startup |
| `PORT`                         | No       | Set automatically by Render; defaults to `3000` locally        |
| `NODE_ENV`                     | No       | Set to `production` to disable Swagger                         |
| `LOG_LEVEL`                    | No       | Pino log level (`info` in production, `debug` otherwise)       |

The server fails fast at startup when `DATABASE_URL` is missing, or when any
of `CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`,
`CLERK_WEBHOOK_SIGNING_SECRET`, or `FRONTEND_BASE_URL` is missing in
production.

---

## Build and run

Prisma CLI and the Nest build tooling live in `devDependencies`, so the build
pipeline needs a full install (not a production-only install):

```bash
# 1. Install dependencies (includes Prisma CLI and Nest CLI)
pnpm install --frozen-lockfile

# 2. Apply database migrations
pnpm prisma migrate deploy

# 3. Generate Prisma client
pnpm prisma generate

# 4. Build the application
pnpm build

# 5. Start the server (set NODE_ENV=production in the process environment)
pnpm start:prod
```

If you ship a prebuilt `dist/` (and already-generated Prisma client) into a
runtime-only image, you can then install production dependencies only with
`pnpm install --frozen-lockfile --prod --ignore-scripts`. Do not use `--prod`
before `prisma generate` or `pnpm build` in this template. `--ignore-scripts`
skips the root `postinstall` (`prisma generate`), which would fail without the
Prisma CLI from `devDependencies`.

---

## Platform notes

The backend deploys to **Render** as a standard Node.js web service
(`dist/` output, `node dist/src/main` entrypoint):

- **Build command** — `pnpm install --frozen-lockfile && pnpm prisma generate && pnpm build`
- **Start command** — `pnpm start:prod` (runs `prisma migrate deploy` first, or set a pre-deploy command to `pnpm prisma migrate deploy`)
- **Database** — Render Postgres, wired via `DATABASE_URL`
- **Local development** — `compose.yaml` runs PostgreSQL 18 via Docker; production uses the hosted database above, not Compose

### Docker

The repository includes `compose.yaml` for local development. For production, build a minimal Docker image:

```dockerfile
FROM node:24-alpine
WORKDIR /app
COPY package.json pnpm-lock.yaml ./
COPY prisma.config.ts ./
COPY prisma ./prisma
RUN corepack enable && pnpm install --frozen-lockfile
COPY dist ./dist
EXPOSE 3000
ENV NODE_ENV=production
CMD ["node", "dist/src/main"]
```

---

## Proxy and client IP (open item)

The repository does not configure Express's `trust proxy` setting, and it
contains no Render blueprint (`render.yaml`) or equivalent that would establish
the proxy topology. Express 5 therefore defaults to `trust proxy: false`, so
`req.ip` is the **socket peer address** — on Render that is the platform proxy,
not the learner.

This matters because anonymous rate limiting falls back to `req.ip`
(`src/throttling/throttle-tracker.ts`), so all anonymous callers may share one
100-request/minute bucket. It also means `req.protocol`/`req.secure` ignore
`X-Forwarded-Proto` (no current behaviour depends on them).

What is **not** established and must be verified against the deployed service:

- how many proxy hops sit in front of the Node process (Render edge, any added
  load balancer, container networking), and
- whether Render forwards `X-Forwarded-For` at all, and if so whether the
  client address is the right-most untrusted entry.

Verification before changing anything:

1. On a deployed instance, temporarily log `req.ip`, `req.ips` and
   `req.headers['x-forwarded-for']` for requests from a known public IP.
2. Confirm the hop count between the client and the process.
3. If (and only if) there is exactly one trusted proxy, set the hop count in
   `src/main.ts` before `listen`:
   `app.getHttpAdapter().getInstance().set('trust proxy', 1)`.
   Never use `trust proxy: true`: it trusts any client-supplied header, letting
   callers spoof `X-Forwarded-For` and mint fresh rate-limit buckets.
4. Confirm the result: the same client keeps one bucket, and a forged
   `X-Forwarded-For` prefix does not change it. Extend
   `test/throttling.e2e-spec.ts` with distinct `X-Forwarded-For` cases at the
   same time.

Until that verification happens, treat anonymous rate limits as applying per
proxy rather than per client, and do not assume `req.ip` identifies a learner.

---

## Health check

```http
GET /api/v1
```

Returns `200 OK` with `{ "status": "ok", "service": "unstack-learning-backend" }`. Use this as your Render health check path (`/api/v1`).

## Scheduled escalation

Stale open requests are escalated by an in-process timer (`EscalationScheduler`,
every 5 minutes). It relies on the Render free instance staying awake, which an
external uptime monitor pinging the health check every few minutes provides.
Removing that monitor would silently pause escalation while the instance
sleeps; ticks resume on the next wake.

---

## Production checklist

- [ ] `NODE_ENV=production` set (disables Swagger UI)
- [ ] Database migrations have been applied
- [ ] Clerk webhook endpoint is configured in Clerk Dashboard
- [ ] CORS origin (`FRONTEND_BASE_URL`) points to your production frontend
- [ ] Secrets are stored securely (not in the codebase)
- [ ] PostgreSQL connection uses SSL if required by your provider
- [ ] Logs are captured (stdout) by your infrastructure
