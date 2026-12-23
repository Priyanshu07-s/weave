/**
 * Server Startup & Integration Smoke Test
 * Imports startServer from server.ts (and verifies index.ts has zero import side effects)
 * Runs with an in-memory storage fake, port 0, and mocked LLM fetch (no .env dependency).
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import * as Y from 'yjs';
import { HocuspocusProvider, HocuspocusProviderWebsocket } from '@hocuspocus/provider';
import { WebSocket } from 'ws';

// Provide WebSocket global for HocuspocusProvider in Node Vitest environment
(globalThis as unknown as { WebSocket: typeof WebSocket }).WebSocket = WebSocket;

import {
  BOARD_ID_REGEX,
  isValidBoardId,
  startServer,
  validateBoardId,
  type BoardStorage,
  type ServerHandle,
} from '../server.js';
import { startServer as startServerFromIndex } from '../index.js';

function createMemoryStorage() {
  const storeMap = new Map<string, Uint8Array>();
  const storeCalls: string[] = [];
  const storage: BoardStorage = {
    async load(boardId: string) {
      const bytes = storeMap.get(boardId);
      return bytes ? new Uint8Array(bytes) : null;
    },
    async store(boardId: string, bytes: Uint8Array) {
      storeCalls.push(boardId);
      storeMap.set(boardId, new Uint8Array(bytes));
    },
  };
  return { storage, storeMap, storeCalls };
}

function connectWsProvider(url: string, name: string, document: Y.Doc) {
  const ws = new HocuspocusProviderWebsocket({
    url,
    autoConnect: true,
    maxAttempts: 1,
  });
  const provider = new HocuspocusProvider({
    name,
    document,
    websocketProvider: ws,
  });
  provider.attach();
  return { ws, provider };
}

async function waitForProviderSync(provider: HocuspocusProvider, timeoutMs = 5000): Promise<void> {
  if (provider.synced) return;
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      provider.off('synced', onSynced);
      reject(new Error('Provider sync timeout'));
    }, timeoutMs);
    const onSynced = (data: { state: boolean }) => {
      if (data.state) {
        clearTimeout(timer);
        provider.off('synced', onSynced);
        resolve();
      }
    };
    provider.on('synced', onSynced);
  });
}

async function destroyProvider(ws: HocuspocusProviderWebsocket, provider: HocuspocusProvider, doc: Y.Doc): Promise<void> {
  provider.detach();
  await new Promise((r) => setTimeout(r, 30));
  provider.destroy();
  ws.destroy();
  doc.destroy();
}

describe('Server Startup & Endpoints (DI, no .env)', () => {
  const originalFetch = globalThis.fetch;
  const memory = createMemoryStorage();
  let server: ServerHandle;
  let baseUrl: string;
  let rootWsUrl: string;
  let wsPathUrl: string;

  beforeAll(async () => {
    expect(startServerFromIndex).toBe(startServer);

    server = await startServer({
      port: 0,
      storage: memory.storage,
      llm: {
        baseUrl: 'http://mock-llm.local/v1',
        apiKey: 'mock-key',
        model: 'mock-model',
        timeoutMs: 5000,
        jsonMode: false,
      },
      allowedOrigins: ['http://localhost:5173'],
      logger: { log: () => {}, error: () => {} },
      storeDebounceMs: 60_000, // Keep high so only close() flush triggers store during test
    });

    baseUrl = `http://127.0.0.1:${server.port}`;
    rootWsUrl = `ws://127.0.0.1:${server.port}`;
    wsPathUrl = `ws://127.0.0.1:${server.port}/websocket`;
  });

  afterAll(async () => {
    globalThis.fetch = originalFetch;
    if (server) {
      await server.close();
    }
  });

  it('syncs a document via HocuspocusProvider on root path "/"', async () => {
    const boardId = `root-sync-${Date.now()}`;
    const doc1 = new Y.Doc();
    const doc2 = new Y.Doc();
    const c1 = connectWsProvider(rootWsUrl, boardId, doc1);
    const c2 = connectWsProvider(rootWsUrl, boardId, doc2);

    try {
      await Promise.all([waitForProviderSync(c1.provider), waitForProviderSync(c2.provider)]);

      doc1.transact(() => {
        const obj = new Y.Map<unknown>();
        obj.set('text', 'Synced on root');
        doc1.getMap('objects').set('n1', obj);
      });

      await vi.waitFor(() => {
        const synced = doc2.getMap('objects').get('n1') as Y.Map<unknown> | undefined;
        expect(synced?.get('text')).toBe('Synced on root');
      });
    } finally {
      await destroyProvider(c1.ws, c1.provider, doc1);
      await destroyProvider(c2.ws, c2.provider, doc2);
    }
  });

  it('syncs a document via HocuspocusProvider on "/websocket"', async () => {
    const boardId = `ws-sync-${Date.now()}`;
    const doc1 = new Y.Doc();
    const doc2 = new Y.Doc();
    const c1 = connectWsProvider(wsPathUrl, boardId, doc1);
    const c2 = connectWsProvider(wsPathUrl, boardId, doc2);

    try {
      await Promise.all([waitForProviderSync(c1.provider), waitForProviderSync(c2.provider)]);

      doc1.transact(() => {
        const obj = new Y.Map<unknown>();
        obj.set('text', 'Synced on /websocket');
        doc1.getMap('objects').set('n2', obj);
      });

      await vi.waitFor(() => {
        const synced = doc2.getMap('objects').get('n2') as Y.Map<unknown> | undefined;
        expect(synced?.get('text')).toBe('Synced on /websocket');
      });
    } finally {
      await destroyProvider(c1.ws, c1.provider, doc1);
      await destroyProvider(c2.ws, c2.provider, doc2);
    }
  });

  it('OPTIONS /api/ai/organize returns 204 with CORS headers for allowed origin', async () => {
    const res = await originalFetch(`${baseUrl}/api/ai/organize`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'http://localhost:5173',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'Content-Type',
      },
    });

    expect(res.status).toBe(204);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:5173');
    expect(res.headers.get('Access-Control-Allow-Methods')).toContain('POST');
    expect(res.headers.get('Access-Control-Allow-Headers')).toContain('Content-Type');
  });

  it('POST /api/ai/organize returns 400 JSON for invalid bodies and 200 with mocked LLM', async () => {
    const emptyRes = await originalFetch(`${baseUrl}/api/ai/organize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5173' },
      body: '',
    });
    expect(emptyRes.status).toBe(400);
    const emptyJson = (await emptyRes.json()) as { success: boolean; error: string };
    expect(emptyJson.success).toBe(false);

    const invalidSchemaRes = await originalFetch(`${baseUrl}/api/ai/organize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5173' },
      body: JSON.stringify({ notes: [{ id: '1', type: 'sticky', text: 'Only one', x: 0, y: 0 }] }),
    });
    expect(invalidSchemaRes.status).toBe(400);

    // Mock only calls to the mock LLM host; forward localhost calls to originalFetch
    const mockFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (urlStr.startsWith('http://mock-llm.local')) {
        return new Response(
          JSON.stringify({
            choices: [{
              finish_reason: 'stop',
              message: { content: '{"columns":[{"title":"Col","noteIds":["n1","n2"]}]}' },
            }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return originalFetch(input, init);
    });
    globalThis.fetch = mockFetch as unknown as typeof fetch;

    try {
      const okRes = await originalFetch(`${baseUrl}/api/ai/organize`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5173' },
        body: JSON.stringify({
          notes: [
            { id: 'n1', type: 'sticky', text: 'One', x: 0, y: 0 },
            { id: 'n2', type: 'sticky', text: 'Two', x: 100, y: 0 },
          ],
        }),
      });
      expect(okRes.status).toBe(200);
      const okJson = (await okRes.json()) as { success: boolean; data: { columns: Array<{ title: string }> } };
      expect(okJson.success).toBe(true);
      expect(okJson.data.columns[0].title).toBe('Col');

      // Upstream 429 twice -> server retries once and returns HTTP 503 with Retry-After header
      mockFetch.mockImplementation(async (input: string | URL | Request, init?: RequestInit) => {
        const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (urlStr.startsWith('http://mock-llm.local')) {
          return new Response(JSON.stringify({ error: { message: 'Too many requests' } }), {
            status: 429,
            headers: { 'Content-Type': 'application/json', 'Retry-After': '0' },
          });
        }
        return originalFetch(input, init);
      });

      const busyRes = await originalFetch(`${baseUrl}/api/ai/organize`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5173' },
        body: JSON.stringify({
          notes: [
            { id: 'n1', type: 'sticky', text: 'One', x: 0, y: 0 },
            { id: 'n2', type: 'sticky', text: 'Two', x: 100, y: 0 },
          ],
        }),
      });
      expect(busyRes.status).toBe(503);
      expect(busyRes.headers.get('Retry-After')).toBe('1');
      const busyJson = (await busyRes.json()) as { success: boolean; error: string };
      expect(busyJson.success).toBe(false);
      expect(busyJson.error).toBe('The AI provider is busy, try again in 1 seconds');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('GET /health returns 200', async () => {
    const res = await originalFetch(`${baseUrl}/health`);
    expect(res.status).toBe(200);
    const data = (await res.json()) as { status: string };
    expect(data.status).toBe('ok');
  });

  it('refuses a board id that fails validation', async () => {
    const invalidBoardId = '../invalid$board';
    const doc = new Y.Doc();
    const { ws, provider } = connectWsProvider(wsPathUrl, invalidBoardId, doc);

    try {
      const rejected = await new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => resolve(false), 3000);
        provider.on('authenticationFailed', () => {
          clearTimeout(timer);
          resolve(true);
        });
        provider.on('close', () => {
          clearTimeout(timer);
          resolve(!provider.synced);
        });
        provider.on('disconnect', () => {
          clearTimeout(timer);
          resolve(!provider.synced);
        });
      });

      expect(rejected).toBe(true);
      expect(provider.synced).toBe(false);
      expect(memory.storeMap.has(invalidBoardId)).toBe(false);
    } finally {
      await destroyProvider(ws, provider, doc);
    }
  });

  it('flushes pending stored document on close()', async () => {
    const flushMemory = createMemoryStorage();
    const flushServer = await startServer({
      port: 0,
      storage: flushMemory.storage,
      llm: {
        baseUrl: 'http://mock-llm.local/v1',
        apiKey: 'mock-key',
        model: 'mock-model',
      },
      allowedOrigins: ['http://localhost:5173'],
      logger: { log: () => {}, error: () => {} },
      storeDebounceMs: 60_000,
    });

    const boardId = 'flush-on-close-board';
    const doc = new Y.Doc();
    const { ws, provider } = connectWsProvider(
      `ws://127.0.0.1:${flushServer.port}`,
      boardId,
      doc
    );

    try {
      await waitForProviderSync(provider);
      doc.transact(() => {
        const obj = new Y.Map<unknown>();
        obj.set('text', 'Must flush on close');
        doc.getMap('objects').set('flush-1', obj);
      });
      await new Promise((r) => setTimeout(r, 100));
    } finally {
      await destroyProvider(ws, provider, doc);
    }

    await flushServer.close();

    const savedBytes = flushMemory.storeMap.get(boardId);
    expect(savedBytes).toBeDefined();
    expect(savedBytes!.length).toBeGreaterThan(0);

    const restored = new Y.Doc();
    Y.applyUpdate(restored, savedBytes!);
    const restoredObj = restored.getMap('objects').get('flush-1') as Y.Map<unknown> | undefined;
    expect(restoredObj?.get('text')).toBe('Must flush on close');
    restored.destroy();
  });

  it('connects and syncs a board id containing both "-" and "_" and logs lifecycle lines', async () => {
    const logLines: string[] = [];
    const errorLines: string[] = [];
    const dashStorage = createMemoryStorage();
    const logServer = await startServer({
      port: 0,
      storage: dashStorage.storage,
      llm: {
        baseUrl: 'http://mock-llm.local/v1',
        apiKey: 'mock-key',
        model: 'mock-model',
      },
      allowedOrigins: ['http://localhost:5173'],
      logger: {
        log: (...args: unknown[]) => logLines.push(args.map(String).join(' ')),
        error: (...args: unknown[]) => errorLines.push(args.map(String).join(' ')),
      },
      storeDebounceMs: 60_000,
    });

    const boardId = 'lzSsJfl-rcEsi_HjD2Uh1';
    const doc1 = new Y.Doc();
    const doc2 = new Y.Doc();
    const c1 = connectWsProvider(`ws://127.0.0.1:${logServer.port}/websocket`, boardId, doc1);
    const c2 = connectWsProvider(`ws://127.0.0.1:${logServer.port}/websocket`, boardId, doc2);

    try {
      await Promise.all([waitForProviderSync(c1.provider), waitForProviderSync(c2.provider)]);

      doc1.transact(() => {
        const note = new Y.Map<unknown>();
        note.set('text', 'Nanoid underscore & dash sync');
        doc1.getMap('objects').set('obj-1', note);
      });

      await vi.waitFor(() => {
        const synced = doc2.getMap('objects').get('obj-1') as Y.Map<unknown> | undefined;
        expect(synced?.get('text')).toBe('Nanoid underscore & dash sync');
      });
    } finally {
      await destroyProvider(c1.ws, c1.provider, doc1);
      await destroyProvider(c2.ws, c2.provider, doc2);
    }

    await vi.waitFor(() => {
      expect(logLines.some((l) => l.includes('[WS upgrade]') && l.includes('result=accepted'))).toBe(true);
      expect(logLines.some((l) => l.includes('[onConnect]') && l.includes('boardIdLength=21'))).toBe(true);
      expect(logLines.some((l) => l.includes('[onDisconnect]') && l.includes('closeCode='))).toBe(true);
    });
    expect(errorLines).toEqual([]);

    await logServer.close();
  });
});

describe('Board ID validation (^[A-Za-z0-9_-]{8,64}$)', () => {
  it('accepts valid IDs including "-" and "_" between 8 and 64 chars', () => {
    expect('lzSsJflrcEsiHjD2UhAG_').toMatch(BOARD_ID_REGEX);
    expect(validateBoardId('lzSsJflrcEsiHjD2UhAG_')).toEqual({ valid: true, length: 21 });
    expect(isValidBoardId('ab-cd_12')).toBe(true); // 8 chars min
    expect(isValidBoardId('a'.repeat(64))).toBe(true); // 64 chars max
    expect(isValidBoardId('a1b2c3d4e5f6g7h8')).toBe(true); // new 16-char client ID
  });

  it('rejects IDs that are too short, too long, or contain invalid characters', () => {
    const tooShort = validateBoardId('abc_12-'); // 7 chars
    expect(tooShort.valid).toBe(false);
    expect(tooShort.length).toBe(7);
    expect(tooShort.reason).toContain('too short');

    const tooLong = validateBoardId('a'.repeat(65));
    expect(tooLong.valid).toBe(false);
    expect(tooLong.length).toBe(65);
    expect(tooLong.reason).toContain('too long');

    for (const bad of ['../invalid$board', 'has space_1', 'slash/id_123', 'query?id=123']) {
      const res = validateBoardId(bad);
      expect(res.valid).toBe(false);
      expect(res.reason).toContain('invalid characters');
    }
  });
});
