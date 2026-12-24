# Contributing to mcp-gate

We welcome pull requests, security improvements, and policy templates.

## Local Development

Requires **Node.js 22.13+ / 24+** (uses built-in `node:sqlite`, zero native build step).

```bash
npm install
npm run typecheck
npm test
npm run build
```

## Security & Policy Contributions

- Any change to `src/core/policy.ts`, `src/core/redactor.ts`, or `src/core/vault.ts` must include unit tests in `tests/`.
- Never commit real API keys, tokens, or personal data in `config/` or `examples/`.
- Run `npm run typecheck && npm test && npm run build` before opening a PR.
