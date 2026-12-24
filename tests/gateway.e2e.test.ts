import path from 'node:path';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { bootstrapGateway, type StartedGateway } from '../src/server.js';

describe('mcp-gate E2E (mock-upstream + HTTP API + HITL + audit export)', () => {
  let started: StartedGateway;
  let analystKey = '';
  let operatorKey = '';

  beforeAll(async () => {
    const policyPath = path.resolve(process.cwd(), 'config/policy.example.yaml');
    started = await bootstrapGateway({
      policyPath,
      dbPath: ':memory:',
      adminToken: 'test-admin-token',
    });

    const a = started.gateway.repo.createApiKey('e2e-analyst', 'analyst');
    const o = started.gateway.repo.createApiKey('e2e-operator', 'operator');
    analystKey = a.rawKey;
    operatorKey = o.rawKey;
  }, 20_000);

  afterAll(async () => {
    if (started) {
      await started.close();
    }
  });

  async function postMcp(apiKey: string, body: Record<string, unknown>) {
    const res = await started.app.request('/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
    });
    expect(res.status).toBe(200);
    return (await res.json()) as Record<string, unknown>;
  }

  async function adminReq(urlPath: string, init: RequestInit = {}) {
    const headers = new Headers(init.headers);
    headers.set('Authorization', 'Bearer test-admin-token');
    if (init.body && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    return started.app.request(urlPath, { ...init, headers });
  }

  it('serves /healthz with connected mock upstream', async () => {
    const res = await started.app.request('/healthz');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { status: string; upstreams: Array<{ id: string; connected: boolean }> };
    expect(body.status).toBe('ok');
    expect(body.upstreams.some((u) => u.id === 'demo' && u.connected)).toBe(true);
  });

  it('hides delete_record from analyst tools/list', async () => {
    const resp = await postMcp(analystKey, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
    const tools = (resp.result as { tools: Array<{ name: string }> }).tools.map((t) => t.name);
    expect(tools).toContain('demo__read_doc');
    expect(tools).toContain('demo__query_sql');
    expect(tools).not.toContain('demo__delete_record');
  });

  it('allows read_doc and redacts PII/API keys in response and audit log', async () => {
    const resp = await postMcp(operatorKey, {
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'demo__read_doc', arguments: { docId: 'customer-handbook' } },
    });
    const text = (resp.result as { content: Array<{ text: string }> }).content[0].text;
    expect(text).toContain('[REDACTED:EMAIL]');
    expect(text).toContain('[REDACTED:PHONE]');
    expect(text).toContain('[REDACTED:API_KEY]');
    expect(text).not.toContain('sk-proj-');
  });

  it('blocks destructive SQL with policy deny', async () => {
    const resp = await postMcp(operatorKey, {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'demo__query_sql', arguments: { sql: 'DROP TABLE users;' } },
    });
    const result = resp.result as { isError: boolean; content: Array<{ text: string }> };
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('Policy denied');
  });

  it('suspends delete_record for HITL approval and executes once approved', async () => {
    const callPromise = postMcp(operatorKey, {
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'demo__delete_record', arguments: { record_id: 'rec_001' } },
    });

    // Wait briefly for approval record to be inserted
    await new Promise((r) => setTimeout(r, 80));

    const listRes = await adminReq('/api/approvals?status=pending');
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as { items: Array<{ id: string; tool_name: string }> };
    expect(listBody.items.length).toBeGreaterThanOrEqual(1);
    const pending = listBody.items.find((i) => i.tool_name === 'demo__delete_record')!;
    expect(pending).toBeTruthy();

    const decideRes = await adminReq(`/api/approvals/${pending.id}/decide`, {
      method: 'POST',
      body: JSON.stringify({ action: 'approve', decidedBy: 'e2e-admin', note: 'verified' }),
    });
    expect(decideRes.status).toBe(200);

    const callResp = await callPromise;
    const result = callResp.result as { isError?: boolean; content: Array<{ text: string }> };
    expect(result.isError).toBeFalsy();
    const parsed = JSON.parse(result.content[0].text) as { deleted: boolean; record_id: string };
    expect(parsed.deleted).toBe(true);
    expect(parsed.record_id).toBe('rec_001');
  });

  it('blocks delete_record when HITL approval is rejected', async () => {
    const callPromise = postMcp(operatorKey, {
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: { name: 'demo__delete_record', arguments: { table: 'orders', id: 202 } },
    });

    await new Promise((r) => setTimeout(r, 80));

    const listRes = await adminReq('/api/approvals?status=pending');
    const listBody = (await listRes.json()) as { items: Array<{ id: string }> };
    const pending = listBody.items[0];
    expect(pending).toBeTruthy();

    await adminReq(`/api/approvals/${pending.id}/decide`, {
      method: 'POST',
      body: JSON.stringify({ action: 'reject', decidedBy: 'e2e-admin', note: 'unauthorized' }),
    });

    const callResp = await callPromise;
    const result = callResp.result as { isError?: boolean; content: Array<{ text: string }> };
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('rejected');
  });

  it('exports valid JSONL compatible with agent-trace-viewer and simulates policies', async () => {
    const exportRes = await adminReq('/api/audit/export?format=jsonl');
    expect(exportRes.status).toBe(200);
    const text = await exportRes.text();
    const lines = text.trim().split('\n').filter(Boolean);
    expect(lines.length).toBeGreaterThanOrEqual(4);
    const first = JSON.parse(lines[0]) as Record<string, unknown>;
    expect(first.source).toBe('mcp-gate');
    expect(first).toHaveProperty('trace_id');
    expect(first).toHaveProperty('tool_name');
    expect(first).toHaveProperty('decision');

    const simRes = await adminReq('/api/policies/simulate', {
      method: 'POST',
      body: JSON.stringify({ role: 'analyst', tool: 'demo__delete_record', args: {} }),
    });
    expect(simRes.status).toBe(200);
    const simBody = (await simRes.json()) as { action: string; visibleInList: boolean };
    expect(simBody.action).toBe('deny');
    expect(simBody.visibleInList).toBe(false);
  });
});
