import type { AuditLogRecord, Repository } from '../db/repository.js';
import type { EventBus } from './events.js';

export interface ExportedAuditLine {
  schema_version: '1.0';
  source: 'mcp-gate';
  id: string;
  span_id: string;
  parent_span_id: string | null;
  trace_id: string;
  ts: string;
  started_at: string;
  ended_at: string;
  caller_name: string;
  role: string;
  upstream_id: string;
  tool_name: string;
  decision: string;
  approval_status: string | null;
  rule_id: string | null;
  policy_version: number | null;
  status: string;
  error_msg: string | null;
  duration_ms: number;
  approval_wait_ms: number | null;
  upstream_duration_ms: number | null;
  gateway_duration_ms: number | null;
  redaction_hits: number;
  args_redacted: unknown;
  result_redacted: unknown;
}

function safeJsonParse(raw: string | null): unknown {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

export function formatAuditRecordForExport(rec: AuditLogRecord): ExportedAuditLine {
  const endedAt = rec.ended_at ?? rec.ts;
  const endedMs = Date.parse(endedAt);
  const computedStart = Number.isFinite(endedMs)
    ? new Date(endedMs - Math.max(0, rec.duration_ms)).toISOString()
    : endedAt;
  const startedAt = rec.started_at ?? computedStart;

  return {
    schema_version: '1.0',
    source: 'mcp-gate',
    id: rec.id,
    span_id: rec.id,
    parent_span_id: null,
    trace_id: rec.trace_id,
    ts: rec.ts,
    started_at: startedAt,
    ended_at: endedAt,
    caller_name: rec.caller_name,
    role: rec.role,
    upstream_id: rec.upstream_id,
    tool_name: rec.tool_name,
    decision: rec.decision,
    approval_status: rec.approval_status,
    rule_id: rec.rule_id,
    policy_version: rec.policy_version ?? null,
    status: rec.status,
    error_msg: rec.error_msg,
    duration_ms: rec.duration_ms,
    approval_wait_ms: rec.approval_wait_ms ?? null,
    upstream_duration_ms: rec.upstream_duration_ms,
    gateway_duration_ms: rec.gateway_duration_ms ?? null,
    redaction_hits: rec.redaction_hits,
    args_redacted: safeJsonParse(rec.args_redacted_json),
    result_redacted: safeJsonParse(rec.result_redacted_json),
  };
}

export class AuditLogger {
  constructor(
    private readonly repo: Repository,
    private readonly events: EventBus,
  ) {}

  record(rec: AuditLogRecord): void {
    this.repo.insertAuditLog(rec);
    this.events.emit('audit.appended', rec);
  }

  exportJsonl(limit = 500): string {
    const { items } = this.repo.queryAuditLogs({ limit, offset: 0 });
    return items
      .slice()
      .reverse()
      .map((item) => JSON.stringify(formatAuditRecordForExport(item)))
      .join('\n');
  }
}
