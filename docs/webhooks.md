# Clerk Webhooks

## Overview

The webhook endpoint at `POST /api/v1/webhooks/clerk` receives events from Clerk (e.g. user created, updated, deleted) via Clerk's webhook system. The handler verifies the signature and keeps the local `User` table in sync with Clerk's user directory. The `ClerkAuthGuard` refreshes stale rows from Clerk as a backstop for missed events (see `docs/auth.md`).

---

## Configuration

1. In your [Clerk Dashboard](https://dashboard.clerk.com/), go to **Webhooks** and add an endpoint pointing to `https://your-domain.com/api/v1/webhooks/clerk`
2. Copy the **Signing Secret** and set it as `CLERK_WEBHOOK_SIGNING_SECRET` in your `.env.local`
3. Subscribe to the following events: `user.created`, `user.updated`, `user.deleted`

---

## Endpoint

```http
POST /api/v1/webhooks/clerk
Content-Type: application/json
svix-id: <id>
svix-timestamp: <timestamp>
svix-signature: <signature>
```

The endpoint uses `@SkipThrottle()` so it bypasses rate limiting.

### Responses

All responses have an empty body; only the status code is significant:

| Status                      | When                                                                                                                |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `204 No Content`            | Webhook processed successfully, idempotently skipped (e.g. delete of an unknown user), or event type is not handled |
| `400 Bad Request`           | Signature verification failure, missing user ID, or Clerk user missing an email address                             |
| `500 Internal Server Error` | Transient processing failure (database or Clerk API) — Clerk retries the delivery                                   |

---

## Event handling (`src/webhooks/webhooks.service.ts`)

### Signature verification

Incoming webhooks are verified using `verifyWebhook` from `@clerk/express/webhooks`. The signing secret is read from the `CLERK_WEBHOOK_SIGNING_SECRET` environment variable. If verification fails, the request is rejected with `400`.

### Event types

#### `user.created` and `user.updated`

```ts
await this.prismaService.user.upsert({
  where: { id: userClerkId },
  update: { name, email, imageUrl, clerkSyncedAt: new Date() },
  create: { id: userClerkId, name, email, imageUrl, clerkSyncedAt: new Date() },
});
```

Both events upsert from the current Clerk user data. Creating on `user.updated` heals a row whose `user.created` event was missed or arrived late; `clerkSyncedAt` marks the row fresh so the guard skips a redundant refresh.

#### `user.deleted`

```ts
const { count } = await this.prismaService.user.deleteMany({
  where: { id: userClerkId },
});
```

Deletes the local row if it exists. `deleteMany` makes repeat deliveries (Clerk retries failed webhooks) idempotent instead of failing with `P2025`.

### Error handling

- Signature verification failure → `400` (empty body)
- Missing `data.id` in any event → `400` (empty body)
- Clerk user missing an email address → `400` (empty body)
- Unknown event type → `204` (empty body; logged as a warning and ignored)
- Any other processing exception → `500` (empty body, details in server logs), so Clerk retries the delivery

Clerk delivers webhooks at least once and retries any non-2xx response, so event handlers must stay idempotent. Sending a non-2xx does not guarantee recovery if retries are exhausted; the `ClerkAuthGuard` TTL refresh covers missed updates and deletes for stale rows, and its lazy-create path covers a missed `user.created`.

---

## Testing webhooks locally

1. Use the [Clerk CLI](https://clerk.com/docs/reference/clerk-cli) to forward webhooks:

```bash
clerk webhook-tunnel http://localhost:3000/api/v1/webhooks/clerk
```

2. Or use a tool like [ngrok](https://ngrok.com/) to expose your local dev server:

```bash
ngrok http 3000
```

Then paste the ngrok URL into the Clerk Dashboard webhook configuration.
