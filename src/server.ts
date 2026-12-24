import crypto from 'node:crypto';
import { serve } from '@hono/node-server';
import {
  loadPolicyFromFile,
  loadRuntimeConfig,
  parsePolicyYaml,
  type PolicyConfig,
  type RuntimeConfig,
} from './config.js';
import { ApprovalManager } from './core/approvals.js';
import { AuditLogger } from './core/audit.js';
import { EventBus } from './core/events.js';
import { CircuitBreaker, TokenBucketLimiter } from './core/rateLimit.js';
import { CredentialVault } from './core/vault.js';
import { Repository } from './db/repository.js';
import { openDatabase } from './db/schema.js';
import { createApp } from './api/app.js';
import { GatewayCore } from './mcp/gatewayServer.js';
import { UpstreamManager } from './mcp/upstreamManager.js';

export interface StartedGateway {
  gateway: GatewayCore;
  adminToken: string;
  config: RuntimeConfig;
  app: ReturnType<typeof createApp>;
  policyLoadedFrom: 'database' | 'file';
  recoveredOrphanApprovals: number;
  close: () => Promise<void>;
}

export async function bootstrapGateway(overrides: Partial<RuntimeConfig> = {}): Promise<StartedGateway> {
  const config = loadRuntimeConfig(overrides);
  if (process.env.NODE_ENV === 'production' && !config.adminToken) {
    console.warn('[mcp-gate] WARNING: Running in NODE_ENV=production without MCP_GATE_ADMIN_TOKEN; generating ephemeral token.');
  }
  const adminToken = config.adminToken || `adm_${crypto.randomBytes(18).toString('base64url')}`;

  const db = openDatabase(config.dbPath);
  const repo = new Repository(db);
  const events = new EventBus();
  const vault = new CredentialVault(config.vaultPath, config.masterKey);
  const rateLimiter = new TokenBucketLimiter();
  const circuitBreaker = new CircuitBreaker();
  const upstreams = new UpstreamManager(vault, circuitBreaker, events);
  const approvals = new ApprovalManager(repo, events);
  const audit = new AuditLogger(repo, events);

  // Recover any pending/executing approvals left behind by an unclean shutdown
  const recoveredOrphanApprovals = approvals.recoverOnStartup();

  // Policy loading precedence: DB active revision > YAML file (unless policySource === 'file-only')
  let yamlText: string;
  let policyConfig: PolicyConfig;
  let policyVersion: number;
  let policyLoadedFrom: 'database' | 'file' = 'file';

  const latestRevision = config.policySource === 'db-first' ? repo.getLatestPolicyRevision() : null;
  if (latestRevision) {
    yamlText = latestRevision.yaml_content;
    policyConfig = parsePolicyYaml(yamlText);
    policyVersion = latestRevision.id;
    policyLoadedFrom = 'database';
  } else {
    const loaded = loadPolicyFromFile(config.policyPath);
    yamlText = loaded.yamlText;
    policyConfig = loaded.config;
    policyVersion = repo.savePolicyRevision(yamlText, 'bootstrap-file');
    policyLoadedFrom = 'file';
  }

  const gateway = new GatewayCore(
    policyConfig,
    yamlText,
    repo,
    upstreams,
    approvals,
    audit,
    rateLimiter,
    circuitBreaker,
    vault,
    events,
    policyVersion,
  );

  await upstreams.syncConfigs(policyConfig.upstreams);

  const app = createApp(gateway, adminToken);

  return {
    gateway,
    adminToken,
    config,
    app,
    policyLoadedFrom,
    recoveredOrphanApprovals,
    close: async () => {
      approvals.dispose();
      await upstreams.closeAll();
      db.close();
    },
  };
}

export async function startHttpServer(overrides: Partial<RuntimeConfig> = {}): Promise<StartedGateway> {
  const started = await bootstrapGateway(overrides);
  const existingKeys = started.gateway.repo.listApiKeys();

  console.log(
    `[mcp-gate] Policy v${started.gateway.getPolicyVersion()} loaded from ${started.policyLoadedFrom === 'database' ? 'SQLite revision' : started.config.policyPath}`,
  );
  if (started.recoveredOrphanApprovals > 0) {
    console.log(`[mcp-gate] Recovered ${started.recoveredOrphanApprovals} orphaned approval(s) from prior session`);
  }
  console.log(`[mcp-gate] SQLite database: ${started.config.dbPath}`);
  if (!started.config.adminToken) {
    console.log(`[mcp-gate] Generated Admin Token (save this): ${started.adminToken}`);
  }

  if (existingKeys.length === 0) {
    const analyst = started.gateway.repo.createApiKey('demo-analyst', 'analyst');
    const operator = started.gateway.repo.createApiKey('demo-operator', 'operator');
    console.log(`[mcp-gate] Bootstrapped initial API keys:`);
    console.log(`  - analyst  (${analyst.record.name}): ${analyst.rawKey}`);
    console.log(`  - operator (${operator.record.name}): ${operator.rawKey}`);
  }

  const server = serve({
    fetch: started.app.fetch,
    hostname: started.config.host,
    port: started.config.port,
  });

  console.log(`[mcp-gate] Listening on http://${started.config.host}:${started.config.port}`);

  const shutdown = async () => {
    server.close();
    await started.close();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());

  return started;
}
