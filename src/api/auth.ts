import type { Context, Next } from 'hono';
import { safeEqual, type ApiKeyRecord, type Repository } from '../db/repository.js';

export function extractBearerToken(headerValue?: string | null): string | null {
  if (!headerValue) return null;
  const trimmed = headerValue.trim();
  if (!trimmed.toLowerCase().startsWith('bearer ')) return null;
  return trimmed.slice(7).trim() || null;
}

export function adminAuthMiddleware(adminToken: string) {
  return async (c: Context, next: Next) => {
    // Allow SSE token via query string since EventSource cannot set Authorization headers
    const bearer = extractBearerToken(c.req.header('Authorization'));
    const queryToken = c.req.query('token');
    const provided = bearer ?? queryToken;

    if (!provided || !safeEqual(provided, adminToken)) {
      return c.json({ error: 'Unauthorized: invalid admin token' }, 401);
    }
    await next();
  };
}

export function mcpApiKeyAuth(repo: Repository, headerValue?: string | null): ApiKeyRecord | null {
  const token = extractBearerToken(headerValue);
  if (!token) return null;
  return repo.verifyApiKey(token);
}
