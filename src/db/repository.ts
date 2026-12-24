import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

export interface ApiKeyRecord {
  id: string;
  name: string;
  key_prefix: string;
  role: string;
  enabled: number;
  created_at: string;
  last_used_at: string | null;
}

export type ApprovalStatus =
  | 'pending'
  | 'approved'
  | 'executing'
  | 'succeeded'
  | 'failed'
  | 'rejected'
  | 'expired'
  | 'cancelled';

export interface ApprovalRecord {
  id: string;
  audit_id: string;
  api_key_id: string;
  caller_name: string;
  role: string;
  upstream_id: string;
  tool_name: string;
  args_redacted_json: string;
  rule_id: string | null;
  reason: string | null;
  summary?: string | null;
  status: ApprovalStatus;
  decided_by: string | null;
  decision_note: string | null;
  execution_error?: string | null;
  expires_at: string;
  created_at: string;
  decided_at: string | null;
  executed_at?: string | null;
}

export type AuditStatus =
  | 'success'
  | 'tool_error'
  | 'transport_error'
  | 'policy_denied'
  | 'approval_rejected'
  | 'timeout'
  | 'cancelled'
  | 'ok'
  | 'error'
  | 'blocked';

export interface AuditLogRecord {
  id: string;
  trace_id: string;
  ts: string;
  started_at?: string | null;
  ended_at?: string | null;
  api_key_id: string | null;
  caller_name: string;
  role: string;
  upstream_id: string;
  tool_name: string;
  decision: 'allow' | 'approval' | 'deny' | 'rate_limited' | 'circuit_open';
  rule_id: string | null;
  policy_version?: number | null;
  approval_id: string | null;
  approval_status: string | null;
  args_redacted_json: string;
  result_redacted_json: string | null;
  redaction_hits: number;
  status: AuditStatus;
  error_msg: string | null;
  duration_ms: number;
  approval_wait_ms?: number | null;
  upstream_duration_ms: number | null;
  gateway_duration_ms?: number | null;
}

export interface PolicyRevisionRecord {
  id: number;
  yaml_content: string;
  updated_by: string;
  created_at: string;
}

export interface AuditQuery {
  q?: string;
  role?: string;
  decision?: string;
  status?: string;
  limit?: number;
  offset?: number;
}

const KEY_HASH_PEPPER = 'mcp-gate-v1:';

export function hashApiKey(rawKey: string): string {
  return crypto.createHash('sha256').update(KEY_HASH_PEPPER + rawKey).digest('hex');
}

