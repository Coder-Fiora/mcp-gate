import { describe, it, expect } from 'vitest';
import { PolicyEngine } from '../src/core/policy.js';
import type { PolicyConfig } from '../src/config.js';

const sampleConfig: PolicyConfig = {
  version: 1,
  defaults: {
    action: 'deny',
    approvalTimeoutSec: 60,
    rateLimit: { requestsPerMinute: 60 },
    redact: { enabled: true, extraPatterns: [] },
  },
  roles: {
    analyst: { description: 'Read only' },
    operator: { description: 'Ops' },
  },
  upstreams: [],
  rules: [
    {
      id: 'deny-destructive-sql',
      priority: 100,
      match: {
        tools: ['*__query_sql'],
        argsRegex: { sql: '(?i)\\b(DROP|TRUNCATE|DELETE\\s+FROM)\\b' },
      },
      action: 'deny',
      reason: 'Destructive SQL blocked',
    },
    {
      id: 'analyst-read-only',
      priority: 80,
      match: { roles: ['analyst'], tools: ['mock__read_*', 'mock__query_sql'] },
      action: 'allow',
      reason: 'Analyst read',
    },
    {
      id: 'operator-approve-delete',
      priority: 70,
      match: { roles: ['operator'], tools: ['mock__delete_*'] },
      action: 'approval',
      reason: 'Deletion requires approval',
    },
    {
      id: 'operator-allow-read',
      priority: 60,
      match: { roles: ['operator'], tools: ['mock__read_*', 'mock__query_sql'] },
      action: 'allow',
      reason: 'Operator read',
    },
  ],
  webhooks: [],
};

describe('PolicyEngine', () => {
  const engine = new PolicyEngine(sampleConfig);

  it('denies destructive SQL regardless of role via higher priority rule', () => {
    const res = engine.evaluate('operator', 'mock__query_sql', { sql: 'drop table orders;' });
    expect(res.action).toBe('deny');
    expect(res.ruleId).toBe('deny-destructive-sql');
  });

  it('allows safe SELECT SQL for analyst', () => {
    const res = engine.evaluate('analyst', 'mock__query_sql', { sql: 'SELECT * FROM orders LIMIT 5' });
    expect(res.action).toBe('allow');
    expect(res.ruleId).toBe('analyst-read-only');
  });

  it('requires approval for operator delete_record', () => {
    const res = engine.evaluate('operator', 'mock__delete_record', { id: 1 });
    expect(res.action).toBe('approval');
    expect(res.ruleId).toBe('operator-approve-delete');
  });

  it('falls back to default deny when no rule matches', () => {
    const res = engine.evaluate('analyst', 'mock__delete_record', { id: 1 });
    expect(res.action).toBe('deny');
    expect(res.ruleId).toBeNull();
  });

  it('hides unauthorized tools from analyst in tools/list while keeping conditional tools visible', () => {
    expect(engine.isToolVisibleToRole('analyst', 'mock__read_doc')).toBe(true);
    expect(engine.isToolVisibleToRole('analyst', 'mock__query_sql')).toBe(true);
    expect(engine.isToolVisibleToRole('analyst', 'mock__delete_record')).toBe(false);
    expect(engine.isToolVisibleToRole('operator', 'mock__delete_record')).toBe(true);
  });
});
