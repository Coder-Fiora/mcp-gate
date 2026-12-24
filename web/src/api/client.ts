export interface ApprovalItem {
  id: string;
  audit_id: string;
  caller_name: string;
  role: string;
  upstream_id: string;
  tool_name: string;
  args_redacted_json: string;
  rule_id: string | null;
  reason: string | null;
  summary?: string | null;
  status: 'pending' | 'approved' | 'executing' | 'succeeded' | 'failed' | 'rejected' | 'expired' | 'cancelled';
  decided_by: string | null;
  decision_note: string | null;
  execution_error?: string | null;
  expires_at: string;
  created_at: string;
  decided_at: string | null;
  executed_at?: string | null;
}

export interface AuditItem {
  id: string;
  trace_id: string;
  ts: string;
  started_at?: string | null;
  ended_at?: string | null;
  caller_name: string;
  role: string;
  upstream_id: string;
  tool_name: string;
  decision: string;
  rule_id: string | null;
  policy_version?: number | null;
  approval_id: string | null;
  approval_status: string | null;
  args_redacted_json: string;
  result_redacted_json: string | null;
  redaction_hits: number;
  status: string;
  error_msg: string | null;
  duration_ms: number;
  approval_wait_ms?: number | null;
  upstream_duration_ms: number | null;
  gateway_duration_ms?: number | null;
}

export interface AuditStats {
  total: number;
  blocked: number;
  pendingApprovals: number;
  approvedCount: number;
  rejectedOrExpiredCount: number;
  p95DurationMs: number;
}

export interface UpstreamStatus {
  id: string;
  transport: 'stdio' | 'http';
  enabled: boolean;
  required?: boolean;
  connected: boolean;
  toolCount: number;
  tools: Array<{ namespacedName: string; originalName: string; description?: string }>;
  lastError: string | null;
  circuit: { open: boolean; failures: number; remainingCooldownSec: number };
}

export interface ApiKeyItem {
  id: string;
  name: string;
  key_prefix: string;
  role: string;
  enabled: number;
  created_at: string;
  last_used_at: string | null;
}

export interface PolicyEvaluationStep {
  ruleId: string;
  priority: number;
  action: 'allow' | 'approval' | 'deny';
  matched: boolean;
  roleMatched: boolean;
  toolMatched: boolean;
  argsMatched: boolean;
  skipReason?: string;
}

export interface PolicySimulationResult {
  action: string;
  ruleId: string | null;
  reason: string;
  visibleInList: boolean;
  steps: PolicyEvaluationStep[];
}

export interface PolicyDryRunResult {
  totalReplayed: number;
  unreplayableRedacted: number;
  before: { allow: number; approval: number; deny: number };
  after: { allow: number; approval: number; deny: number };
  changedDecisions: number;
  sampleChanges: Array<{
    auditId: string;
    role: string;
    toolName: string;
    beforeAction: string;
    afterAction: string;
    afterRuleId: string | null;
  }>;
}

export interface PolicyRevisionItem {
  id: number;
  yaml_content: string;
  updated_by: string;
  created_at: string;
}

export class ApiClient {
  constructor(private token: string) {}

  setToken(token: string) {
    this.token = token;
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const headers = new Headers(init.headers);
    if (this.token) {
      headers.set('Authorization', `Bearer ${this.token}`);
    }
    if (init.body && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    const res = await fetch(path, { ...init, headers });
    if (!res.ok) {
      const errBody = await res.json().catch(() => ({ error: res.statusText }));
      throw new Error(errBody.error || `HTTP ${res.status}`);
    }
    return (await res.json()) as T;
  }

  listApprovals(status: 'pending' | 'all' = 'all') {
    return this.request<{ items: ApprovalItem[] }>(`/api/approvals?status=${status}`);
  }

  decideApproval(id: string, action: 'approve' | 'reject' | 'cancel', note?: string) {
    return this.request<{ approval: ApprovalItem }>(`/api/approvals/${id}/decide`, {
      method: 'POST',
      body: JSON.stringify({ action, note, decidedBy: 'console-admin' }),
    });
  }

  listAudit(params: Record<string, string | number | undefined>) {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== '') qs.set(k, String(v));
    }
    return this.request<{ items: AuditItem[]; total: number }>(`/api/audit?${qs.toString()}`);
  }

  getAuditStats() {
    return this.request<AuditStats>('/api/audit/stats');
  }

  async downloadAuditJsonl() {
    const res = await fetch('/api/audit/export?format=jsonl', {
      headers: { Authorization: `Bearer ${this.token}` },
    });
    if (!res.ok) throw new Error(`Export failed (${res.status})`);
    const text = await res.text();
    const blob = new Blob([text], { type: 'application/x-ndjson' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'mcp-gate-audit.jsonl';
    a.click();
    URL.revokeObjectURL(url);
  }

  getPolicy() {
    return this.request<{ version: number; yaml: string; parsed: unknown }>('/api/policies');
  }

  listPolicyRevisions(limit = 15) {
    return this.request<{ activeVersion: number; items: PolicyRevisionItem[] }>(
      `/api/policies/revisions?limit=${limit}`,
    );
  }

  rollbackPolicy(revisionId: number) {
    return this.request<{ ok: boolean; rolledBackFrom: number; activeVersion: number }>(
      '/api/policies/rollback',
      {
        method: 'POST',
        body: JSON.stringify({ revisionId, updatedBy: 'console-admin' }),
      },
    );
  }

  validatePolicy(yaml: string) {
    return this.request<{ valid: boolean; rulesCount?: number; error?: string }>('/api/policies/validate', {
      method: 'POST',
      body: JSON.stringify({ yaml }),
    });
  }

  savePolicy(yaml: string) {
    return this.request<{ ok: boolean; version?: number; rulesCount?: number }>('/api/policies', {
      method: 'PUT',
      body: JSON.stringify({ yaml, updatedBy: 'console-admin' }),
    });
  }

  simulatePolicy(role: string, tool: string, args: Record<string, unknown>, yaml?: string) {
    return this.request<PolicySimulationResult>('/api/policies/simulate', {
      method: 'POST',
      body: JSON.stringify({ role, tool, args, yaml }),
    });
  }

  dryRunPolicy(yaml: string, limit = 500) {
    return this.request<PolicyDryRunResult>('/api/policies/dry-run', {
      method: 'POST',
      body: JSON.stringify({ yaml, limit }),
    });
  }

  listUpstreams() {
    return this.request<{ items: UpstreamStatus[] }>('/api/upstreams');
  }

  reconnectUpstream(id: string) {
    return this.request<{ upstream: UpstreamStatus }>(`/api/upstreams/${id}/reconnect`, {
      method: 'POST',
    });
  }

  listKeys() {
    return this.request<{ items: ApiKeyItem[] }>('/api/keys');
  }

  createKey(name: string, role: string) {
    return this.request<{ record: ApiKeyItem; rawKey: string }>('/api/keys', {
      method: 'POST',
      body: JSON.stringify({ name, role }),
    });
  }

  revokeKey(id: string) {
    return this.request<{ ok: boolean }>(`/api/keys/${id}`, { method: 'DELETE' });
  }
}
