# Changelog

All notable changes to `mcp-gate` are documented here.

## [0.1.0] - 2026-12-23

### Added
- Multi-upstream MCP proxy (stdio & Streamable HTTP) with `<upstream_id>__<tool_name>` namespacing and `stdio-bridge` CLI.
- YAML RBAC & parameter-regex policy engine with `tools/list` visibility filtering and live hot-reload.
- Human-in-the-Loop (HITL) approval queue with SSE real-time push, timeout expiration, and Slack/Feishu/DingTalk/generic webhook dispatch.
- Bidirectional PII/secret redactor, AES-256-GCM credential vault, token bucket rate limiter, and per-upstream circuit breaker.
- SQLite (`node:sqlite`) audit persistence and JSONL export compatible with `agent-trace-viewer`.
- React + Tailwind Web Console (Approvals, Audit Replay, Policy Editor & Dry-Run Simulator, API Key Management).
- Built-in `mock-upstream` server, Docker/Compose setup, CI workflow, and unit + E2E test suites.
