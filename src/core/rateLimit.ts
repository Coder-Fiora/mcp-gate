interface Bucket {
  tokens: number;
  lastRefillMs: number;
}

export class TokenBucketLimiter {
  private readonly buckets = new Map<string, Bucket>();

  consume(key: string, requestsPerMinute: number, nowMs = Date.now()): { allowed: boolean; retryAfterSec: number } {
    const capacity = Math.max(1, requestsPerMinute);
    const refillPerMs = capacity / 60_000;
    const existing = this.buckets.get(key);

    if (!existing) {
      this.buckets.set(key, { tokens: capacity - 1, lastRefillMs: nowMs });
      return { allowed: true, retryAfterSec: 0 };
    }

    const elapsed = Math.max(0, nowMs - existing.lastRefillMs);
    existing.tokens = Math.min(capacity, existing.tokens + elapsed * refillPerMs);
    existing.lastRefillMs = nowMs;

    if (existing.tokens >= 1) {
      existing.tokens -= 1;
      return { allowed: true, retryAfterSec: 0 };
    }

    const missing = 1 - existing.tokens;
    const retryAfterSec = Math.max(1, Math.ceil(missing / refillPerMs / 1000));
    return { allowed: false, retryAfterSec };
  }
}

interface CircuitState {
  failures: number;
  openUntilMs: number;
}

export class CircuitBreaker {
  private readonly states = new Map<string, CircuitState>();

  isOpen(upstreamId: string, nowMs = Date.now()): boolean {
    const st = this.states.get(upstreamId);
    if (!st) return false;
    if (st.openUntilMs > nowMs) return true;
    if (st.openUntilMs > 0 && st.openUntilMs <= nowMs) {
      // Half-open reset
      st.failures = 0;
      st.openUntilMs = 0;
    }
    return false;
  }

  recordSuccess(upstreamId: string): void {
    this.states.set(upstreamId, { failures: 0, openUntilMs: 0 });
  }

  recordFailure(upstreamId: string, failureThreshold: number, cooldownSec: number, nowMs = Date.now()): boolean {
    const st = this.states.get(upstreamId) ?? { failures: 0, openUntilMs: 0 };
    st.failures += 1;
    let opened = false;
    if (st.failures >= Math.max(1, failureThreshold)) {
      st.openUntilMs = nowMs + cooldownSec * 1000;
      opened = true;
    }
    this.states.set(upstreamId, st);
    return opened;
  }

  getState(upstreamId: string, nowMs = Date.now()): { open: boolean; failures: number; remainingCooldownSec: number } {
    const st = this.states.get(upstreamId);
    if (!st) return { open: false, failures: 0, remainingCooldownSec: 0 };
    const open = st.openUntilMs > nowMs;
    return {
      open,
      failures: st.failures,
      remainingCooldownSec: open ? Math.ceil((st.openUntilMs - nowMs) / 1000) : 0,
    };
  }
}
