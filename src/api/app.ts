import fs from 'node:fs';
import path from 'node:path';
import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { parsePolicyYaml } from '../config.js';
import { PolicyEngine } from '../core/policy.js';
import type { GatewayCore, JsonRpcRequest } from '../mcp/gatewayServer.js';
import { adminAuthMiddleware, mcpApiKeyAuth } from './auth.js';

const MIME_MAP: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8',
  '.ico': 'image/x-icon',
};

export function createApp(gateway: GatewayCore, adminToken: string, webDistDir?: string): Hono {
  const app = new Hono();

  // Health endpoints: /livez (process liveness), /readyz (upstream readiness), /healthz (combined summary)
  app.get('/livez', (c) => c.json({ status: 'ok' }));

  app.get('/readyz', (c) => {
    const readiness = gateway.upstreams.isReady();
    const upstreams = gateway.upstreams.listStatuses().map((u) => ({
      id: u.id,
      enabled: u.enabled,
      required: u.required,
      connected: u.connected,
      toolCount: u.toolCount,
    }));
    if (!readiness.ready) {
      return c.json({ status: 'not_ready', reason: readiness.reason, upstreams }, 503);
    }
    return c.json({ status: 'ready', upstreams }, 200);
  });

  app.get('/healthz', (c) =>
    c.json({
      status: 'ok',
      policyVersion: gateway.getPolicyVersion(),
      ready: gateway.upstreams.isReady().ready,
      upstreams: gateway.upstreams.listStatuses().map((u) => ({
        id: u.id,
        connected: u.connected,
        toolCount: u.toolCount,
      })),
    }),
  );
  app.get('/api/health', (c) => c.json({ status: 'ok' }));

  // MCP Streamable HTTP endpoint
  app.post('/mcp', async (c) => {
    const caller = mcpApiKeyAuth(gateway.repo, c.req.header('Authorization'));
    if (!caller) {
      return c.json(
        {
          jsonrpc: '2.0',
          id: null,
          error: { code: -32001, message: 'Unauthorized: valid Bearer API key required' },
        },
        401,
      );
    }

    let body: JsonRpcRequest;
    try {
      body = (await c.req.json()) as JsonRpcRequest;
    } catch {
      return c.json(
        {
          jsonrpc: '2.0',
          id: null,
          error: { code: -32700, message: 'Parse error: invalid JSON body' },
        },
        400,
      );
    }

    const traceId = c.req.header('X-Trace-Id');
    const resp = await gateway.handleMcpJsonRpc(body, caller, traceId);
    if (resp === null) {
      return c.body(null, 202);
    }
    return c.json(resp, 200);
  });

  app.get('/mcp', (c) =>
    c.json({
      service: 'mcp-gate',
      transport: 'streamable-http',
      hint: 'Send JSON-RPC 2.0 POST requests with Authorization: Bearer <api_key>',
    }),
  );

  app.delete('/mcp', (c) => c.body(null, 204));

  // Protected Admin Console API
  const api = new Hono();
  api.use('*', adminAuthMiddleware(adminToken));

  // SSE Real-time Event Stream
  api.get('/events', (c) => {
    return streamSSE(c, async (stream) => {
      await stream.writeSSE({ event: 'connected', data: JSON.stringify({ ok: true }) });
      const unsubscribe = gateway.events.subscribe((evt) => {
        void stream.writeSSE({
          event: evt.type,
          data: JSON.stringify(evt),
        });
      });

      const keepalive = setInterval(() => {
        void stream.writeSSE({ event: 'ping', data: '{}' });
      }, 20000);

      stream.onAbort(() => {
        clearInterval(keepalive);
        unsubscribe();
      });

      await new Promise<void>((resolve) => {
        stream.onAbort(() => resolve());
      });
    });
  });

  // Approvals
  api.get('/approvals', (c) => {
    const statusParam = c.req.query('status') === 'pending' ? 'pending' : 'all';
    const items = gateway.repo.listApprovals(statusParam);
    return c.json({ items });
  });

  api.post('/approvals/:id/decide', async (c) => {
    const id = c.req.param('id');
    const body = (await c.req.json().catch(() => ({}))) as {
      action?: 'approve' | 'reject' | 'cancel';
      note?: string;
      decidedBy?: string;
    };
    if (body.action !== 'approve' && body.action !== 'reject' && body.action !== 'cancel') {
      return c.json({ error: "action must be 'approve', 'reject', or 'cancel'" }, 400);
    }
    const updated = gateway.approvals.decide(
      id,
      body.action,
      body.decidedBy || 'admin',
      body.note ?? null,
    );
    if (!updated) {
      return c.json({ error: 'Approval not found or already decided' }, 404);
    }
    return c.json({ approval: updated });
  });

  // Audit logs
  api.get('/audit/stats', (c) => c.json(gateway.repo.getAuditStats()));

  api.get('/audit/export', (c) => {
    const limit = Number(c.req.query('limit') ?? 500);
    const jsonl = gateway.audit.exportJsonl(limit);
    return new Response(jsonl + (jsonl ? '\n' : ''), {
      status: 200,
      headers: {
        'Content-Type': 'application/x-ndjson; charset=utf-8',
        'Content-Disposition': 'attachment; filename="mcp-gate-audit.jsonl"',
      },
    });
  });

  api.get('/audit', (c) => {
    const result = gateway.repo.queryAuditLogs({
      q: c.req.query('q') || undefined,
      role: c.req.query('role') || undefined,
      decision: c.req.query('decision') || undefined,
      status: c.req.query('status') || undefined,
      limit: Number(c.req.query('limit') ?? 50),
      offset: Number(c.req.query('offset') ?? 0),
    });
    return c.json(result);
  });

  api.get('/audit/:id', (c) => {
    const rec = gateway.repo.getAuditLog(c.req.param('id'));
    if (!rec) return c.json({ error: 'Audit record not found' }, 404);
    return c.json({ record: rec });
  });

  // Policies
  api.get('/policies', (c) =>
    c.json({
      version: gateway.getPolicyVersion(),
      yaml: gateway.getPolicyYaml(),
      parsed: gateway.getPolicyConfig(),
    }),
  );

  api.get('/policies/revisions', (c) => {
    const limit = Number(c.req.query('limit') ?? 20);
    return c.json({
      activeVersion: gateway.getPolicyVersion(),
      items: gateway.repo.listPolicyRevisions(limit),
    });
  });

  api.post('/policies/rollback', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { revisionId?: number; updatedBy?: string };
    const revId = Number(body.revisionId);
    if (!Number.isInteger(revId) || revId <= 0) {
      return c.json({ error: 'Valid positive integer revisionId is required' }, 400);
    }
    const target = gateway.repo.getPolicyRevision(revId);
    if (!target) {
      return c.json({ error: `Policy revision ${revId} not found` }, 404);
    }
    const parsed = parsePolicyYaml(target.yaml_content);
    const newVersion = await gateway.reloadPolicy(
      parsed,
      target.yaml_content,
      body.updatedBy || `rollback-to-v${revId}`,
    );
    return c.json({ ok: true, rolledBackFrom: revId, activeVersion: newVersion });
  });

  api.post('/policies/validate', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { yaml?: string };
    try {
      const parsed = parsePolicyYaml(String(body.yaml ?? ''));
      return c.json({ valid: true, rulesCount: parsed.rules.length, upstreamsCount: parsed.upstreams.length });
    } catch (err) {
      return c.json({ valid: false, error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  api.put('/policies', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { yaml?: string; updatedBy?: string };
    const yamlText = String(body.yaml ?? '');
    try {
      const parsed = parsePolicyYaml(yamlText);
      const version = await gateway.reloadPolicy(parsed, yamlText, body.updatedBy || 'admin');
      return c.json({ ok: true, version, rulesCount: parsed.rules.length });
    } catch (err) {
      return c.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  api.post('/policies/simulate', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      role?: string;
      tool?: string;
      args?: Record<string, unknown>;
      yaml?: string;
    };
    try {
      const engine = body.yaml
        ? new PolicyEngine(parsePolicyYaml(body.yaml))
        : gateway.getPolicyEngine();
      const role = String(body.role ?? '');
      const tool = String(body.tool ?? '');
      const args = (body.args && typeof body.args === 'object' ? body.args : {}) as Record<string, unknown>;
      const result = engine.evaluateWithTrace(role, tool, args);
      const visibleInList = engine.isToolVisibleToRole(role, tool);
      return c.json({ ...result, visibleInList });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  api.post('/policies/dry-run', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { yaml?: string; limit?: number };
    const yamlText = String(body.yaml ?? '');
    if (!yamlText.trim()) {
      return c.json({ error: 'Candidate policy yaml is required' }, 400);
    }
    try {
      const candidateEngine = new PolicyEngine(parsePolicyYaml(yamlText));
      const currentEngine = gateway.getPolicyEngine();
      const limit = Math.min(500, Math.max(1, Number(body.limit ?? 500)));
      const { items } = gateway.repo.queryAuditLogs({ limit, offset: 0 });

      const before = { allow: 0, approval: 0, deny: 0 };
      const after = { allow: 0, approval: 0, deny: 0 };
      let unreplayableRedacted = 0;
      let changedDecisions = 0;
      const sampleChanges: Array<{
        auditId: string;
        role: string;
        toolName: string;
        beforeAction: string;
        afterAction: string;
        afterRuleId: string | null;
      }> = [];

      for (const rec of items) {
        if (rec.redaction_hits > 0) {
          unreplayableRedacted += 1;
        }
        let parsedArgs: Record<string, unknown> = {};
        try {
          const parsed = JSON.parse(rec.args_redacted_json);
          if (parsed && typeof parsed === 'object') parsedArgs = parsed as Record<string, unknown>;
        } catch {
          // ignore
        }

        const prev = currentEngine.evaluate(rec.role, rec.tool_name, parsedArgs);
        const next = candidateEngine.evaluate(rec.role, rec.tool_name, parsedArgs);
        before[prev.action] += 1;
        after[next.action] += 1;

        if (prev.action !== next.action) {
          changedDecisions += 1;
          if (sampleChanges.length < 25) {
            sampleChanges.push({
              auditId: rec.id,
              role: rec.role,
              toolName: rec.tool_name,
              beforeAction: prev.action,
              afterAction: next.action,
              afterRuleId: next.ruleId,
            });
          }
        }
      }

      return c.json({
        totalReplayed: items.length,
        unreplayableRedacted,
        before,
        after,
        changedDecisions,
        sampleChanges,
      });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  // Upstreams
  api.get('/upstreams', (c) => c.json({ items: gateway.upstreams.listStatuses() }));

  api.post('/upstreams/:id/reconnect', async (c) => {
    const status = await gateway.upstreams.reconnect(c.req.param('id'));
    if (!status) return c.json({ error: 'Upstream not found' }, 404);
    return c.json({ upstream: status });
  });

  // API Keys
  api.get('/keys', (c) => c.json({ items: gateway.repo.listApiKeys() }));

  api.post('/keys', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { name?: string; role?: string };
    const name = String(body.name ?? '').trim();
    const role = String(body.role ?? '').trim();
    if (!name || !role) {
      return c.json({ error: 'name and role are required' }, 400);
    }
    const created = gateway.repo.createApiKey(name, role);
    return c.json(created, 201);
  });

  api.delete('/keys/:id', (c) => {
    const ok = gateway.repo.revokeApiKey(c.req.param('id'));
    if (!ok) return c.json({ error: 'API key not found' }, 404);
    return c.json({ ok: true });
  });

  app.route('/api', api);

  // Static Web Console hosting
  const staticRoot = webDistDir ? path.resolve(webDistDir) : path.resolve(process.cwd(), 'dist/web');
  app.get('*', (c) => {
    if (!fs.existsSync(staticRoot)) {
      return c.html(
        '<!doctype html><html><body><h1>mcp-gate</h1><p>Web console not built yet. Run <code>npm run build</code>.</p></body></html>',
      );
    }
    const reqPath = c.req.path === '/' ? '/index.html' : c.req.path;
    const candidate = path.resolve(staticRoot, '.' + reqPath);
    if (!candidate.startsWith(staticRoot)) {
      return c.text('Forbidden', 403);
    }
    const targetFile = fs.existsSync(candidate) && fs.statSync(candidate).isFile()
      ? candidate
      : path.join(staticRoot, 'index.html');
    if (!fs.existsSync(targetFile)) {
      return c.text('Not Found', 404);
    }
    const ext = path.extname(targetFile);
    const content = fs.readFileSync(targetFile);
    return new Response(content, {
      status: 200,
      headers: { 'Content-Type': MIME_MAP[ext] ?? 'application/octet-stream' },
    });
  });

  return app;
}
