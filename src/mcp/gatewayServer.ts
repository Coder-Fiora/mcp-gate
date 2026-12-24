import crypto from 'node:crypto';
import type { PolicyConfig } from '../config.js';
import type { ApprovalManager } from '../core/approvals.js';
import type { AuditLogger } from '../core/audit.js';
import type { EventBus } from '../core/events.js';
import { PolicyEngine } from '../core/policy.js';
import type { CircuitBreaker, TokenBucketLimiter } from '../core/rateLimit.js';
import { Redactor } from '../core/redactor.js';
import type { CredentialVault } from '../core/vault.js';
import { WebhookDispatcher } from '../core/webhook.js';
import type { ApiKeyRecord, Repository } from '../db/repository.js';
import type { UpstreamManager } from './upstreamManager.js';

export interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

const SUPPORTED_PROTOCOL_VERSIONS = ['2025-03-26', '2024-11-05'];

function extractToolErrorText(result: unknown): string {
  if (!result || typeof result !== 'object') return 'Upstream tool returned isError=true';
  const content = (result as { content?: Array<{ type?: string; text?: string }> }).content;
  if (Array.isArray(content)) {
    const texts = content
      .map((c) => (typeof c?.text === 'string' ? c.text : ''))
      .filter(Boolean);
    if (texts.length > 0) return texts.join('\n').slice(0, 500);
  }
  return 'Upstream tool returned isError=true';
}

export class GatewayCore {
  private policyEngine: PolicyEngine;
  private redactor: Redactor;
  private webhooks: WebhookDispatcher;
  private currentPolicyYaml: string;
  private currentPolicyVersion: number;

  constructor(
    policyConfig: PolicyConfig,
    policyYaml: string,
    public readonly repo: Repository,
    public readonly upstreams: UpstreamManager,
    public readonly approvals: ApprovalManager,
    public readonly audit: AuditLogger,
    public readonly rateLimiter: TokenBucketLimiter,
    public readonly circuitBreaker: CircuitBreaker,
    public readonly vault: CredentialVault,
    public readonly events: EventBus,
    initialPolicyVersion = 1,
  ) {
    this.policyEngine = new PolicyEngine(policyConfig);
    this.currentPolicyYaml = policyYaml;
    this.currentPolicyVersion = initialPolicyVersion;
    this.redactor = new Redactor(
      policyConfig.defaults.redact.enabled,
      policyConfig.defaults.redact.extraPatterns,
    );
    this.webhooks = new WebhookDispatcher(policyConfig.webhooks, vault);
  }

  getPolicyConfig(): PolicyConfig {
    return this.policyEngine.getConfig();
  }

  getPolicyYaml(): string {
    return this.currentPolicyYaml;
  }

  getPolicyVersion(): number {
    return this.currentPolicyVersion;
  }

  getPolicyEngine(): PolicyEngine {
    return this.policyEngine;
  }

  async reloadPolicy(newConfig: PolicyConfig, newYaml: string, updatedBy = 'admin'): Promise<number> {
    this.policyEngine = new PolicyEngine(newConfig);
    this.currentPolicyYaml = newYaml;
    this.redactor = new Redactor(
      newConfig.defaults.redact.enabled,
      newConfig.defaults.redact.extraPatterns,
    );
    this.webhooks = new WebhookDispatcher(newConfig.webhooks, this.vault);
    const revId = this.repo.savePolicyRevision(newYaml, updatedBy);
    this.currentPolicyVersion = revId;
    await this.upstreams.syncConfigs(newConfig.upstreams);
    this.events.emit('policy.updated', { updatedBy, policyVersion: revId });
    return revId;
  }

