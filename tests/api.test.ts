import path from 'node:path';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { bootstrapGateway, type StartedGateway } from '../src/server.js';

describe('mcp-gate Control Plane API & Security', () => {
  let started: StartedGateway;

  beforeAll(async () => {
    const policyPath = path.resolve(process.cwd(), 'config/policy.example.yaml');
    started = await bootstrapGateway({
      policyPath,
      dbPath: ':memory:',
      adminToken: 'api-test-admin-secret',
    });
  }, 20_000);

  afterAll(async () => {
    if (started) await started.close();
  });

  function adminHeaders() {
    return {
      Authorization: 'Bearer api-test-admin-secret',
      'Content-Type': 'application/json',
    };
  }

  it('rejects unauthenticated requests to admin endpoints and /mcp', async () => {
    const r1 = await started.app.request('/api/keys');
    expect(r1.status).toBe(401);

    const r2 = await started.app.request('/api/keys', {
      headers: { Authorization: 'Bearer wrong-token' },
    });
    expect(r2.status).toBe(401);

    const r3 = await started.app.request('/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
    });
    expect(r3.status).toBe(401);
  });

  it('supports full API key lifecycle: create -> use on /mcp -> revoke -> 401', async () => {
    const createRes = await started.app.request('/api/keys', {
      method: 'POST',
      headers: adminHeaders(),
      body: JSON.stringify({ name: 'ci-bot', role: 'analyst' }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { record: { id: string }; rawKey: string };
    expect(created.rawKey).toMatch(/^mg_/);

    // Key works on /mcp
    const pingOk = await started.app.request('/mcp', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${created.rawKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
    });
    expect(pingOk.status).toBe(200);

    // Revoke key
    const revokeRes = await started.app.request(`/api/keys/${created.record.id}`, {
      method: 'DELETE',
      headers: adminHeaders(),
    });
    expect(revokeRes.status).toBe(200);

    // Revoked key is immediately rejected
    const pingDenied = await started.app.request('/mcp', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${created.rawKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'ping' }),
    });
    expect(pingDenied.status).toBe(401);
  });

  it('rejects invalid policy YAML and hot-reloads valid policy updates', async () => {
    const badRes = await started.app.request('/api/policies/validate', {
      method: 'POST',
      headers: adminHeaders(),
      body: JSON.stringify({ yaml: 'version: 999\nrules: not-an-array' }),
    });
    expect(badRes.status).toBe(400);
    const badBody = (await badRes.json()) as { valid: boolean; error?: string };
    expect(badBody.valid).toBe(false);

    // Fetch current policy and add a strict deny rule for demo__read_doc for a new role 'guest'
    const getRes = await started.app.request('/api/policies', { headers: adminHeaders() });
    const { yaml } = (await getRes.json()) as { yaml: string };
    const updatedYaml = yaml.replace(
      'roles:',
      'roles:\n  guest:\n    description: "Zero-access guest role"\n    rateLimit:\n      requestsPerMinute: 1',
    );

    const putRes = await started.app.request('/api/policies', {
      method: 'PUT',
      headers: adminHeaders(),
      body: JSON.stringify({ yaml: updatedYaml, updatedBy: 'api-test' }),
    });
    expect(putRes.status).toBe(200);

    // Create a guest key with 1 RPM limit and verify rate limiting on 2nd call
    const guestKeyRes = await started.app.request('/api/keys', {
      method: 'POST',
      headers: adminHeaders(),
      body: JSON.stringify({ name: 'guest-test', role: 'guest' }),
    });
    const { rawKey: guestKey } = (await guestKeyRes.json()) as { rawKey: string };

    const call1 = await started.app.request('/mcp', {
      method: 'POST',
      headers: { Authorization: `Bearer ${guestKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 10,
        method: 'tools/call',
        params: { name: 'demo__read_doc', arguments: { doc_id: 'd1' } },
      }),
    });
    expect(call1.status).toBe(200);

    const call2 = await started.app.request('/mcp', {
      method: 'POST',
      headers: { Authorization: `Bearer ${guestKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 11,
        method: 'tools/call',
        params: { name: 'demo__read_doc', arguments: { doc_id: 'd2' } },
      }),
    });
    const call2Body = (await call2.json()) as { result: { isError: boolean; content: Array<{ text: string }> } };
    expect(call2Body.result.isError).toBe(true);
    expect(call2Body.result.content[0].text).toContain('Rate limit exceeded');

    const statsRes = await started.app.request('/api/audit/stats', { headers: adminHeaders() });
    expect(statsRes.status).toBe(200);
    const stats = (await statsRes.json()) as { total: number; blocked: number };
    expect(stats.total).toBeGreaterThanOrEqual(2);
    expect(stats.blocked).toBeGreaterThanOrEqual(2);
  });
});
