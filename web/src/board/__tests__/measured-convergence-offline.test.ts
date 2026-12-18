/**
 * Measured Convergence & Offline Tests (PRD Section 9)
 * - 3 real Board instances connected via 3 HocuspocusProviders to an in-process Hocuspocus server
 * - Convergence: 20 seeds of random concurrent add/move/recolor/delete/duplicate/edit-text
 * - Offline: disconnect 1 client, edit on all 3, reconnect, verify identical state and zero lost edits
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import net from 'node:net';
import { Server } from '@hocuspocus/server';
import { HocuspocusProvider, HocuspocusProviderWebsocket } from '@hocuspocus/provider';
import * as Y from 'yjs';
import { Board } from '../doc';
import { STICKY_COLORS, type BoardObject, type StickyNote } from '../types';
import { appendDatedResultSection } from './resultsWriter';

function createSeededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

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

function connectClient(boardId: string, serverUrl: string, existingBoard?: Board): ConnectedClient {
  const board = existingBoard ?? new Board(boardId);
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

async function waitForSync(provider: HocuspocusProvider, timeoutMs = 10_000): Promise<void> {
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

async function disconnectClient(client: ConnectedClient, destroyDoc = true): Promise<void> {
  client.provider.detach();
  await new Promise((r) => setTimeout(r, 30));
  client.provider.destroy();
  client.ws.destroy();
  if (destroyDoc) {
    client.board.doc.destroy();
  }
}

function snapshotBoard(board: Board): string {
  const normalized = board
    .getAllObjects()
    .slice()
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((obj) => {
      const sortedEntries = Object.entries(obj).sort(([k1], [k2]) => k1.localeCompare(k2));
      return Object.fromEntries(sortedEntries);
    });
  return JSON.stringify(normalized);
}

async function waitForConvergence(boards: Board[], timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const snaps = boards.map(snapshotBoard);
    if (snaps.every((s) => s === snaps[0])) {
      return;
    }
    await new Promise((r) => setTimeout(r, 20));
  }
  const snaps = boards.map(snapshotBoard);
  throw new Error(
    `Clients did not converge within ${timeoutMs}ms. Sizes: ${boards.map((b) => b.objectsMap.size).join(', ')} | Diff: ${snaps[0].slice(0, 120)} vs ${snaps[1].slice(0, 120)}`
  );
}

describe('Measured Convergence and Offline Tests (Real Hocuspocus + Board)', () => {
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

  it('converges across 3 clients and 20 seeded random concurrent workloads', async () => {
    const SEEDS = 20;
    const OPS_PER_CLIENT = 25;
    let totalOps = 0;
    let totalFinalObjects = 0;
    const startMs = performance.now();

    for (let seed = 1; seed <= SEEDS; seed++) {
      const boardId = `measured-conv-${seed}-${Date.now()}`;
      const clients = [
        connectClient(boardId, serverUrl),
        connectClient(boardId, serverUrl),
        connectClient(boardId, serverUrl),
      ];

      try {
        await Promise.all(clients.map((c) => waitForSync(c.provider)));

        // Seed 4 baseline sticky notes on client 0 and sync
        for (let i = 0; i < 4; i++) {
          clients[0].board.addObject({
            type: 'sticky',
            x: i * 240,
            y: 100,
            w: 200,
            h: 160,
            color: STICKY_COLORS[i % STICKY_COLORS.length],
            zIndex: i + 1,
            createdBy: 'seed-init',
            text: `Init ${i}`,
          });
        }
        await waitForConvergence(clients.map((c) => c.board));

        // Execute seeded random concurrent operations on all 3 clients
        clients.forEach((client, clientIndex) => {
          const rng = createSeededRng(seed * 10_000 + clientIndex + 1);
          for (let step = 0; step < OPS_PER_CLIENT; step++) {
            const currentObjects = client.board.getAllObjects();
            const opChoice = currentObjects.length === 0 ? 0 : Math.floor(rng() * 6);
            const target =
              currentObjects.length > 0
                ? currentObjects[Math.floor(rng() * currentObjects.length)]
                : null;

            switch (opChoice) {
              case 0: {
                // add
                client.board.addObject({
                  type: 'sticky',
                  x: Math.floor(rng() * 1000),
                  y: Math.floor(rng() * 800),
                  w: 200,
                  h: 150,
                  color: STICKY_COLORS[Math.floor(rng() * STICKY_COLORS.length)],
                  zIndex: step + 10,
                  createdBy: `client-${clientIndex}`,
                  text: `S${seed}-C${clientIndex}-Add${step}`,
                });
                break;
              }
              case 1: {
                // move
                if (target) {
                  client.board.updateObject(target.id, {
                    x: Math.floor(rng() * 1200),
                    y: Math.floor(rng() * 900),
                  });
                }
                break;
              }
              case 2: {
                // recolor
                if (target) {
                  client.board.updateObject(target.id, {
                    color: STICKY_COLORS[Math.floor(rng() * STICKY_COLORS.length)],
                  });
                }
                break;
              }
              case 3: {
                // delete (keep at least 1 object when possible for subsequent ops)
                if (target && currentObjects.length > 1) {
                  client.board.deleteObject(target.id);
                }
                break;
              }
              case 4: {
                // duplicate
                if (target) {
                  const { id: _id, createdAt: _createdAt, createdBy: _createdBy, ...rest } = target;
                  client.board.addObject({
                    ...rest,
                    x: target.x + 25,
                    y: target.y + 25,
                    zIndex: target.zIndex + 100 + step,
                    createdBy: `client-${clientIndex}`,
                  } as BoardObject);
                }
                break;
              }
              case 5: {
                // edit text
                if (target && target.type === 'sticky') {
                  client.board.updateObject(target.id, {
                    text: `Edited-S${seed}-C${clientIndex}-${step}`,
                  });
                }
                break;
              }
            }
            totalOps++;
          }
        });

        await waitForConvergence(clients.map((c) => c.board));

        const s0 = snapshotBoard(clients[0].board);
        const s1 = snapshotBoard(clients[1].board);
        const s2 = snapshotBoard(clients[2].board);
        expect(s0).toBe(s1);
        expect(s1).toBe(s2);

        totalFinalObjects += clients[0].board.objectsMap.size;
      } finally {
        await Promise.all(clients.map((c) => disconnectClient(c, true)));
      }
    }

    const elapsedMs = Math.round(performance.now() - startMs);
    appendDatedResultSection('Convergence Test', [
      '- Method: 3 real `Board` instances synced via 3 `HocuspocusProvider`s to an in-process `@hocuspocus/server` on `127.0.0.1` (localhost); 20 seeded random runs × 75 concurrent ops (add, move, recolor, delete, duplicate, edit text)',
      `- Seeds passed: ${SEEDS}/${SEEDS} (100%)`,
      `- Total concurrent operations: ${totalOps} | Final objects across 20 runs: ${totalFinalObjects} | Total runtime: ${elapsedMs} ms`,
    ]);
  }, 60_000);

  it('merges offline and online edits across 3 clients on reconnect with zero lost edits', async () => {
    const boardId = `measured-offline-${Date.now()}`;
    const c0 = connectClient(boardId, serverUrl);
    const c1 = connectClient(boardId, serverUrl);
    let c2 = connectClient(boardId, serverUrl);

    try {
      await Promise.all([waitForSync(c0.provider), waitForSync(c1.provider), waitForSync(c2.provider)]);

      const base1 = c0.board.addObject({
        type: 'sticky',
        x: 100,
        y: 100,
        w: 200,
        h: 150,
        color: '#FFF9B0',
        zIndex: 1,
        createdBy: 'c0',
        text: 'Base 1',
      });
      const base2 = c0.board.addObject({
        type: 'sticky',
        x: 350,
        y: 100,
        w: 200,
        h: 150,
        color: '#A0D2EB',
        zIndex: 2,
        createdBy: 'c0',
        text: 'Base 2',
      });
      const base3 = c0.board.addObject({
        type: 'sticky',
        x: 600,
        y: 100,
        w: 200,
        h: 150,
        color: '#B5EAD7',
        zIndex: 3,
        createdBy: 'c0',
        text: 'Base 3',
      });

      await waitForConvergence([c0.board, c1.board, c2.board]);

      // Disconnect client 2 (keep its Board + Y.Doc intact to edit offline)
      await disconnectClient(c2, false);

      // Concurrent edits on all 3 clients while c2 is offline
      const onlineC0Id = c0.board.addObject({
        type: 'sticky',
        x: 100,
        y: 350,
        w: 200,
        h: 150,
        color: '#FFF9B0',
        zIndex: 4,
        createdBy: 'c0',
        text: 'Added online by C0',
      });
      c0.board.updateObject(base1, { text: 'Edited online by C0' });
      c0.board.updateObject(base2, { x: 520 });

      const onlineC1Id = c1.board.addObject({
        type: 'sticky',
        x: 350,
        y: 350,
        w: 200,
        h: 150,
        color: '#FFD6A5',
        zIndex: 5,
        createdBy: 'c1',
        text: 'Added online by C1',
      });
      c1.board.updateObject(base2, { color: '#FF6B6B' });

      const offlineC2IdA = c2.board.addObject({
        type: 'sticky',
        x: 600,
        y: 350,
        w: 200,
        h: 150,
        color: '#C7CEEA',
        zIndex: 6,
        createdBy: 'c2',
        text: 'Added offline by C2 (A)',
      });
      const offlineC2IdB = c2.board.addObject({
        type: 'sticky',
        x: 850,
        y: 350,
        w: 200,
        h: 150,
        color: '#FFB5BA',
        zIndex: 7,
        createdBy: 'c2',
        text: 'Added offline by C2 (B)',
      });
      c2.board.updateObject(base3, { text: 'Edited offline by C2', y: 777 });

      // Ensure online clients synced with each other before c2 reconnects
      await waitForConvergence([c0.board, c1.board]);
      expect(c0.board.objectsMap.has(offlineC2IdA)).toBe(false);
      expect(c2.board.objectsMap.has(onlineC0Id)).toBe(false);

      // Reconnect client 2 with its existing offline Board
      c2 = connectClient(boardId, serverUrl, c2.board);
      await waitForSync(c2.provider);
      await waitForConvergence([c0.board, c1.board, c2.board]);

      const snap0 = snapshotBoard(c0.board);
      expect(snap0).toBe(snapshotBoard(c1.board));
      expect(snap0).toBe(snapshotBoard(c2.board));

      const merged = c2.board.getAllObjects();
      expect(merged).toHaveLength(7);
      expect(merged.some((o) => o.id === onlineC0Id)).toBe(true);
      expect(merged.some((o) => o.id === onlineC1Id)).toBe(true);
      expect(merged.some((o) => o.id === offlineC2IdA)).toBe(true);
      expect(merged.some((o) => o.id === offlineC2IdB)).toBe(true);

      const m1 = merged.find((o) => o.id === base1) as StickyNote;
      const m2 = merged.find((o) => o.id === base2) as StickyNote;
      const m3 = merged.find((o) => o.id === base3) as StickyNote;
      expect(m1.text).toBe('Edited online by C0');
      expect(m2.x).toBe(520);
      expect(m2.color).toBe('#FF6B6B');
      expect(m3.text).toBe('Edited offline by C2');
      expect(m3.y).toBe(777);

      appendDatedResultSection('Offline & Reconnect Test', [
        '- Method: 3 real `Board` clients on an in-process `@hocuspocus/server` (`127.0.0.1` localhost); 1 client disconnected, concurrent adds + field-level edits applied on all 3, then reconnected',
        '- Result: PASS (3/3 clients converged to 7 identical objects, 0 lost edits, field-level merge preserved)',
      ]);
    } finally {
      await Promise.all([
        disconnectClient(c0, true),
        disconnectClient(c1, true),
        disconnectClient(c2, true),
      ]);
    }
  }, 30_000);
});