  async handleMcpJsonRpc(
    req: JsonRpcRequest,
    caller: ApiKeyRecord,
    traceIdHeader?: string,
  ): Promise<JsonRpcResponse | null> {
    const reqId = req.id ?? null;

    if (req.method === 'notifications/initialized' || req.method.startsWith('notifications/')) {
      return null;
    }

    if (req.method === 'initialize') {
      const requestedVersion = typeof req.params?.protocolVersion === 'string'
        ? req.params.protocolVersion
        : undefined;
      const negotiated = requestedVersion && SUPPORTED_PROTOCOL_VERSIONS.includes(requestedVersion)
        ? requestedVersion
        : '2024-11-05';
      return {
        jsonrpc: '2.0',
        id: reqId,
        result: {
          protocolVersion: negotiated,
          capabilities: { tools: {} },
          serverInfo: { name: 'mcp-gate', version: '0.1.1' },
        },
      };
    }

    if (req.method === 'ping') {
      return { jsonrpc: '2.0', id: reqId, result: {} };
    }

    if (req.method === 'tools/list') {
      const visibleTools = this.upstreams
        .listAllTools()
        .filter((t) => this.policyEngine.isToolVisibleToRole(caller.role, t.namespacedName))
        .map((t) => ({
          name: t.namespacedName,
          description: t.description ?? '',
          inputSchema: t.inputSchema,
        }));

      return {
        jsonrpc: '2.0',
        id: reqId,
        result: { tools: visibleTools },
      };
    }

    if (req.method === 'tools/call') {
      const params = req.params ?? {};
      const toolName = String(params.name ?? '');
      const toolArgs = (params.arguments && typeof params.arguments === 'object'
        ? params.arguments
        : {}) as Record<string, unknown>;

      const callRes = await this.executeToolCall(
        caller,
        toolName,
        toolArgs,
        traceIdHeader || `tr_${crypto.randomBytes(6).toString('hex')}`,
      );
      return {
        jsonrpc: '2.0',
        id: reqId,
        result: callRes,
      };
    }

    return {
      jsonrpc: '2.0',
      id: reqId,
      error: { code: -32601, message: `Method not found: ${req.method}` },
    };
  }

