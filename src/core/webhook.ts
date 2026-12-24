import crypto from 'node:crypto';
import type { WebhookConfig } from '../config.js';
import type { CredentialVault } from './vault.js';

export interface WebhookNotification {
  event: 'approval.created' | 'approval.decided' | 'policy.denied';
  summary: string;
  toolName: string;
  role: string;
  callerName: string;
  reason?: string;
  approvalId?: string;
}

function isValidHttpUrl(urlStr: string): boolean {
  try {
    const u = new URL(urlStr);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

function buildPayload(type: WebhookConfig['type'], data: WebhookNotification): unknown {
  const text = `[mcp-gate] ${data.event}\nTool: ${data.toolName}\nCaller: ${data.callerName} (${data.role})\nSummary: ${data.summary}${data.reason ? `\nReason: ${data.reason}` : ''}`;
  if (type === 'feishu') {
    return { msg_type: 'text', content: { text } };
  }
  if (type === 'dingtalk') {
    return { msgtype: 'text', text: { content: text } };
  }
  if (type === 'slack') {
    return { text };
  }
  return { source: 'mcp-gate', ts: new Date().toISOString(), ...data };
}

export class WebhookDispatcher {
  constructor(
    private readonly webhooks: WebhookConfig[],
    private readonly vault: CredentialVault,
  ) {}

  async dispatch(notification: WebhookNotification): Promise<void> {
    const targets = this.webhooks.filter((w) => w.enabled && w.events.includes(notification.event));
    await Promise.all(targets.map((w) => this.sendWithRetry(w, notification)));
  }

  private async sendWithRetry(webhook: WebhookConfig, data: WebhookNotification): Promise<void> {
    const url = this.vault.resolveValue(webhook.url).trim();
    if (!isValidHttpUrl(url)) return;

    const bodyStr = JSON.stringify(buildPayload(webhook.type, data));
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (webhook.secret) {
      const secret = this.vault.resolveValue(webhook.secret);
      const sig = crypto.createHmac('sha256', secret).update(bodyStr).digest('hex');
      headers['X-Mcp-Gate-Signature'] = `sha256=${sig}`;
    }

    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers,
          body: bodyStr,
          signal: AbortSignal.timeout(5000),
        });
        if (res.ok) return;
      } catch {
        // Retry once on transient network error
      }
    }
  }
}