export function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export class Repository {
  constructor(private readonly db: DatabaseSync) {}

  // --- API Keys ---
  createApiKey(name: string, role: string, customRawKey?: string): { record: ApiKeyRecord; rawKey: string } {
    const id = `key_${crypto.randomBytes(6).toString('hex')}`;
    const rawKey = customRawKey ?? `mg_${crypto.randomBytes(24).toString('base64url')}`;
    const keyPrefix = rawKey.slice(0, 10);
    const keyHash = hashApiKey(rawKey);
    const now = new Date().toISOString();

    this.db.prepare(
      `INSERT INTO api_keys (id, name, key_prefix, key_hash, role, enabled, created_at)
       VALUES (?, ?, ?, ?, ?, 1, ?)`,
    ).run(id, name, keyPrefix, keyHash, role, now);

    return {
      rawKey,
      record: {
        id,
        name,
        key_prefix: keyPrefix,
        role,
        enabled: 1,
        created_at: now,
        last_used_at: null,
      },
    };
  }

  verifyApiKey(rawKey: string): ApiKeyRecord | null {
    const hash = hashApiKey(rawKey);
    const row = this.db.prepare(
      `SELECT id, name, key_prefix, key_hash, role, enabled, created_at, last_used_at
       FROM api_keys WHERE key_hash = ? AND enabled = 1`,
    ).get(hash) as (ApiKeyRecord & { key_hash: string }) | undefined;

    if (!row || !safeEqual(row.key_hash, hash)) {
      return null;
    }

    const now = new Date().toISOString();
    this.db.prepare('UPDATE api_keys SET last_used_at = ? WHERE id = ?').run(now, row.id);
    return {
      id: row.id,
      name: row.name,
      key_prefix: row.key_prefix,
      role: row.role,
      enabled: row.enabled,
      created_at: row.created_at,
      last_used_at: now,
    };
  }

  listApiKeys(): ApiKeyRecord[] {
    return this.db.prepare(
      `SELECT id, name, key_prefix, role, enabled, created_at, last_used_at
       FROM api_keys ORDER BY created_at DESC`,
    ).all() as unknown as ApiKeyRecord[];
  }

  revokeApiKey(id: string): boolean {
    const res = this.db.prepare('UPDATE api_keys SET enabled = 0 WHERE id = ?').run(id);
    return Number(res.changes) > 0;
  }

  // --- Approvals ---
  insertApproval(rec: ApprovalRecord): void {
    this.db.prepare(
      `INSERT INTO approvals (
        id, audit_id, api_key_id, caller_name, role, upstream_id, tool_name,
        args_redacted_json, rule_id, reason, summary, status, decided_by, decision_note,
        execution_error, expires_at, created_at, decided_at, executed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      rec.id,
      rec.audit_id,
      rec.api_key_id,
      rec.caller_name,
      rec.role,
      rec.upstream_id,
      rec.tool_name,
      rec.args_redacted_json,
      rec.rule_id,
      rec.reason,
      rec.summary ?? null,
      rec.status,
      rec.decided_by,
      rec.decision_note,
      rec.execution_error ?? null,
      rec.expires_at,
      rec.created_at,
      rec.decided_at,
      rec.executed_at ?? null,
    );
  }

  updateApprovalDecision(
    id: string,
    status: 'approved' | 'rejected' | 'expired' | 'cancelled',
    decidedBy: string | null,
    note: string | null,
  ): ApprovalRecord | null {
    const now = new Date().toISOString();
    const res = this.db.prepare(
      `UPDATE approvals
       SET status = ?, decided_by = ?, decision_note = ?, decided_at = ?
       WHERE id = ? AND status = 'pending'`,
    ).run(status, decidedBy, note, now, id);
    if (Number(res.changes) === 0) return null;
    return this.getApproval(id);
  }

  updateApprovalExecutionState(
    id: string,
    status: 'executing' | 'succeeded' | 'failed',
    executionError: string | null = null,
  ): ApprovalRecord | null {
    const now = new Date().toISOString();
    const allowedFrom = status === 'executing' ? `('approved')` : `('approved', 'executing')`;
    const res = this.db.prepare(
      `UPDATE approvals
       SET status = ?, execution_error = ?, executed_at = ?
       WHERE id = ? AND status IN ${allowedFrom}`,
    ).run(status, executionError, now, id);
    if (Number(res.changes) === 0) return null;
    return this.getApproval(id);
  }

  expireOrphanedApprovals(reason: string): number {
    const now = new Date().toISOString();
    const resPending = this.db.prepare(
      `UPDATE approvals
       SET status = 'expired', decided_by = 'system', decision_note = ?, decided_at = ?
       WHERE status = 'pending'`,
    ).run(reason, now);
    const resExec = this.db.prepare(
      `UPDATE approvals
       SET status = 'failed', execution_error = ?, executed_at = ?
       WHERE status IN ('approved', 'executing')`,
    ).run(reason, now);
    return Number(resPending.changes) + Number(resExec.changes);
  }

  getApproval(id: string): ApprovalRecord | null {
    const row = this.db.prepare('SELECT * FROM approvals WHERE id = ?').get(id);
    return (row as unknown as ApprovalRecord) ?? null;
  }

  listApprovals(status: 'pending' | 'all' = 'all', limit = 100): ApprovalRecord[] {
    if (status === 'pending') {
      return this.db.prepare(
        `SELECT * FROM approvals WHERE status = 'pending' ORDER BY created_at DESC LIMIT ?`,
      ).all(limit) as unknown as ApprovalRecord[];
    }
    return this.db.prepare(
      `SELECT * FROM approvals ORDER BY created_at DESC LIMIT ?`,
    ).all(limit) as unknown as ApprovalRecord[];
  }

  // --- Audit Logs ---
  insertAuditLog(rec: AuditLogRecord): void {
    this.db.prepare(
      `INSERT INTO audit_logs (
        id, trace_id, ts, started_at, ended_at, api_key_id, caller_name, role,
        upstream_id, tool_name, decision, rule_id, policy_version, approval_id,
        approval_status, args_redacted_json, result_redacted_json, redaction_hits,
        status, error_msg, duration_ms, approval_wait_ms, upstream_duration_ms,
        gateway_duration_ms
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      rec.id,
      rec.trace_id,
      rec.ts,
      rec.started_at ?? null,
      rec.ended_at ?? rec.ts,
      rec.api_key_id,
      rec.caller_name,
      rec.role,
      rec.upstream_id,
      rec.tool_name,
      rec.decision,
      rec.rule_id,
      rec.policy_version ?? null,
      rec.approval_id,
      rec.approval_status,
      rec.args_redacted_json,
      rec.result_redacted_json,
      rec.redaction_hits,
      rec.status,
      rec.error_msg,
      rec.duration_ms,
      rec.approval_wait_ms ?? null,
      rec.upstream_duration_ms,
      rec.gateway_duration_ms ?? null,
    );
  }

  getAuditLog(id: string): AuditLogRecord | null {
    const row = this.db.prepare('SELECT * FROM audit_logs WHERE id = ?').get(id);
    return (row as unknown as AuditLogRecord) ?? null;
  }

  queryAuditLogs(query: AuditQuery = {}): { items: AuditLogRecord[]; total: number } {
    const clauses: string[] = [];
    const params: (string | number)[] = [];

    if (query.role) {
      clauses.push('role = ?');
      params.push(query.role);
    }
    if (query.decision) {
      clauses.push('decision = ?');
      params.push(query.decision);
    }
    if (query.status) {
      clauses.push('status = ?');
      params.push(query.status);
    }
    if (query.q) {
      clauses.push('(tool_name LIKE ? OR caller_name LIKE ? OR args_redacted_json LIKE ? OR error_msg LIKE ?)');
      const like = `%${query.q}%`;
      params.push(like, like, like, like);
    }

    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const countRow = this.db.prepare(`SELECT COUNT(*) as cnt FROM audit_logs ${where}`).get(...params) as { cnt: number };
    const limit = Math.min(500, Math.max(1, query.limit ?? 50));
    const offset = Math.max(0, query.offset ?? 0);
    const items = this.db.prepare(
      `SELECT * FROM audit_logs ${where} ORDER BY ts DESC LIMIT ? OFFSET ?`,
    ).all(...params, limit, offset) as unknown as AuditLogRecord[];

    return { items, total: Number(countRow.cnt) };
  }

  getAuditStats(): {
    total: number;
    blocked: number;
    pendingApprovals: number;
    approvedCount: number;
    rejectedOrExpiredCount: number;
    p95DurationMs: number;
  } {
    const counts = this.db.prepare(
      `SELECT
        COUNT(*) as total,
        SUM(CASE WHEN status IN ('blocked', 'policy_denied', 'approval_rejected') OR decision IN ('deny', 'rate_limited', 'circuit_open') THEN 1 ELSE 0 END) as blocked,
        SUM(CASE WHEN approval_status IN ('approved', 'executing', 'succeeded', 'failed') THEN 1 ELSE 0 END) as approved,
        SUM(CASE WHEN approval_status IN ('rejected', 'expired', 'cancelled') THEN 1 ELSE 0 END) as rejected
       FROM audit_logs`,
    ).get() as { total: number; blocked: number | null; approved: number | null; rejected: number | null };

    const pendingRow = this.db.prepare(
      `SELECT COUNT(*) as cnt FROM approvals WHERE status = 'pending'`,
    ).get() as { cnt: number };

    const durations = this.db.prepare(
      `SELECT duration_ms FROM audit_logs ORDER BY duration_ms ASC`,
    ).all() as { duration_ms: number }[];

    let p95 = 0;
    if (durations.length > 0) {
      const idx = Math.min(durations.length - 1, Math.floor(durations.length * 0.95));
      p95 = Number(durations[idx].duration_ms);
    }

    return {
      total: Number(counts.total ?? 0),
      blocked: Number(counts.blocked ?? 0),
      pendingApprovals: Number(pendingRow.cnt ?? 0),
      approvedCount: Number(counts.approved ?? 0),
      rejectedOrExpiredCount: Number(counts.rejected ?? 0),
      p95DurationMs: p95,
    };
  }

  // --- Policy Revisions ---
  savePolicyRevision(yamlContent: string, updatedBy: string): number {
    const res = this.db.prepare(
      `INSERT INTO policy_revisions (yaml_content, updated_by, created_at) VALUES (?, ?, ?)`,
    ).run(yamlContent, updatedBy, new Date().toISOString());
    return Number(res.lastInsertRowid);
  }

  getLatestPolicyRevision(): PolicyRevisionRecord | null {
    const row = this.db.prepare(
      `SELECT id, yaml_content, updated_by, created_at FROM policy_revisions ORDER BY id DESC LIMIT 1`,
    ).get();
    return (row as unknown as PolicyRevisionRecord) ?? null;
  }

  getPolicyRevision(id: number): PolicyRevisionRecord | null {
    const row = this.db.prepare(
      `SELECT id, yaml_content, updated_by, created_at FROM policy_revisions WHERE id = ?`,
    ).get(id);
    return (row as unknown as PolicyRevisionRecord) ?? null;
  }

  listPolicyRevisions(limit = 20): PolicyRevisionRecord[] {
    return this.db.prepare(
      `SELECT id, yaml_content, updated_by, created_at FROM policy_revisions ORDER BY id DESC LIMIT ?`,
    ).all(limit) as unknown as PolicyRevisionRecord[];
  }
}
