/**
 * Supertest's `response.body` is `any`. Asserting through this helper keeps the
 * integration specs typed without sprinkling unsafe member accesses.
 */
export function responseBody<T>(response: unknown): T {
  return (response as { body: T }).body;
}