  private async executeToolCall(
    caller: ApiKeyRecord,
    toolName: string,
    toolArgs: Record<string, unknown>,
    traceId: string,
  ): Promise<{ content: Array<{ type: string; text: string }>; isError?: boolean }> {
    const startMs = Date.now();
    const startedAt = new Date(startMs).toISOString();
    const auditId = `aud_${crypto.randomBytes(6).toString('hex')}`;
    const upstreamId = toolName.includes('__') ? toolName.split('__', 1)[0] : 'unknown';
    const policyVersion = this.currentPolicyVersion;

    const redactedArgs = this.redactor.redact(toolArgs);
    const argsRedactedJson = JSON.stringify(redactedArgs.value);

    // 1. Rate Limit Check (per key + role limit)
    const cfg = this.policyEngine.getConfig();
    const rpm = cfg.roles[caller.role]?.rateLimit?.requestsPerMinute ?? cfg.defaults.rateLimit.requestsPerMinute;
    const keyLimit = this.rateLimiter.consume(`key:${caller.id}`, rpm);
    const toolLimit = this.rateLimiter.consume(`tool:${caller.id}:${toolName}`, rpm);

    if (!keyLimit.allowed || !toolLimit.allowed) {
      const retry = Math.max(keyLimit.retryAfterSec, toolLimit.retryAfterSec);
      const errMsg = `Rate limit exceeded for role '${caller.role}'. Retry after ${retry}s.`;
      const endedAt = new Date().toISOString();
      const durationMs = Date.now() - startMs;
      this.audit.record({
        id: auditId,
        trace_id: traceId,
        ts: endedAt,
        started_at: startedAt,
        ended_at: endedAt,
        api_key_id: caller.id,
        caller_name: caller.name,
        role: caller.role,
        upstream_id: upstreamId,
        tool_name: toolName,
        decision: 'rate_limited',
        rule_id: null,
        policy_version: policyVersion,
        approval_id: null,
        approval_status: null,
        args_redacted_json: argsRedactedJson,
        result_redacted_json: null,
        redaction_hits: redactedArgs.hits,
        status: 'policy_denied',
        error_msg: errMsg,
        duration_ms: durationMs,
        approval_wait_ms: null,
        upstream_duration_ms: null,
        gateway_duration_ms: durationMs,
      });
      return { content: [{ type: 'text', text: errMsg }], isError: true };
    }

    // 2. Policy Evaluation
    const evaluation = this.policyEngine.evaluate(caller.role, toolName, toolArgs);

    if (evaluation.action === 'deny') {
      const errMsg = `Policy denied tool '${toolName}': ${evaluation.reason}`;
      const endedAt = new Date().toISOString();
      const durationMs = Date.now() - startMs;
      this.audit.record({
        id: auditId,
        trace_id: traceId,
        ts: endedAt,
        started_at: startedAt,
        ended_at: endedAt,
        api_key_id: caller.id,
        caller_name: caller.name,
        role: caller.role,
        upstream_id: upstreamId,
        tool_name: toolName,
        decision: 'deny',
        rule_id: evaluation.ruleId,
        policy_version: policyVersion,
        approval_id: null,
        approval_status: null,
        args_redacted_json: argsRedactedJson,
        result_redacted_json: null,
        redaction_hits: redactedArgs.hits,
        status: 'policy_denied',
        error_msg: errMsg,
        duration_ms: durationMs,
        approval_wait_ms: null,
        upstream_duration_ms: null,
        gateway_duration_ms: durationMs,
      });
      void this.webhooks.dispatch({
        event: 'policy.denied',
        summary: `Blocked call to ${toolName}`,
        toolName,
        role: caller.role,
        callerName: caller.name,
        reason: evaluation.reason,
      });
      return { content: [{ type: 'text', text: errMsg }], isError: true };
    }

    // 3. Human-in-the-Loop Approval Gate
    let approvalId: string | null = null;
    let approvalStatus: string | null = null;
    let approvalWaitMs: number | null = null;

    if (evaluation.action === 'approval') {
      const waitStart = Date.now();
      const { record, promise } = this.approvals.requestApproval({
        auditId,
        apiKeyId: caller.id,
        callerName: caller.name,
        role: caller.role,
        upstreamId,
        toolName,
        argsRedactedJson,
        ruleId: evaluation.ruleId,
        reason: evaluation.reason,
        timeoutSec: cfg.defaults.approvalTimeoutSec,
      });
      approvalId = record.id;

      void this.webhooks.dispatch({
        event: 'approval.created',
        summary: record.summary ?? `Pending approval ${record.id} for ${toolName}`,
        toolName,
        role: caller.role,
        callerName: caller.name,
        reason: evaluation.reason,
        approvalId: record.id,
      });

      const outcome = await promise;
      approvalWaitMs = Date.now() - waitStart;
      approvalStatus = outcome.status;

      if (outcome.status !== 'approved') {
        const errMsg =
          outcome.status === 'expired'
            ? `Approval ${record.id} timed out for tool '${toolName}'.`
            : outcome.status === 'cancelled'
              ? `Approval ${record.id} cancelled${outcome.note ? `: ${outcome.note}` : ''}.`
              : `Approval ${record.id} rejected by ${outcome.decidedBy ?? 'reviewer'}${outcome.note ? `: ${outcome.note}` : ''}.`;
        const endedAt = new Date().toISOString();
        const durationMs = Date.now() - startMs;
        this.audit.record({
          id: auditId,
          trace_id: traceId,
          ts: endedAt,
          started_at: startedAt,
          ended_at: endedAt,
          api_key_id: caller.id,
          caller_name: caller.name,
          role: caller.role,
          upstream_id: upstreamId,
          tool_name: toolName,
          decision: 'approval',
          rule_id: evaluation.ruleId,
          policy_version: policyVersion,
          approval_id: approvalId,
          approval_status: approvalStatus,
          args_redacted_json: argsRedactedJson,
          result_redacted_json: null,
          redaction_hits: redactedArgs.hits,
          status:
            outcome.status === 'expired'
              ? 'timeout'
              : outcome.status === 'cancelled'
                ? 'cancelled'
                : 'approval_rejected',
          error_msg: errMsg,
          duration_ms: durationMs,
          approval_wait_ms: approvalWaitMs,
          upstream_duration_ms: null,
          gateway_duration_ms: Math.max(0, durationMs - approvalWaitMs),
        });
        return { content: [{ type: 'text', text: errMsg }], isError: true };
      }

      this.approvals.markExecuting(approvalId);
      approvalStatus = 'executing';
    }

    // 4. Circuit Breaker + Upstream Call
    if (this.circuitBreaker.isOpen(upstreamId)) {
      const errMsg = `Upstream '${upstreamId}' circuit breaker is open; call rejected.`;
      if (approvalId) {
        this.approvals.markFailed(approvalId, errMsg);
        approvalStatus = 'failed';
      }
      const endedAt = new Date().toISOString();
      const durationMs = Date.now() - startMs;
      this.audit.record({
        id: auditId,
        trace_id: traceId,
        ts: endedAt,
        started_at: startedAt,
        ended_at: endedAt,
        api_key_id: caller.id,
        caller_name: caller.name,
        role: caller.role,
        upstream_id: upstreamId,
        tool_name: toolName,
        decision: 'circuit_open',
        rule_id: evaluation.ruleId,
        policy_version: policyVersion,
        approval_id: approvalId,
        approval_status: approvalStatus,
        args_redacted_json: argsRedactedJson,
        result_redacted_json: null,
        redaction_hits: redactedArgs.hits,
        status: 'transport_error',
        error_msg: errMsg,
        duration_ms: durationMs,
        approval_wait_ms: approvalWaitMs,
        upstream_duration_ms: null,
        gateway_duration_ms: Math.max(0, durationMs - (approvalWaitMs ?? 0)),
      });
      return { content: [{ type: 'text', text: errMsg }], isError: true };
    }

    try {
      const { result, upstreamDurationMs } = await this.upstreams.callTool(toolName, toolArgs);
      const redactedOut = this.redactor.redact(result);
      const totalRedactions = redactedArgs.hits + redactedOut.hits;
      const typedResult = redactedOut.value as { content: Array<{ type: string; text: string }>; isError?: boolean };
      const isToolError = Boolean(typedResult && typeof typedResult === 'object' && typedResult.isError === true);
      const toolErrorMsg = isToolError ? extractToolErrorText(typedResult) : null;

      if (approvalId) {
        if (isToolError) {
          this.approvals.markFailed(approvalId, toolErrorMsg ?? 'Tool returned isError=true');
          approvalStatus = 'failed';
        } else {
          this.approvals.markSucceeded(approvalId);
          approvalStatus = 'succeeded';
        }
      }

      const endedAt = new Date().toISOString();
      const durationMs = Date.now() - startMs;
      const gatewayDurationMs = Math.max(0, durationMs - (approvalWaitMs ?? 0) - upstreamDurationMs);

      this.audit.record({
        id: auditId,
        trace_id: traceId,
        ts: endedAt,
        started_at: startedAt,
        ended_at: endedAt,
        api_key_id: caller.id,
        caller_name: caller.name,
        role: caller.role,
        upstream_id: upstreamId,
        tool_name: toolName,
        decision: evaluation.action,
        rule_id: evaluation.ruleId,
        policy_version: policyVersion,
        approval_id: approvalId,
        approval_status: approvalStatus,
        args_redacted_json: argsRedactedJson,
        result_redacted_json: JSON.stringify(typedResult),
        redaction_hits: totalRedactions,
        status: isToolError ? 'tool_error' : 'success',
        error_msg: toolErrorMsg,
        duration_ms: durationMs,
        approval_wait_ms: approvalWaitMs,
        upstream_duration_ms: upstreamDurationMs,
        gateway_duration_ms: gatewayDurationMs,
      });

      return typedResult;
    } catch (err) {
      const rawErrMsg = err instanceof Error ? err.message : String(err);
      const errMsg = String(this.redactor.redact(rawErrMsg).value);
      if (approvalId) {
        this.approvals.markFailed(approvalId, errMsg);
        approvalStatus = 'failed';
      }
      const endedAt = new Date().toISOString();
      const durationMs = Date.now() - startMs;
      this.audit.record({
        id: auditId,
        trace_id: traceId,
        ts: endedAt,
        started_at: startedAt,
        ended_at: endedAt,
        api_key_id: caller.id,
        caller_name: caller.name,
        role: caller.role,
        upstream_id: upstreamId,
        tool_name: toolName,
        decision: evaluation.action,
        rule_id: evaluation.ruleId,
        policy_version: policyVersion,
        approval_id: approvalId,
        approval_status: approvalStatus,
        args_redacted_json: argsRedactedJson,
        result_redacted_json: null,
        redaction_hits: redactedArgs.hits,
        status: errMsg.includes('timed out') ? 'timeout' : 'transport_error',
        error_msg: errMsg,
        duration_ms: durationMs,
        approval_wait_ms: approvalWaitMs,
        upstream_duration_ms: null,
        gateway_duration_ms: Math.max(0, durationMs - (approvalWaitMs ?? 0)),
      });
      return { content: [{ type: 'text', text: `Upstream error: ${errMsg}` }], isError: true };
    }
  }
}
