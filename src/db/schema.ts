import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS api_keys (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  key_prefix TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  last_used_at TEXT
);

CREATE TABLE IF NOT EXISTS approvals (
  id TEXT PRIMARY KEY,
  audit_id TEXT NOT NULL,
  api_key_id TEXT NOT NULL,
  caller_name TEXT NOT NULL,
  role TEXT NOT NULL,
  upstream_id TEXT NOT NULL,
  tool_name TEXT NOT NULL,
  args_redacted_json TEXT NOT NULL,
  rule_id TEXT,
  reason TEXT,
  summary TEXT,
  status TEXT NOT NULL,
  decided_by TEXT,
  decision_note TEXT,
  execution_error TEXT,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  decided_at TEXT,
  executed_at TEXT
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  trace_id TEXT NOT NULL,
  ts TEXT NOT NULL,
  started_at TEXT,
  ended_at TEXT,
  api_key_id TEXT,
  caller_name TEXT NOT NULL,
  role TEXT NOT NULL,
  upstream_id TEXT NOT NULL,
  tool_name TEXT NOT NULL,
  decision TEXT NOT NULL,
  rule_id TEXT,
  policy_version INTEGER,
  approval_id TEXT,
  approval_status TEXT,
  args_redacted_json TEXT NOT NULL,
  result_redacted_json TEXT,
  redaction_hits INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL,
  error_msg TEXT,
  duration_ms INTEGER NOT NULL,
  approval_wait_ms INTEGER,
  upstream_duration_ms INTEGER,
  gateway_duration_ms INTEGER
);

CREATE TABLE IF NOT EXISTS policy_revisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  yaml_content TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_ts ON audit_logs(ts DESC);
CREATE INDEX IF NOT EXISTS idx_audit_tool ON audit_logs(tool_name);
CREATE INDEX IF NOT EXISTS idx_approvals_status ON approvals(status, created_at DESC);
`;

function ensureColumn(db: DatabaseSync, table: string, column: string, definition: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition};`);
  }
}

export function openDatabase(dbPath: string): DatabaseSync {
  if (dbPath !== ':memory:') {
    const dir = path.dirname(path.resolve(dbPath));
    fs.mkdirSync(dir, { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec(SCHEMA_SQL);

  // Forward-compatible column migrations for existing databases
  ensureColumn(db, 'approvals', 'summary', 'TEXT');
  ensureColumn(db, 'approvals', 'execution_error', 'TEXT');
  ensureColumn(db, 'approvals', 'executed_at', 'TEXT');

  ensureColumn(db, 'audit_logs', 'started_at', 'TEXT');
  ensureColumn(db, 'audit_logs', 'ended_at', 'TEXT');
  ensureColumn(db, 'audit_logs', 'policy_version', 'INTEGER');
  ensureColumn(db, 'audit_logs', 'approval_wait_ms', 'INTEGER');
  ensureColumn(db, 'audit_logs', 'gateway_duration_ms', 'INTEGER');

  return db;
}
