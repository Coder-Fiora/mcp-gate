FROM node:24-slim AS builder
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci || npm install
COPY tsconfig.server.json tsconfig.examples.json vitest.config.ts ./
COPY src ./src
COPY examples ./examples
COPY web ./web
RUN npm run build

FROM node:24-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV MCP_GATE_HOST=0.0.0.0
ENV MCP_GATE_PORT=8787
ENV MCP_GATE_POLICY_PATH=/app/config/policy.docker.yaml
COPY package.json package-lock.json* ./
RUN npm ci --omit=dev || npm install --omit=dev
COPY --from=builder /app/dist ./dist
COPY config ./config
RUN mkdir -p /app/data
EXPOSE 8787
CMD ["node", "dist/server/cli.js", "serve"]
