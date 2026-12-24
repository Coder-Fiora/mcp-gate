# Security Policy

## Reporting a Vulnerability

If you find a security issue in `mcp-gate` (authentication bypass, policy evaluation bug, credential leakage, ReDoS, or XSS in the console), please report it privately via GitHub Security Advisories rather than opening a public issue with exploit steps.

## Built-in Security Controls

- **Zero-trust default**: Requests not matching an explicit rule default to `deny`.
- **Constant-time token comparison**: Admin tokens and API key hashes are compared using `crypto.timingSafeEqual`.
- **Hashed API keys**: API keys are stored in SQLite as salted SHA-256 hashes; raw keys are returned once at creation.
- **Credential isolation**: Upstream secrets are injected server-side via `${env:VAR}` or `${secret:NAME}` (AES-256-GCM encrypted vault using `MCP_GATE_MASTER_KEY`) and never exposed to MCP clients.
- **PII & secret redaction**: Tool inputs and outputs are recursively redacted before logging, approval display, webhook dispatch, and returning results to callers.
- **ReDoS mitigation**: Policy regex patterns are length-bounded and validated before compilation; matched argument strings are capped before regex evaluation.
