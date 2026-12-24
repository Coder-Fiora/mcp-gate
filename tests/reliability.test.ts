import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { bootstrapGateway } from '../src/server.js';
import { buildIsolatedStdioEnv } from '../src/mcp/upstreamManager.js';
import { CredentialVault } from '../src/core/vault.js';
import type { UpstreamConfig } from '../src/config.js';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-gate-rel-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('P0 reliability & governance regressions', () => {
  it('persists updated policy across gateway restarts and supports rollback', async () => {
    const dir = makeTempDir();
    const dbPath = path.join(dir, 'gate.db');
    const policyPath = path.resolve(process.cwd(), 'config/policy.example.yaml');

    const gw1 = await bootstrapGateway({
      dbPath,
      policyPath,
      adminToken: 'rel-admin',
      vaultPath: path.join(dir, 'vault.enc.json'),
    });
    expect(gw1.policyLoadedFrom).toBe('file');
    expect(gw1.gateway.getPolicyConfig().defaults.approvalTimeoutSec).toBe(120);

    const updatedYaml = gw1.gateway.getPolicyYaml().replace('approvalTimeoutSec: 120', 'approvalTimeoutSec: 76');
    const putRes = await gw1.app.request('/api/policies', {
      method: 'PUT',
      headers: {
        Authorization: 'Bearer rel-admin',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ yaml: updatedYaml, updatedBy: 'qa-engineer' }),
    });
    expect(putRes.status).toBe(200);
    const putBody = (await putRes.json()) as { version: number };
    expect(putBody.version).toBeGreaterThan(1);
    expect(gw1.gateway.getPolicyConfig().defaults.approvalTimeoutSec).toBe(76);
    await gw1.close();

    // Restart against the same SQLite DB: updated policy must remain active
    const gw2 = await bootstrapGateway({
      dbPath,
      policyPath,
      adminToken: 'rel-admin',
      vaultPath: path.join(dir, 'vault.enc.json'),
    });
    expect(gw2.policyLoadedFrom).toBe('database');
    expect(gw2.gateway.getPolicyConfig().defaults.approvalTimeoutSec).toBe(76);

    // Rollback to v1 restores 120s
    const rbRes = await gw2.app.request('/api/policies/rollback', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer rel-admin',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ revisionId: 1 }),
    });
    expect(rbRes.status).toBe(200);
    expect(gw2.gateway.getPolicyConfig().defaults.approvalTimeoutSec).toBe(120);
    await gw2.close();
  });

  it('expires pending approvals on shutdown/restart so ghost approvals cannot be approved', async () => {
    const dir = makeTempDir();
    const dbPath = path.join(dir, 'gate.db');
    const policyPath = path.resolve(process.cwd(), 'config/policy.example.yaml');

    const gw1 = await bootstrapGateway({
      dbPath,
      policyPath,
      adminToken: 'rel-admin',
      vaultPath: path.join(dir, 'vault.enc.json'),
    });
    const op = gw1.gateway.repo.createApiKey('op', 'operator');

    // Start a tool call requiring approval (do not await yet)
    const callPromise = gw1.app.request('/mcp', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${op.rawKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'demo__delete_record', arguments: { record_id: 'rec_001' } },
      }),
    });

    // Wait briefly until approval row is created
    let pendingId = '';
    for (let i = 0; i < 20; i++) {
      const pending = gw1.gateway.repo.listApprovals('pending');
      if (pending.length > 0) {
        pendingId = pending[0].id;
        expect(pending[0].summary).toContain('demo__delete_record');
        break;
      }
      await new Promise((r) => setTimeout(r, 25));
    }
    expect(pendingId).toBeTruthy();

    // Close gateway while approval is still pending
    await gw1.close();
    await callPromise;

    // Restart gateway: approval must already be expired, and deciding it must fail with 404
    const gw2 = await bootstrapGateway({
      dbPath,
      policyPath,
      adminToken: 'rel-admin',
      vaultPath: path.join(dir, 'vault.enc.json'),
    });
    const rec = gw2.gateway.repo.getApproval(pendingId);
    expect(rec?.status).toBe('expired');

    const decideRes = await gw2.app.request(`/api/approvals/${pendingId}/decide`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer rel-admin',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ action: 'approve' }),
    });
    expect(decideRes.status).toBe(404);
    await gw2.close();
  });

  it('records tool_error when upstream returns isError: true and exposes Trace Schema v1.0', async () => {
    const dir = makeTempDir();
    const dbPath = path.join(dir, 'gate.db');
    const policyPath = path.resolve(process.cwd(), 'config/policy.example.yaml');

    const gw = await bootstrapGateway({
      dbPath,
      policyPath,
      adminToken: 'rel-admin',
      vaultPath: path.join(dir, 'vault.enc.json'),
    });
    const analyst = gw.gateway.repo.createApiKey('ana', 'analyst');

    const res = await gw.app.request('/mcp', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${analyst.rawKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'demo__read_doc', arguments: { doc_id: '__trigger_error__' } },
      }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { result: { isError?: boolean } };
    expect(body.result.isError).toBe(true);

    const { items } = gw.gateway.repo.queryAuditLogs({ limit: 5 });
    expect(items[0].status).toBe('tool_error');
    expect(items[0].error_msg).toContain('__trigger_error__');
    expect(items[0].started_at).toBeTruthy();
    expect(items[0].ended_at).toBeTruthy();
    expect(items[0].policy_version).toBe(1);

    // Exported JSONL must conform to Trace Schema v1.0
    const exportRes = await gw.app.request('/api/audit/export', {
      headers: { Authorization: 'Bearer rel-admin' },
    });
    const lines = (await exportRes.text()).trim().split('\n');
    const parsed = JSON.parse(lines[0]) as Record<string, unknown>;
    expect(parsed.schema_version).toBe('1.0');
    expect(parsed.status).toBe('tool_error');
    expect(parsed.started_at).toBeTruthy();
    expect(parsed.ended_at).toBeTruthy();

    // Check /livez and /readyz
    const liveRes = await gw.app.request('/livez');
    expect(liveRes.status).toBe(200);
    const readyRes = await gw.app.request('/readyz');
    expect(readyRes.status).toBe(200);

    await gw.close();
  });

  it('isolates stdio child process environment variables by default', () => {
    const dir = makeTempDir();
    const vault = new CredentialVault(path.join(dir, 'vault.enc.json'));
    const cfg: UpstreamConfig = {
      id: 'isolated',
      transport: 'stdio',
      command: 'node',
      args: [],
      headers: {},
      env: { EXPLICIT_VAR: 'allowed' },
      envAllowlist: ['ALLOWED_HOST_VAR'],
      enabled: true,
      required: false,
      timeoutMs: 5000,
      circuitBreaker: { failureThreshold: 5, cooldownSec: 30 },
    };

    const isolated = buildIsolatedStdioEnv(cfg, vault, {
      PATH: '/usr/bin',
      ALLOWED_HOST_VAR: 'yes',
      AWS_SECRET_ACCESS_KEY: 'super-secret-must-not-leak',
      MCP_GATE_ADMIN_TOKEN: 'admin-token-must-not-leak',
    });

    expect(isolated.PATH).toBe('/usr/bin');
    expect(isolated.ALLOWED_HOST_VAR).toBe('yes');
    expect(isolated.EXPLICIT_VAR).toBe('allowed');
    expect(isolated.AWS_SECRET_ACCESS_KEY).toBeUndefined();
    expect(isolated.MCP_GATE_ADMIN_TOKEN).toBeUndefined();
  });

  it('supports Policy Playground step trace and historical Policy Dry Run impact analysis', async () => {
    const dir = makeTempDir();
    const dbPath = path.join(dir, 'gate.db');
    const policyPath = path.resolve(process.cwd(), 'config/policy.example.yaml');

    const gw = await bootstrapGateway({
      dbPath,
      policyPath,
      adminToken: 'rel-admin',
      vaultPath: path.join(dir, 'vault.enc.json'),
    });
    const analyst = gw.gateway.repo.createApiKey('ana', 'analyst');

    // Generate 1 allowed audit record
    await gw.app.request('/mcp', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${analyst.rawKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'demo__query_sql', arguments: { sql: 'SELECT 1' } },
      }),
    });

    // Playground step trace
    const simRes = await gw.app.request('/api/policies/simulate', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer rel-admin',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        role: 'analyst',
        tool: 'demo__query_sql',
        args: { sql: 'SELECT 1' },
      }),
    });
    expect(simRes.status).toBe(200);
    const simBody = (await simRes.json()) as { action: string; steps: Array<{ ruleId: string; matched: boolean }> };
    expect(simBody.action).toBe('allow');
    expect(simBody.steps.length).toBeGreaterThan(0);
    expect(simBody.steps.some((s) => s.ruleId === 'allow-read-tools' && s.matched)).toBe(true);

    // Dry Run changing allow-read-tools from allow -> approval
    const stricterYaml = gw.gateway.getPolicyYaml().replace(
      'action: allow\n    reason: "Read-only inspection and query tools are allowed"',
      'action: approval\n    reason: "Require approval for reads"',
    );
    const dryRes = await gw.app.request('/api/policies/dry-run', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer rel-admin',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ yaml: stricterYaml }),
    });
    expect(dryRes.status).toBe(200);
    const dryBody = (await dryRes.json()) as {
      totalReplayed: number;
      before: { allow: number; approval: number; deny: number };
      after: { allow: number; approval: number; deny: number };
      changedDecisions: number;
    };
    expect(dryBody.totalReplayed).toBe(1);
    expect(dryBody.before.allow).toBe(1);
    expect(dryBody.after.approval).toBe(1);
    expect(dryBody.changedDecisions).toBe(1);

    await gw.close();
  });
});
