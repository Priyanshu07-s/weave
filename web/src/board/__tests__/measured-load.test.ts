/**
 * Measured Load & Remote Propagation Latency Test (PRD Section 9)
 * - 5 real Board clients connected via HocuspocusProviders to an in-process Hocuspocus server
 * - 1,000 objects populated on the shared board
 * - Measures real WebSocket remote propagation latency over 240 samples (60 marker edits x 4 remote observers)
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import net from 'node:net';
import { Server } from '@hocuspocus/server';
import { HocuspocusProvider, HocuspocusProviderWebsocket } from '@hocuspocus/provider';
import * as Y from 'yjs';
import { Board } from '../doc';
import { STICKY_COLORS } from '../types';
import { appendDatedResultSection } from './resultsWriter';

async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

interface ConnectedClient {
  board: Board;
  ws: HocuspocusProviderWebsocket;
  provider: HocuspocusProvider;
}

function connectClient(boardId: string, serverUrl: string): ConnectedClient {
  const board = new Board(boardId);
  const ws = new HocuspocusProviderWebsocket({
    url: serverUrl,
    autoConnect: true,
    maxAttempts: 2,
  });
  const provider = new HocuspocusProvider({
    name: boardId,
    document: board.doc,
    websocketProvider: ws,
  });
  provider.attach();
  return { board, ws, provider };
}

async function waitForSync(provider: HocuspocusProvider, timeoutMs = 15_000): Promise<void> {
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

async function disconnectClient(client: ConnectedClient): Promise<void> {
  client.provider.detach();
  await new Promise((r) => setTimeout(r, 30));
  client.provider.destroy();
  client.ws.destroy();
  client.board.doc.destroy();
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor(sorted.length * p));
  return sorted[idx];
}

describe('Measured Load & Remote Propagation Latency Test', () => {
  let server: Server;
  let serverUrl: string;
  const documentUpdates = new Map<string, Uint8Array>();

  beforeAll(async () => {
    const port = await getFreePort();
    serverUrl = `ws://127.0.0.1:${port}`;
    server = new Server({
      port,
      address: '127.0.0.1',
      async onLoadDocument({ documentName }) {
        const doc = new Y.Doc();
        const saved = documentUpdates.get(documentName);
        if (saved) {
          Y.applyUpdate(doc, saved);
        }
        return doc;
      },
      async onStoreDocument({ documentName, document }) {
        documentUpdates.set(documentName, Y.encodeStateAsUpdate(document));
      },
    });
    server.listen();
    await new Promise((r) => setTimeout(r, 100));
  });

  afterAll(async () => {
    await new Promise((r) => setTimeout(r, 150));
    if (server) {
      await server.destroy();
    }
  });

  it('measures p50/p95 WebSocket remote propagation latency with 5 clients and 1,000 objects', async () => {
    const CLIENT_COUNT = 5;
    const TOTAL_OBJECTS = 1000;
    const OBJECTS_PER_CLIENT = TOTAL_OBJECTS / CLIENT_COUNT;
    const WRITES = 60; // 60 writes * 4 remote observers = 240 latency samples
    const boardId = `measured-load-${Date.now()}`;

    const clients = Array.from({ length: CLIENT_COUNT }, () =>
      connectClient(boardId, serverUrl)
    );

    try {
      await Promise.all(clients.map((c) => waitForSync(c.provider)));

      // Populate 1,000 objects across the 5 clients (200 each)
      const targetIds: string[] = [];
      clients.forEach((client, clientIdx) => {
        for (let i = 0; i < OBJECTS_PER_CLIENT; i++) {
          const id = client.board.addObject({
            type: 'sticky',
            x: (i % 25) * 240,
            y: (clientIdx * 10 + Math.floor(i / 25)) * 180,
            w: 200,
            h: 150,
            color: STICKY_COLORS[(clientIdx + i) % STICKY_COLORS.length],
            zIndex: clientIdx * OBJECTS_PER_CLIENT + i + 1,
            createdBy: `load-client-${clientIdx}`,
            text: `Load note ${clientIdx}-${i}`,
          });
          if (i === 0) {
            targetIds.push(id);
          }
        }
      });

      // Wait until all 5 clients have all 1,000 objects
      const populateDeadline = Date.now() + 20_000;
      while (Date.now() < populateDeadline) {
        if (clients.every((c) => c.board.objectsMap.size === TOTAL_OBJECTS)) {
          break;
        }
        await new Promise((r) => setTimeout(r, 25));
      }
      for (const c of clients) {
        expect(c.board.objectsMap.size).toBe(TOTAL_OBJECTS);
      }

      // Measure remote propagation latency over 240 samples (60 marker edits x 4 observers)
      const latenciesMs: number[] = [];

      for (let seq = 0; seq < WRITES; seq++) {
        const writerIdx = seq % CLIENT_COUNT;
        const targetId = targetIds[writerIdx];
        const markerPrefix = `latency-marker:${seq}:`;
        const observers = clients
          .map((client, idx) => ({ client, idx }))
          .filter(({ idx }) => idx !== writerIdx);

        const t0 = performance.now();

        const observerPromises = observers.map(
          ({ client }) =>
            new Promise<number>((resolve, reject) => {
              const objMap = client.board.objectsMap.get(targetId);
              if (!objMap) {
                reject(new Error(`Target object ${targetId} missing on observer`));
                return;
              }
              let settled = false;
              const timer = setTimeout(() => {
                if (!settled) {
                  settled = true;
                  client.board.objectsMap.unobserveDeep(handler);
                  reject(new Error(`Marker ${seq} propagation timeout`));
                }
              }, 10_000);

              const handler = () => {
                const text = objMap.get('text');
                if (typeof text === 'string' && text.startsWith(markerPrefix) && !settled) {
                  settled = true;
                  const elapsed = performance.now() - t0;
                  clearTimeout(timer);
                  client.board.objectsMap.unobserveDeep(handler);
                  resolve(elapsed);
                }
              };

              client.board.objectsMap.observeDeep(handler);
              // Check immediately in case synchronous delivery already applied
              handler();
            })
        );

        clients[writerIdx].board.updateObject(targetId, {
          text: `${markerPrefix}${t0.toFixed(3)}`,
        });

        const roundLatencies = await Promise.all(observerPromises);
        latenciesMs.push(...roundLatencies);
      }

      expect(latenciesMs.length).toBe(WRITES * (CLIENT_COUNT - 1));
      expect(latenciesMs.length).toBeGreaterThanOrEqual(200);

      const sorted = [...latenciesMs].sort((a, b) => a - b);
      const p50 = percentile(sorted, 0.5);
      const p95 = percentile(sorted, 0.95);
      const mean = sorted.reduce((acc, v) => acc + v, 0) / sorted.length;
      const docBytes = Y.encodeStateAsUpdate(clients[0].board.doc).length;
      const docSizeKB = docBytes / 1024;

      for (const c of clients) {
        expect(c.board.objectsMap.size).toBe(TOTAL_OBJECTS);
      }

      appendDatedResultSection('Load & Remote Latency Test', [
        '- Method: 5 real `Board` clients connected via 5 `HocuspocusProvider`s to an in-process `@hocuspocus/server` over real WebSockets on `127.0.0.1` (**localhost**); 1,000 objects in board; 60 rotated marker updates observed by 4 remote clients each',
        `- Clients: ${CLIENT_COUNT} | Objects: ${TOTAL_OBJECTS} | Samples: ${latenciesMs.length}`,
        `- Remote propagation latency (localhost): p50 = ${p50.toFixed(2)} ms | p95 = ${p95.toFixed(2)} ms | mean = ${mean.toFixed(2)} ms (min ${sorted[0].toFixed(2)} ms, max ${sorted[sorted.length - 1].toFixed(2)} ms)`,
        `- Encoded Y.Doc state size (1,000 objects + 60 marker edits): ${docSizeKB.toFixed(2)} KB (${docBytes} bytes)`,
      ]);
    } finally {
      await Promise.all(clients.map((c) => disconnectClient(c)));
    }
  }, 60_000);
});
