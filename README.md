# mcp-gate

[中文文档](./README_ZH.md)

[![CI](https://github.com/Coder-Fiora/mcp-gate/actions/workflows/ci.yml/badge.svg)](https://github.com/Coder-Fiora/mcp-gate/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](./LICENSE) ![Node](https://img.shields.io/badge/Node-%3E%3D22.14-339933)

> **Give your AI agents tools. Keep control of what they do.**

![mcp-gate governance demo](docs/demo.gif)

A developer-first, self-hosted **Model Context Protocol (MCP) Security & Governance Gateway** in TypeScript. `mcp-gate` sits between MCP clients (Claude Desktop, Cursor, internal agents) and upstream MCP servers (stdio or HTTP), enforcing RBAC, parameter-level policy rules, human-in-the-loop (HITL) approvals, Policy Playground & historical Dry Run impact analysis, PII/secret redaction, stdio credential isolation, rate limiting, circuit breaking, and Trace Schema v1.0 audit logs.

## Architecture

```mermaid
flowchart LR
  C[MCP Client\nClaude / Cursor / Agent] -->|HTTP /mcp or stdio-bridge| G[mcp-gate]
  G --> A[API Key Auth & RBAC]
  A --> P[Policy Engine\nallow / approval / deny]
  P -->|approval| H[HITL Queue & Web Console\nSSE + Webhook]
  P -->|allow / approved| R[Rate Limiter & Circuit Breaker]
  R --> V[Credential Vault\nAES-256-GCM / env]
  V --> U1[Upstream MCP Server A\nstdio / HTTP]
  V --> U2[Upstream MCP Server B\ne.g. fastcua]
  G --> D[(SQLite Audit & Approvals)]
  D -->|JSONL Export| T[agent-trace-viewer]
```

## Core Capabilities

- **Multi-Upstream Namespacing**: Aggregates multiple stdio and Streamable HTTP MCP servers under `<upstream_id>__<tool_name>` with automatic tool discovery and reconnect.
- **RBAC & Parameter-Level Policies**: YAML rules matching roles, tool globs, and argument regexes (e.g., blocking `DROP`/`TRUNCATE` SQL or gating destructive desktop actions). Unauthorized tools are automatically hidden from `tools/list`.
- **Human-in-the-Loop (HITL) Approvals**: High-risk calls suspend in-flight, push real-time notifications via SSE and optional webhooks (Slack/Feishu/DingTalk/generic JSON), and resume or abort once a reviewer approves, rejects, or times out.
- **PII & Secret Redaction**: Automatically masks API keys, JWTs, email addresses, Chinese mobile numbers, ID cards, bank cards, and custom regexes across tool arguments, responses, and audit logs.
- **Credential Vault**: Resolves `${env:VAR}` and AES-256-GCM encrypted `${secret:KEY}` references so upstream tokens never leak to MCP clients.
- **Rate Limiting & Circuit Breaking**: Per-key/per-tool token bucket throttling and per-upstream circuit breakers with automatic half-open recovery.
- **Audit Replay & Trace Interop**: Persists every invocation to local SQLite (`node:sqlite`, zero native compilation) and exports JSONL directly compatible with `agent-trace-viewer`.
- **Zero-External-Dependency Demo**: Ships with a built-in `mock-upstream` server and Web Console so you can test the full RBAC + redaction + HITL workflow locally in 60 seconds.

## Quick Start

Requires **Node.js 22.13+ / 24+**.

```bash
npm install
npm run build
MCP_GATE_ADMIN_TOKEN=dev-admin-token npm run dev
```

On first startup with an empty database, `mcp-gate` bootstraps two demo caller API keys (`demo-analyst` and `demo-operator`) and prints them to stdout. Open the Web Console on port `8787` and sign in with `dev-admin-token`.

### Connect an MCP Client (stdio bridge)

See [`examples/claude_desktop_config.json`](./examples/claude_desktop_config.json) for configuring Claude Desktop or Cursor via the built-in `stdio-bridge` subcommand:

```bash
npx tsx src/cli.ts stdio-bridge --host 127.0.0.1 --port 8787 --api-key <your-key>
```

### Policy Templates

- [`config/policy.example.yaml`](./config/policy.example.yaml): Default policy paired with `examples/mock-upstream/server.ts` (`read_doc`, `query_sql`, `delete_record`).
- [`config/policy.fastcua.yaml`](./config/policy.fastcua.yaml): Production-oriented template for gating `fastcua` desktop automation tools (`fastcua_observe`/`fastcua_locate` allowed; `fastcua_act`/`fastcua_run`/`fastcua_cdp` gated behind HITL approval).

## Development & Verification

```bash
npm run typecheck
npm test
npm run build
```

## Docker Deployment

```bash
cp .env.example .env
docker compose up --build
```

## Related Projects

| Project | Description |
| --- | --- |
| [fastcua](https://github.com/Coder-Fiora/fastcua) | Model-agnostic tiered macOS Computer Use engine (scripting / skill replay / AX+OCR+VLM / MCP & SDK) |
| [mcp-gate](https://github.com/Coder-Fiora/mcp-gate) | Self-hosted MCP Security & Governance Gateway (RBAC, HITL approvals, policy dry-run, PII redaction, audit replay) |
| [ppt-template-forge](https://github.com/Coder-Fiora/ppt-template-forge) | Native OOXML PowerPoint template library, slot-filling engine, auditor & MCP server |
| [agent-trace-viewer](https://github.com/Coder-Fiora/agent-trace-viewer) | Zero-backend browser debugger for Agent traces, waterfalls, hit-point overlays & Trace Diff |
| [agent-engineering-handbook](https://github.com/Coder-Fiora/agent-engineering-handbook) | 15-chapter AI Agent engineering handbook with 14 zero-API-key runnable Python demos |

## Security & License

- Security reporting policy: [`SECURITY.md`](./SECURITY.md)
- License: [MIT](./LICENSE)
