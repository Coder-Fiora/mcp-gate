# mcp-gate

[English Documentation](./README.md)

[![CI](https://github.com/Coder-Fiora/mcp-gate/actions/workflows/ci.yml/badge.svg)](https://github.com/Coder-Fiora/mcp-gate/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](./LICENSE) ![Node](https://img.shields.io/badge/Node-%3E%3D22.14-339933)

> **让你的 AI Agent 在获得工具使用能力的同时，依然受到可控、可审批、可追溯的约束。**

![mcp-gate 治理与审批控制台演示](docs/demo.gif)

面向开发者与自托管团队的 **MCP（Model Context Protocol）安全治理与审批网关**，基于 TypeScript + Node 24（内置 `node:sqlite`，零原生编译依赖）构建。`mcp-gate` 位于 MCP 客户端（Claude Desktop、Cursor、自研 Agent）与上游 MCP Server 之间，统一提供 RBAC 权限控制、参数级策略拦截、Policy Playground 与历史策略 Dry Run 影响分析、高危调用人工审批（HITL）、敏感信息脱敏、stdio 凭证隔离、限流熔断与 Trace Schema v1.0 全量审计回放。

## 架构概览

```mermaid
flowchart LR
  C[MCP 客户端\nClaude / Cursor / Agent] -->|HTTP /mcp 或 stdio-bridge| G[mcp-gate]
  G --> A[API Key 鉴权与 RBAC]
  A --> P[YAML 策略引擎\nallow / approval / deny]
  P -->|approval| H[人工审批队列与 Web 控制台\nSSE 推送 + Webhook]
  P -->|allow / approved| R[令牌桶限流与上游熔断]
  R --> V[凭证隔离库\nAES-256-GCM / env]
  V --> U1[上游 MCP Server A\nstdio / HTTP]
  V --> U2[上游 MCP Server B\n例如 fastcua]
  G --> D[(SQLite 审计与审批库)]
  D -->|JSONL 导出| T[agent-trace-viewer]
```

## 核心能力

- **多上游聚合与命名空间隔离**：同时接入多个 stdio 或 Streamable HTTP 上游 MCP Server，自动暴露为 `<upstream_id>__<tool_name>`，支持断线重连与健康探活。
- **RBAC 与参数级策略**：通过 YAML 规则按角色、工具通配符和参数正则进行判定（如拦截 `DROP`/`TRUNCATE` 破坏性 SQL、对写操作强制审批）。无权限工具会在 `tools/list` 阶段自动对调用方隐藏。
- **人机协同审批（HITL）**：命中 `approval` 策略的调用会在网关层挂起，通过 SSE 实时推送到 Web 控制台（并可选触发 Slack/飞书/钉钉 Webhook），审批人批准或拒绝后自动放行或中止，超时自动失效。
- **双向 PII / 密钥脱敏**：自动识别并替换 API Key、JWT、邮箱、中国大陆手机号、身份证号、银行卡号以及自定义正则，覆盖调用参数、返回结果与审计落盘。
- **凭证隔离（Credential Vault）**：支持 `${env:VAR}` 与 AES-256-GCM 加密的 `${secret:KEY}` 占位符，上游密钥仅在网关侧注入，不暴露给客户端。
- **限流与熔断**：按调用方 Key 与工具维度执行令牌桶限流，按上游维度维护连续失败熔断与冷却半开恢复。
- **审计回放与生态联动**：所有调用记录持久化至 SQLite，支持一键导出 JSONL，可直接导入 `agent-trace-viewer` 进行时间轴回放与排障。
- **开箱即用的本地演示**：内置 `mock-upstream`（含 `read_doc`、`query_sql`、`delete_record`）与轻量 Web 控制台，无需外部 API Key 即可完整体验 RBAC、脱敏、SQL 拦截与审批闭环。

## 快速开始

环境要求：**Node.js 22.13+ / 24+**。

```bash
npm install
npm run build
MCP_GATE_ADMIN_TOKEN=dev-admin-token npm run dev
```

首次以空库启动时，网关会自动初始化两个演示用 API Key（`demo-analyst` 与 `demo-operator`）并打印在控制台。打开本地 `8787` 端口的 Web 控制台，输入 `dev-admin-token` 即可查看审批队列、审计回放与策略模拟。

### 接入 Claude Desktop / Cursor（stdio 桥接）

参考 [`examples/claude_desktop_config.json`](./examples/claude_desktop_config.json)，通过内置 `stdio-bridge` 子命令桥接本地 HTTP 网关：

```bash
npx tsx src/cli.ts stdio-bridge --host 127.0.0.1 --port 8787 --api-key <your-key>
```

### 内置策略模板

- [`config/policy.example.yaml`](./config/policy.example.yaml)：默认演示策略，配套 `examples/mock-upstream/server.ts`。
- [`config/policy.fastcua.yaml`](./config/policy.fastcua.yaml)：面向桌面自动化工具 `fastcua` 的生产策略模板（只读观察类工具 `fastcua_observe`/`fastcua_locate` 默认放行；写操作 `fastcua_act`/`fastcua_run`/`fastcua_cdp` 走人工审批）。

## 开发与验证

```bash
npm run typecheck
npm test
npm run build
```

## Docker 部署

```bash
cp .env.example .env
docker compose up --build
```

## 相关项目

| 项目 | 简介 |
| --- | --- |
| [fastcua](https://github.com/Coder-Fiora/fastcua) | macOS 桌面自动化引擎（脚本直达 / 技能回放 / 本地定位 / MCP & SDK） |
| [mcp-gate](https://github.com/Coder-Fiora/mcp-gate) | 自托管 MCP 安全与治理网关（RBAC、人工审批、策略 Dry Run、脱敏、审计回放） |
| [ppt-template-forge](https://github.com/Coder-Fiora/ppt-template-forge) | 原生 OOXML PPT 母版积木库、JSON 填坑引擎、质检器与 MCP Server |
| [agent-trace-viewer](https://github.com/Coder-Fiora/agent-trace-viewer) | 零后端纯前端 Agent 轨迹调试器（瀑布图、定位准星、上下文与双 Trace Diff） |
| [agent-engineering-handbook](https://github.com/Coder-Fiora/agent-engineering-handbook) | 15 章 AI Agent 工程实战手册与 14 个零密钥可运行 Python 示例 |

## 安全与协议

- 安全漏洞反馈：[`SECURITY.md`](./SECURITY.md)
- 开源协议：[MIT](./LICENSE)
