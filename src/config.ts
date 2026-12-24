import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { z } from 'zod';

const RateLimitSchema = z.object({
  requestsPerMinute: z.number().int().positive().default(60),
});

const CircuitBreakerSchema = z.object({
  failureThreshold: z.number().int().positive().default(5),
  cooldownSec: z.number().int().positive().default(30),
});

const UpstreamSchema = z.object({
  id: z.string().regex(/^[a-zA-Z0-9_-]+$/, 'Upstream id must be alphanumeric/dash/underscore'),
  transport: z.enum(['stdio', 'http']),
  command: z.string().optional(),
  args: z.array(z.string()).default([]),
  url: z.string().optional(),
  headers: z.record(z.string()).default({}),
  env: z.record(z.string()).default({}),
  envAllowlist: z.array(z.string()).default([]),
  enabled: z.boolean().default(true),
  required: z.boolean().default(false),
  timeoutMs: z.number().int().positive().default(30000),
  circuitBreaker: CircuitBreakerSchema.default({ failureThreshold: 5, cooldownSec: 30 }),
}).refine(
  (u) => (u.transport === 'stdio' ? Boolean(u.command) : Boolean(u.url)),
  { message: 'stdio upstream requires command; http upstream requires url' },
);

const RoleSchema = z.object({
  description: z.string().default(''),
  rateLimit: RateLimitSchema.optional(),
});

const RuleMatchSchema = z.object({
  roles: z.array(z.string()).optional(),
  tools: z.array(z.string()).min(1),
  argsRegex: z.record(z.string().max(256)).optional(),
});

export const RuleSchema = z.object({
  id: z.string().min(1),
  match: RuleMatchSchema,
  action: z.enum(['allow', 'approval', 'deny']),
  reason: z.string().default(''),
  priority: z.number().int().default(0),
});

const WebhookSchema = z.object({
  id: z.string().min(1),
  type: z.enum(['feishu', 'dingtalk', 'slack', 'generic']).default('generic'),
  url: z.string().min(1),
  events: z.array(z.enum(['approval.created', 'approval.decided', 'policy.denied'])).default(['approval.created']),
  enabled: z.boolean().default(true),
  secret: z.string().optional(),
});

export const PolicyConfigSchema = z.object({
  version: z.literal(1).default(1),
  defaults: z.object({
    action: z.enum(['allow', 'approval', 'deny']).default('deny'),
    approvalTimeoutSec: z.number().int().positive().default(120),
    rateLimit: RateLimitSchema.default({ requestsPerMinute: 60 }),
    redact: z.object({
      enabled: z.boolean().default(true),
      extraPatterns: z.array(z.object({
        name: z.string().min(1),
        pattern: z.string().min(1).max(256),
        replacement: z.string().default('[REDACTED]'),
      })).default([]),
    }).default({ enabled: true, extraPatterns: [] }),
  }).default({
    action: 'deny',
    approvalTimeoutSec: 120,
    rateLimit: { requestsPerMinute: 60 },
    redact: { enabled: true, extraPatterns: [] },
  }),
  upstreams: z.array(UpstreamSchema).default([]),
  roles: z.record(RoleSchema).default({}),
  rules: z.array(RuleSchema).default([]),
  webhooks: z.array(WebhookSchema).default([]),
});

export type PolicyConfig = z.infer<typeof PolicyConfigSchema>;
export type UpstreamConfig = z.infer<typeof UpstreamSchema>;
export type PolicyRule = z.infer<typeof RuleSchema>;
export type WebhookConfig = z.infer<typeof WebhookSchema>;

export interface RuntimeConfig {
  host: string;
  port: number;
  dbPath: string;
  policyPath: string;
  policySource: 'db-first' | 'file-only';
  adminToken: string;
  vaultPath?: string;
  masterKey?: string;
}

export function parsePolicyYaml(yamlContent: string): PolicyConfig {
  const raw = YAML.parse(yamlContent);
  return PolicyConfigSchema.parse(raw ?? {});
}

export function loadPolicyFromFile(policyPath: string): { yamlText: string; config: PolicyConfig } {
  const resolved = path.resolve(policyPath);
  const yamlText = fs.readFileSync(resolved, 'utf8');
  return { yamlText, config: parsePolicyYaml(yamlText) };
}

export function loadRuntimeConfig(overrides: Partial<RuntimeConfig> = {}): RuntimeConfig {
  const envPolicySource = process.env.MCP_GATE_POLICY_SOURCE === 'file-only' ? 'file-only' : 'db-first';
  return {
    host: overrides.host ?? process.env.MCP_GATE_HOST ?? '127.0.0.1',
    port: overrides.port ?? Number(process.env.MCP_GATE_PORT ?? 8787),
    dbPath: overrides.dbPath ?? process.env.MCP_GATE_DB_PATH ?? './data/mcp-gate.db',
    policyPath: overrides.policyPath ?? process.env.MCP_GATE_POLICY_PATH ?? './config/policy.example.yaml',
    policySource: overrides.policySource ?? envPolicySource,
    adminToken: overrides.adminToken ?? process.env.MCP_GATE_ADMIN_TOKEN ?? '',
    vaultPath: overrides.vaultPath ?? process.env.MCP_GATE_VAULT_PATH,
    masterKey: overrides.masterKey ?? process.env.MCP_GATE_MASTER_KEY,
  };
}
