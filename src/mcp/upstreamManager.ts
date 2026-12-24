import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import type { UpstreamConfig } from '../config.js';
import type { EventBus } from '../core/events.js';
import type { CircuitBreaker } from '../core/rateLimit.js';
import type { CredentialVault } from '../core/vault.js';

export interface NamespacedTool {
  namespacedName: string;
  upstreamId: string;
  originalName: string;
  description?: string;
  inputSchema: Tool['inputSchema'];
}

export interface UpstreamStatus {
  id: string;
  transport: 'stdio' | 'http';
  enabled: boolean;
  required: boolean;
  connected: boolean;
  toolCount: number;
  tools: NamespacedTool[];
  lastError: string | null;
  circuit: { open: boolean; failures: number; remainingCooldownSec: number };
}

interface ManagedUpstream {
  config: UpstreamConfig;
  client: Client | null;
  connected: boolean;
  tools: NamespacedTool[];
  lastError: string | null;
}

const SAFE_BASE_ENV_KEYS = [
  'PATH',
  'HOME',
  'USER',
  'SHELL',
  'LANG',
  'LC_ALL',
  'TZ',
  'TMPDIR',
  'NODE_ENV',
  'SYSTEMROOT',
  'COMSPEC',
];

export function buildIsolatedStdioEnv(
  cfg: UpstreamConfig,
  vault: CredentialVault,
  hostEnv: NodeJS.ProcessEnv = process.env,
): Record<string, string> {
  const isolated: Record<string, string> = {};
  const allowedKeys = new Set([...SAFE_BASE_ENV_KEYS, ...(cfg.envAllowlist ?? [])]);
  for (const key of allowedKeys) {
    const val = hostEnv[key];
    if (typeof val === 'string') {
      isolated[key] = val;
    }
  }
  Object.assign(isolated, vault.resolveRecord(cfg.env));
  return isolated;
}

export class UpstreamManager {
  private readonly upstreams = new Map<string, ManagedUpstream>();

  constructor(
    private readonly vault: CredentialVault,
    private readonly circuitBreaker: CircuitBreaker,
    private readonly events: EventBus,
  ) {}

  async syncConfigs(configs: UpstreamConfig[]): Promise<void> {
    const nextIds = new Set(configs.map((c) => c.id));
    for (const [id, managed] of this.upstreams.entries()) {
      const nextCfg = configs.find((c) => c.id === id);
      if (!nextIds.has(id) || (nextCfg && !nextCfg.enabled)) {
        await this.disconnectUpstream(managed);
        if (!nextIds.has(id)) {
          this.upstreams.delete(id);
        }
      }
    }

    for (const cfg of configs) {
      const existing = this.upstreams.get(cfg.id);
      if (!existing) {
        const managed: ManagedUpstream = {
          config: cfg,
          client: null,
          connected: false,
          tools: [],
          lastError: null,
        };
        this.upstreams.set(cfg.id, managed);
        if (cfg.enabled) {
          await this.connectUpstream(managed);
        }
      } else {
        existing.config = cfg;
        if (cfg.enabled && !existing.connected) {
          await this.connectUpstream(existing);
        }
      }
    }
  }

  private async disconnectUpstream(managed: ManagedUpstream): Promise<void> {
    if (managed.client) {
      try {
        await managed.client.close();
      } catch {
        // Ignore close errors
      }
    }
    managed.client = null;
    managed.connected = false;
    managed.tools = [];
  }

  private async fetchAllToolsPaginated(client: Client): Promise<Tool[]> {
    const allTools: Tool[] = [];
    let cursor: string | undefined = undefined;
    for (let page = 0; page < 50; page++) {
      const listed = await client.listTools(cursor ? { cursor } : undefined);
      allTools.push(...(listed.tools ?? []));
      if (!listed.nextCursor) break;
      cursor = listed.nextCursor;
    }
    return allTools;
  }

