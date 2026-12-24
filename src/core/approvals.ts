import crypto from 'node:crypto';
import type { ApprovalRecord, Repository } from '../db/repository.js';
import type { EventBus } from './events.js';

export interface ApprovalOutcome {
  id: string;
  status: 'approved' | 'rejected' | 'expired' | 'cancelled';
  decidedBy: string | null;
  note: string | null;
}

interface PendingWaiter {
  resolve: (outcome: ApprovalOutcome) => void;
  timer: NodeJS.Timeout;
}

export interface CreateApprovalInput {
  auditId: string;
  apiKeyId: string;
  callerName: string;
  role: string;
  upstreamId: string;
  toolName: string;
  argsRedactedJson: string;
  ruleId: string | null;
  reason: string;
  timeoutSec: number;
}

function buildHumanSummary(input: CreateApprovalInput): string {
  let argSnippet = '';
  try {
    const parsed = JSON.parse(input.argsRedactedJson) as Record<string, unknown>;
    const entries = Object.entries(parsed).slice(0, 3);
    if (entries.length > 0) {
      argSnippet = ` (${entries.map(([k, v]) => `${k}=${typeof v === 'string' ? v.slice(0, 48) : JSON.stringify(v).slice(0, 48)}`).join(', ')})`;
    }
  } catch {
    // ignore malformed args preview
  }
  return `Caller "${input.callerName}" [${input.role}] requested ${input.toolName}${argSnippet} on upstream "${input.upstreamId}". ${input.reason}`;
}

export class ApprovalManager {
  private readonly pending = new Map<string, PendingWaiter>();

  constructor(
    private readonly repo: Repository,
    private readonly events: EventBus,
  ) {}

  recoverOnStartup(): number {
    return this.repo.expireOrphanedApprovals('Gateway restarted before approval completed');
  }

  requestApproval(input: CreateApprovalInput): { record: ApprovalRecord; promise: Promise<ApprovalOutcome> } {
    const id = `apr_${crypto.randomBytes(6).toString('hex')}`;
    const now = new Date();
    const expiresAt = new Date(now.getTime() + input.timeoutSec * 1000);

    const record: ApprovalRecord = {
      id,
      audit_id: input.auditId,
      api_key_id: input.apiKeyId,
      caller_name: input.callerName,
      role: input.role,
      upstream_id: input.upstreamId,
      tool_name: input.toolName,
      args_redacted_json: input.argsRedactedJson,
      rule_id: input.ruleId,
      reason: input.reason,
      summary: buildHumanSummary(input),
      status: 'pending',
      decided_by: null,
      decision_note: null,
      execution_error: null,
      expires_at: expiresAt.toISOString(),
      created_at: now.toISOString(),
      decided_at: null,
      executed_at: null,
    };

    this.repo.insertApproval(record);
    this.events.emit('approval.created', record);

    const promise = new Promise<ApprovalOutcome>((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        const updated = this.repo.updateApprovalDecision(id, 'expired', 'system', 'Approval timed out');
        if (updated) {
          this.events.emit('approval.decided', updated);
        }
        resolve({
          id,
          status: 'expired',
          decidedBy: 'system',
          note: 'Approval timed out',
        });
      }, input.timeoutSec * 1000);
      timer.unref();
      this.pending.set(id, { resolve, timer });
    });

    return { record, promise };
  }

  decide(
    id: string,
    action: 'approve' | 'reject' | 'cancel',
    decidedBy = 'admin',
    note: string | null = null,
  ): ApprovalRecord | null {
    const status = action === 'approve' ? 'approved' : action === 'reject' ? 'rejected' : 'cancelled';
    const updated = this.repo.updateApprovalDecision(id, status, decidedBy, note);
    if (!updated) return null;

    const waiter = this.pending.get(id);
    if (waiter) {
      clearTimeout(waiter.timer);
      this.pending.delete(id);
      waiter.resolve({ id, status, decidedBy, note });
    }
    this.events.emit('approval.decided', updated);
    return updated;
  }

  markExecuting(id: string): ApprovalRecord | null {
    const updated = this.repo.updateApprovalExecutionState(id, 'executing');
    if (updated) this.events.emit('approval.decided', updated);
    return updated;
  }

  markSucceeded(id: string): ApprovalRecord | null {
    const updated = this.repo.updateApprovalExecutionState(id, 'succeeded');
    if (updated) this.events.emit('approval.decided', updated);
    return updated;
  }

  markFailed(id: string, errorMsg: string): ApprovalRecord | null {
    const updated = this.repo.updateApprovalExecutionState(id, 'failed', errorMsg);
    if (updated) this.events.emit('approval.decided', updated);
    return updated;
  }

  dispose(): void {
    for (const [id, waiter] of this.pending.entries()) {
      clearTimeout(waiter.timer);
      this.repo.updateApprovalDecision(id, 'expired', 'system', 'Gateway shutting down');
      waiter.resolve({
        id,
        status: 'expired',
        decidedBy: 'system',
        note: 'Gateway shutting down',
      });
    }
    this.pending.clear();
  }
}
