/**
 * Request shape relevant to throttling. `req.auth` is a function once Clerk's
 * middleware has run (see `getAuth()`), but older/other integrations may set a
 * plain object. Both are supported so the tracker can identify the caller
 * instead of silently falling back to the IP.
 */
export interface ThrottleTrackedRequest {
  auth?: { userId?: string | null } | (() => { userId?: string | null }) | null;
  ip?: string;
}

/**
 * One rate-limit bucket per Clerk user, falling back to the IP for anonymous
 * requests. Never throws: a broken auth object must not turn every request into
 * a 500, and losing the discriminator simply degrades to IP-based limits.
 */
export function throttleTracker(request: ThrottleTrackedRequest): string {
  let userId: string | null | undefined;
  try {
    const auth = request.auth;
    userId = typeof auth === 'function' ? auth()?.userId : auth?.userId;
  } catch {
    userId = undefined;
  }
  return userId ?? request.ip ?? 'unknown';
}
