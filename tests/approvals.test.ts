import { describe, it, expect } from 'vitest';
import { ApprovalManager } from '../src/core/approvals.js';
import { EventBus } from '../src/core/events.js';
import { Repository } from '../src/db/repository.js';
import { openDatabase } from '../src/db/schema.js';

describe('ApprovalManager', () => {
  it('resolves pending approval on approve and reject', async () => {
    const db = openDatabase(':memory:');
    const repo = new Repository(db);
    const events = new EventBus();
    const mgr = new ApprovalManager(repo, events);

    const req1 = mgr.requestApproval({
      auditId: 'aud_1',
      apiKeyId: 'key_1',
      callerName: 'dev',
      role: 'operator',
      upstreamId: 'mock',
      toolName: 'mock__delete_record',
      argsRedactedJson: '{"id":1}',
      ruleId: 'r1',
      reason: 'Needs approval',
      timeoutSec: 10,
    });
    mgr.decide(req1.record.id, 'approve', 'reviewer-a', 'looks good');
    const out1 = await req1.promise;
    expect(out1.status).toBe('approved');
    expect(out1.decidedBy).toBe('reviewer-a');

    const req2 = mgr.requestApproval({
      auditId: 'aud_2',
      apiKeyId: 'key_1',
      callerName: 'dev',
      role: 'operator',
      upstreamId: 'mock',
      toolName: 'mock__delete_record',
      argsRedactedJson: '{"id":2}',
      ruleId: 'r1',
      reason: 'Needs approval',
      timeoutSec: 10,
    });
    mgr.decide(req2.record.id, 'reject', 'reviewer-b', 'too risky');
    const out2 = await req2.promise;
    expect(out2.status).toBe('rejected');
    expect(out2.note).toBe('too risky');

    mgr.dispose();
    db.close();
  });

  it('expires pending approval after timeout', async () => {
    const db = openDatabase(':memory:');
    const repo = new Repository(db);
    const events = new EventBus();
    const mgr = new ApprovalManager(repo, events);

    const req = mgr.requestApproval({
      auditId: 'aud_3',
      apiKeyId: 'key_1',
      callerName: 'dev',
      role: 'operator',
      upstreamId: 'mock',
      toolName: 'mock__delete_record',
      argsRedactedJson: '{"id":3}',
      ruleId: 'r1',
      reason: 'Needs approval',
      timeoutSec: 0.08,
    });
    const out = await req.promise;
    expect(out.status).toBe('expired');

    mgr.dispose();
    db.close();
  });
});
