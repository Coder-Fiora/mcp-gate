import { describe, it, expect } from 'vitest';
import { CircuitBreaker, TokenBucketLimiter } from '../src/core/rateLimit.js';

describe('TokenBucketLimiter', () => {
  it('enforces RPM capacity and refills over time', () => {
    const limiter = new TokenBucketLimiter();
    const t0 = 1_000_000;

    expect(limiter.consume('k1', 2, t0).allowed).toBe(true);
    expect(limiter.consume('k1', 2, t0).allowed).toBe(true);
    const third = limiter.consume('k1', 2, t0);
    expect(third.allowed).toBe(false);
    expect(third.retryAfterSec).toBeGreaterThanOrEqual(1);

    // After 30 seconds at 2 rpm, 1 token has refilled
    expect(limiter.consume('k1', 2, t0 + 30_000).allowed).toBe(true);
  });
});

describe('CircuitBreaker', () => {
  it('opens after threshold failures and resets after cooldown', () => {
    const cb = new CircuitBreaker();
    const t0 = 2_000_000;

    expect(cb.isOpen('up1', t0)).toBe(false);
    expect(cb.recordFailure('up1', 2, 30, t0)).toBe(false);
    expect(cb.recordFailure('up1', 2, 30, t0 + 100)).toBe(true);
    expect(cb.isOpen('up1', t0 + 5_000)).toBe(true);
    expect(cb.getState('up1', t0 + 5_000).remainingCooldownSec).toBeGreaterThan(0);

    // After cooldown expires, transitions back to closed
    expect(cb.isOpen('up1', t0 + 35_000)).toBe(false);
    cb.recordSuccess('up1');
    expect(cb.getState('up1', t0 + 35_000).failures).toBe(0);
  });
});
