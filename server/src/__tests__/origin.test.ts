/**
 * Tests for ALLOWED_ORIGINS parsing, wildcard matching, HTTP CORS 403/headers,
 * and WebSocket upgrade origin rejection.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { WebSocket } from 'ws';
import {
  isOriginAllowed,
  parseAllowedOrigins,
  startServer,
  type BoardStorage,
  type ServerHandle,
} from '../server.js';

function createMemoryStorage(): BoardStorage {
  const store = new Map<string, Uint8Array>();
  return {
    async load(boardId: string) {
      return store.get(boardId) ?? null;
    },
    async store(boardId: string, bytes: Uint8Array) {
      store.set(boardId, new Uint8Array(bytes));
    },
  };
}

describe('ALLOWED_ORIGINS parsing and matching', () => {
  it('trims whitespace, removes trailing slashes, ignores empty entries, and drops plain "*"', () => {
    const parsed = parseAllowedOrigins(
      ' http://localhost:5173/ , , *, https://weave-*.vercel.app/// , https://app.weave.dev/ '
    );
    expect(parsed).toEqual([
      'http://localhost:5173',
      'https://weave-*.vercel.app',
      'https://app.weave.dev',
    ]);
  });

  it('matches exact origins and comma-separated lists', () => {
    const list = parseAllowedOrigins('http://localhost:5173, https://weave.example.com');
    expect(isOriginAllowed('http://localhost:5173', list)).toBe(true);
    expect(isOriginAllowed('https://weave.example.com', list)).toBe(true);
    expect(isOriginAllowed('https://evil.example.com', list)).toBe(false);
  });

  it('matches trailing slashes equivalently on config or request origin', () => {
    const list = parseAllowedOrigins('https://weave.example.com///');
    expect(isOriginAllowed('https://weave.example.com', list)).toBe(true);
    expect(isOriginAllowed('https://weave.example.com/', list)).toBe(true);
  });

  it('matches whole-origin wildcard patterns like https://weave-*-myself-f31e.vercel.app and rejects mismatches', () => {
    const list = parseAllowedOrigins('https://weave-*-myself-f31e.vercel.app');
    expect(isOriginAllowed('https://weave-git-main-myself-f31e.vercel.app', list)).toBe(true);
    expect(isOriginAllowed('https://weave-abc123-myself-f31e.vercel.app/', list)).toBe(true);
    // Must match whole origin and not cross path slashes, query params, or extra domains
    expect(isOriginAllowed('https://other-weave-123-myself-f31e.vercel.app', list)).toBe(false);
    expect(isOriginAllowed('https://weave-123-myself-f31e.vercel.app.evil.com', list)).toBe(false);
    expect(isOriginAllowed('https://weave-evil.com/.vercel.app', list)).toBe(false);
    expect(isOriginAllowed('https://weave-evil.com?-myself-f31e.vercel.app', list)).toBe(false);
    expect(isOriginAllowed('http://weave-123-myself-f31e.vercel.app', list)).toBe(false);
  });

  it('never matches plain "*" even if passed directly in array', () => {
    expect(isOriginAllowed('https://anything.example.com', ['*'])).toBe(false);
  });
});

describe('HTTP CORS and WebSocket upgrade origin enforcement', () => {
  let server: ServerHandle | null = null;
  const errorLogs: string[] = [];

  afterEach(async () => {
    if (server) {
      await server.close();
      server = null;
    }
    errorLogs.length = 0;
  });

  async function startTestServer(allowedOrigins: string[]) {
    server = await startServer({
      port: 0,
      storage: createMemoryStorage(),
      llm: {
        baseUrl: 'http://mock-llm.local/v1',
        apiKey: 'mock-key',
        model: 'mock-model',
      },
      allowedOrigins,
      logger: {
        log: () => {},
        error: (...args: unknown[]) => {
          errorLogs.push(args.map(String).join(' '));
        },
      },
    });
    return server;
  }

  it('returns HTTP 403 and logs origin + allowed list on rejected HTTP origin', async () => {
    const srv = await startTestServer(['http://localhost:5173', 'https://weave-*.vercel.app/']);
    const baseUrl = `http://127.0.0.1:${srv.port}`;

    const badRes = await fetch(`${baseUrl}/api/ai/organize`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://attacker.example.com' },
    });
    expect(badRes.status).toBe(403);
    expect(badRes.headers.get('Access-Control-Allow-Origin')).toBeNull();
    const badBody = (await badRes.json()) as { success: boolean; error: string };
    expect(badBody.success).toBe(false);
    expect(badBody.error).toContain('Origin not allowed');

    expect(errorLogs.some((line) =>
      line.includes('https://attacker.example.com') &&
      line.includes('http://localhost:5173') &&
      line.includes('https://weave-*.vercel.app')
    )).toBe(true);

    // Wildcard origin is allowed with matching CORS header
    const okRes = await fetch(`${baseUrl}/health`, {
      method: 'GET',
      headers: { Origin: 'https://weave-preview-42.vercel.app' },
    });
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get('Access-Control-Allow-Origin')).toBe('https://weave-preview-42.vercel.app');
    expect(okRes.headers.get('Access-Control-Allow-Credentials')).toBe('true');
  });

  it('uses the same origin check on WebSocket upgrade: rejects disallowed origin with 403 and allows wildcard match', async () => {
    const srv = await startTestServer(['https://weave-*.vercel.app/']);
    const wsUrl = `ws://127.0.0.1:${srv.port}/websocket`;

    // Disallowed WebSocket origin -> 403 HTTP response
    const rejectedStatus = await new Promise<number | null>((resolve, reject) => {
      const ws = new WebSocket(wsUrl, {
        headers: { Origin: 'https://evil-site.vercel.app' },
      });
      ws.once('unexpected-response', (_req, res) => {
        res.resume();
        resolve(res.statusCode ?? null);
      });
      ws.once('open', () => {
        ws.close();
        reject(new Error('Expected WebSocket upgrade rejection'));
      });
      ws.once('error', () => {
        // unexpected-response fires before error on HTTP 403
      });
    });

    expect(rejectedStatus).toBe(403);
    expect(errorLogs.some((line) =>
      line.includes('https://evil-site.vercel.app') &&
      line.includes('https://weave-*.vercel.app')
    )).toBe(true);

    // Allowed wildcard WebSocket origin -> connects cleanly
    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(wsUrl, {
        headers: { Origin: 'https://weave-branch-9.vercel.app' },
      });
      ws.once('open', () => {
        ws.once('close', () => resolve());
        ws.close();
      });
      ws.once('error', reject);
    });
  });
});
