#!/usr/bin/env node
import fs from 'node:fs';
import { loadPolicyFromFile, loadRuntimeConfig } from './config.js';
import { AuditLogger } from './core/audit.js';
import { EventBus } from './core/events.js';
import { Repository } from './db/repository.js';
import { openDatabase } from './db/schema.js';
import { runStdioBridge } from './mcp/stdioBridge.js';
import { startHttpServer } from './server.js';

function getArgValue(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx >= 0 && idx + 1 < args.length) return args[idx + 1];
  return undefined;
}

async function main() {
  const args = process.argv.slice(2);
  const cmd = args[0] ?? 'serve';

  if (cmd === 'serve') {
    const portStr = getArgValue(args, '--port');
    const host = getArgValue(args, '--host');
    const policyPath = getArgValue(args, '--policy');
    const dbPath = getArgValue(args, '--db');
    await startHttpServer({
      host,
      port: portStr ? Number(portStr) : undefined,
      policyPath,
      dbPath,
    });
    return;
  }

  if (cmd === 'validate') {
    const file = args[1] ?? process.env.MCP_GATE_POLICY_PATH ?? './config/policy.example.yaml';
    try {
      const { config } = loadPolicyFromFile(file);
      console.log(
        `[OK] Valid policy YAML (${file}): ${config.upstreams.length} upstreams, ${Object.keys(config.roles).length} roles, ${config.rules.length} rules.`,
      );
      process.exit(0);
    } catch (err) {
      console.error(`[ERROR] Policy validation failed: ${err instanceof Error ? err.message : String(err)}`);
      process.exit(1);
    }
  }

  if (cmd === 'export-audit') {
    const runtime = loadRuntimeConfig({
      dbPath: getArgValue(args, '--db'),
    });
    const outPath = getArgValue(args, '--out');
    const limit = Number(getArgValue(args, '--limit') ?? 500);
    const db = openDatabase(runtime.dbPath);
    const repo = new Repository(db);
    const audit = new AuditLogger(repo, new EventBus());
    const jsonl = audit.exportJsonl(limit);
    db.close();
    if (outPath) {
      fs.writeFileSync(outPath, jsonl + (jsonl ? '\n' : ''), 'utf8');
      console.log(`[OK] Exported audit logs to ${outPath}`);
    } else {
      process.stdout.write(jsonl + (jsonl ? '\n' : ''));
    }
    return;
  }

  if (cmd === 'stdio') {
    const host = getArgValue(args, '--host') ?? '127.0.0.1';
    const port = getArgValue(args, '--port') ?? '8787';
    const url = getArgValue(args, '--url') ?? `http://${host}:${port}/mcp`;
    const apiKey = process.env.MCP_GATE_API_KEY ?? getArgValue(args, '--key') ?? '';
    if (!apiKey) {
      console.error('Error: MCP_GATE_API_KEY environment variable or --key is required for stdio bridge.');
      process.exit(1);
    }
    await runStdioBridge(url, apiKey);
    return;
  }

  console.log(`Usage: mcp-gate <serve|validate|export-audit|stdio> [options]`);
  process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
