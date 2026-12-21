import { throttleTracker } from './throttle-tracker.js';

describe('throttleTracker', () => {
  it('uses the Clerk callable user id', () => {
    expect(
      throttleTracker({
        auth: () => ({ userId: 'user_123' }),
        ip: '203.0.113.10',
      }),
    ).toBe('user_123');
  });

  it('supports a plain auth object', () => {
    expect(
      throttleTracker({ auth: { userId: 'user_123' }, ip: '203.0.113.10' }),
    ).toBe('user_123');
  });

  it('falls back to the IP for signed-out requests', () => {
    expect(
      throttleTracker({
        auth: () => ({ userId: null }),
        ip: '203.0.113.10',
      }),
    ).toBe('203.0.113.10');
  });

  it('falls back to the IP when no auth object was installed', () => {
    expect(throttleTracker({ ip: '203.0.113.10' })).toBe('203.0.113.10');
  });

  it('falls back to the IP when reading auth throws', () => {
    expect(
      throttleTracker({
        auth: () => {
          throw new Error('malformed session');
        },
        ip: '203.0.113.10',
      }),
    ).toBe('203.0.113.10');
  });

  it('uses a stable anonymous bucket without an IP', () => {
    expect(throttleTracker({})).toBe('unknown');
  });
});