  private async connectUpstream(managed: ManagedUpstream): Promise<void> {
    const cfg = managed.config;
    await this.disconnectUpstream(managed);

    try {
      const client = new Client(
        { name: 'mcp-gate-proxy', version: '0.1.1' },
        { capabilities: {} },
      );

      if (cfg.transport === 'stdio') {
        const isolatedEnv = buildIsolatedStdioEnv(cfg, this.vault);
        const transport = new StdioClientTransport({
          command: cfg.command!,
          args: cfg.args,
          env: isolatedEnv,
          stderr: 'pipe',
        });
        await client.connect(transport);
      } else {
        const resolvedHeaders = this.vault.resolveRecord(cfg.headers);
        const transport = new StreamableHTTPClientTransport(new URL(cfg.url!), {
          requestInit: { headers: resolvedHeaders },
        });
        await client.connect(transport);
      }

      const rawTools = await this.fetchAllToolsPaginated(client);
      managed.client = client;
      managed.connected = true;
      managed.lastError = null;
      managed.tools = rawTools.map((t) => ({
        namespacedName: `${cfg.id}__${t.name}`,
        upstreamId: cfg.id,
        originalName: t.name,
        description: t.description,
        inputSchema: t.inputSchema,
      }));
      this.circuitBreaker.recordSuccess(cfg.id);
    } catch (err) {
      managed.client = null;
      managed.connected = false;
      managed.tools = [];
      managed.lastError = err instanceof Error ? err.message : String(err);
    }

    this.events.emit('upstream.status', this.getStatus(cfg.id));
  }

  async reconnect(id: string): Promise<UpstreamStatus | null> {
    const managed = this.upstreams.get(id);
    if (!managed) return null;
    if (managed.config.enabled) {
      await this.connectUpstream(managed);
    }
    return this.getStatus(id);
  }

  listAllTools(): NamespacedTool[] {
    const all: NamespacedTool[] = [];
    for (const managed of this.upstreams.values()) {
      if (managed.connected) {
        all.push(...managed.tools);
      }
    }
    return all;
  }

  resolveTool(namespacedName: string): { managed: ManagedUpstream; tool: NamespacedTool } | null {
    for (const managed of this.upstreams.values()) {
      const tool = managed.tools.find((t) => t.namespacedName === namespacedName);
      if (tool) return { managed, tool };
    }
    return null;
  }

  async callTool(
    namespacedName: string,
    args: Record<string, unknown>,
  ): Promise<{ result: unknown; upstreamDurationMs: number }> {
    const resolved = this.resolveTool(namespacedName);
    if (!resolved || !resolved.managed.client || !resolved.managed.connected) {
      throw new Error(`Upstream tool '${namespacedName}' is unavailable`);
    }
    const { managed, tool } = resolved;
    const client = managed.client!;
    const cfg = managed.config;

    if (this.circuitBreaker.isOpen(cfg.id)) {
      throw new Error(`CIRCUIT_OPEN: Upstream '${cfg.id}' circuit breaker is open`);
    }

    const start = Date.now();
    try {
      const result = await Promise.race([
        client.callTool({ name: tool.originalName, arguments: args }),
        new Promise<never>((_, reject) => {
          const t = setTimeout(() => reject(new Error(`Upstream call timed out after ${cfg.timeoutMs}ms`)), cfg.timeoutMs);
          t.unref();
        }),
      ]);
      this.circuitBreaker.recordSuccess(cfg.id);
      return { result, upstreamDurationMs: Date.now() - start };
    } catch (err) {
      this.circuitBreaker.recordFailure(
        cfg.id,
        cfg.circuitBreaker.failureThreshold,
        cfg.circuitBreaker.cooldownSec,
      );
      managed.lastError = err instanceof Error ? err.message : String(err);
      this.events.emit('upstream.status', this.getStatus(cfg.id));
      throw err;
    }
  }

  getStatus(id: string): UpstreamStatus | null {
    const managed = this.upstreams.get(id);
    if (!managed) return null;
    return {
      id: managed.config.id,
      transport: managed.config.transport,
      enabled: managed.config.enabled,
      required: managed.config.required ?? false,
      connected: managed.connected,
      toolCount: managed.tools.length,
      tools: managed.tools,
      lastError: managed.lastError,
      circuit: this.circuitBreaker.getState(managed.config.id),
    };
  }

  listStatuses(): UpstreamStatus[] {
    return [...this.upstreams.keys()]
      .map((id) => this.getStatus(id))
      .filter((s): s is UpstreamStatus => s !== null);
  }

  isReady(): { ready: boolean; reason?: string } {
    const statuses = this.listStatuses().filter((u) => u.enabled);
    if (statuses.length === 0) return { ready: true };
    const required = statuses.filter((u) => u.required);
    const targets = required.length > 0 ? required : statuses;
    const disconnected = targets.filter((u) => !u.connected);
    if (disconnected.length > 0) {
      return {
        ready: false,
        reason: `Disconnected upstreams: ${disconnected.map((u) => u.id).join(', ')}`,
      };
    }
    return { ready: true };
  }

  async closeAll(): Promise<void> {
    for (const managed of this.upstreams.values()) {
      await this.disconnectUpstream(managed);
    }
  }
}
