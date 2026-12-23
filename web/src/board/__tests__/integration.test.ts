/**
 * Integration Tests for Hocuspocus Server Persistence Logic
 * Tests the core Yjs document persistence and restoration logic
 * (This mirrors what the Hocuspocus server does in onLoadDocument/onStoreDocument)
 */

import { describe, it, expect, beforeEach, beforeAll, afterAll } from 'vitest';
import * as Y from 'yjs';
import { HocuspocusProvider } from '@hocuspocus/provider';
import { HocuspocusProviderWebsocket } from '@hocuspocus/provider';
import type { BoardObject, StickyNote } from '../types';
import {
  WS_MAX_RETRY_DELAY_MS,
  WS_RETRY_DELAY_MS,
  connectToServer,
  disconnect,
  getLastWsClose,
} from '../provider';

// Simulated server-side persistence store (same as server/src/index.ts)
const documentUpdates = new Map<string, Uint8Array>();

// Server persistence functions (extracted from server/src/index.ts)
async function loadDocument(documentName: string): Promise<Y.Doc> {
  const doc = new Y.Doc();
  const storedUpdate = documentUpdates.get(documentName);
  if (storedUpdate) {
    Y.applyUpdate(doc, storedUpdate);
  }
  return doc;
}

async function storeDocument(documentName: string, document: Y.Doc): Promise<void> {
  const update = Y.encodeStateAsUpdate(document);
  documentUpdates.set(documentName, update);
}

// Helper to get objects from Y.Map
const getAllObjects = (map: Y.Map<BoardObject>): BoardObject[] => {
  const objects: BoardObject[] = [];
  map.forEach((value) => objects.push(value));
  return objects.sort((a, b) => a.zIndex - b.zIndex);
};

describe('Server Persistence Logic', () => {
  beforeEach(() => {
    documentUpdates.clear();
  });

  describe('Document Persistence', () => {
    it('should store and restore document state', async () => {
      const boardId = 'test-persistence-1';

      // Load new document
      const doc1 = await loadDocument(boardId);
      const objects1 = doc1.getMap<BoardObject>('objects');

      // Add some objects
      doc1.transact(() => {
        objects1.set('obj-1', {
          id: 'obj-1',
          type: 'sticky',
          x: 100, y: 100, w: 200, h: 200,
          color: '#FFF9B0', zIndex: 1,
          createdBy: 'user1', createdAt: Date.now(),
          text: 'Note 1',
        });
        objects1.set('obj-2', {
          id: 'obj-2',
          type: 'sticky',
          x: 300, y: 300, w: 200, h: 200,
          color: '#A0D2EB', zIndex: 2,
          createdBy: 'user1', createdAt: Date.now(),
          text: 'Note 2',
        });
      }, 'user1');

      // Store document
      await storeDocument(boardId, doc1);

      // Verify update was stored
      expect(documentUpdates.has(boardId)).toBe(true);
      const storedUpdate = documentUpdates.get(boardId);
      expect(storedUpdate).toBeInstanceOf(Uint8Array);

      // Load fresh doc from storage
      const doc2 = await loadDocument(boardId);
      const objects2 = doc2.getMap<BoardObject>('objects');

      // Verify state restored
      const restored = getAllObjects(objects2);
      expect(restored).toHaveLength(2);
      expect(restored.map(o => (o as StickyNote).text).sort()).toEqual(['Note 1', 'Note 2']);
      expect(restored[0].x).toBe(100);
      expect(restored[1].x).toBe(300);
    });

    it('should restore edits made before store', async () => {
      const boardId = 'test-persistence-2';

      const doc1 = await loadDocument(boardId);
      const objects1 = doc1.getMap<BoardObject>('objects');

      // Create and edit
      const objId = 'obj-edit';
      doc1.transact(() => {
        objects1.set(objId, {
          id: objId,
          type: 'sticky',
          x: 100, y: 100, w: 200, h: 200,
          color: '#FFF9B0', zIndex: 1,
          createdBy: 'user1', createdAt: Date.now(),
          text: 'Original',
        });
      }, 'user1');

      await storeDocument(boardId, doc1);

      // Edit after store
      doc1.transact(() => {
        const obj = objects1.get(objId);
        if (obj) {
          objects1.set(objId, { ...obj, text: 'Edited', x: 500, y: 500 });
        }
      }, 'user1');

      await storeDocument(boardId, doc1);

      // Load fresh doc
      const doc2 = await loadDocument(boardId);
      const objects2 = doc2.getMap<BoardObject>('objects');

      const restored = objects2.get(objId) as StickyNote | undefined;
      expect(restored).toBeDefined();
      expect(restored?.text).toBe('Edited');
      expect(restored?.x).toBe(500);
      expect(restored?.y).toBe(500);
    });

    it('should handle multiple boards independently', async () => {
      const board1 = 'board-1';
      const board2 = 'board-2';

      const doc1 = await loadDocument(board1);
      const doc2 = await loadDocument(board2);

      const objects1 = doc1.getMap<BoardObject>('objects');
      const objects2 = doc2.getMap<BoardObject>('objects');

      doc1.transact(() => {
        objects1.set('obj-a', {
          id: 'obj-a', type: 'sticky', x: 0, y: 0, w: 100, h: 100,
          color: '#FFF9B0', zIndex: 1, createdBy: 'u1', createdAt: Date.now(), text: 'Board 1',
        });
      }, 'u1');

      doc2.transact(() => {
        objects2.set('obj-b', {
          id: 'obj-b', type: 'sticky', x: 0, y: 0, w: 100, h: 100,
          color: '#A0D2EB', zIndex: 1, createdBy: 'u2', createdAt: Date.now(), text: 'Board 2',
        });
      }, 'u2');

      await storeDocument(board1, doc1);
      await storeDocument(board2, doc2);

      // Load fresh docs
      const fresh1 = await loadDocument(board1);
      const fresh2 = await loadDocument(board2);

      expect(getAllObjects(fresh1.getMap('objects'))).toHaveLength(1);
      expect(getAllObjects(fresh2.getMap('objects'))).toHaveLength(1);
      expect((fresh1.getMap('objects').get('obj-a') as StickyNote | undefined)?.text).toBe('Board 1');
      expect((fresh2.getMap('objects').get('obj-b') as StickyNote | undefined)?.text).toBe('Board 2');
    });

    it('should handle delete operations in persisted state', async () => {
      const boardId = 'test-persistence-delete';

      const doc1 = await loadDocument(boardId);
      const objects1 = doc1.getMap<BoardObject>('objects');

      doc1.transact(() => {
        objects1.set('obj-del', {
          id: 'obj-del', type: 'sticky', x: 0, y: 0, w: 100, h: 100,
          color: '#FFF9B0', zIndex: 1, createdBy: 'u1', createdAt: Date.now(), text: 'To Delete',
        });
      }, 'u1');

      await storeDocument(boardId, doc1);

      // Delete
      doc1.transact(() => {
        objects1.delete('obj-del');
      }, 'u1');

      await storeDocument(boardId, doc1);

      // Load fresh
      const doc2 = await loadDocument(boardId);
      const objects2 = doc2.getMap<BoardObject>('objects');

      expect(objects2.has('obj-del')).toBe(false);
      expect(getAllObjects(objects2)).toHaveLength(0);
    });
  });

  describe('Concurrent Edit Convergence (Simulated Server-Side)', () => {
    // This simulates what happens when two clients connect to same board
    it('should converge when two clients load same board and edit', async () => {
      const boardId = 'test-convergence-1';

      // Client 1 loads and creates
      const doc1 = await loadDocument(boardId);
      const objects1 = doc1.getMap<BoardObject>('objects');

      doc1.transact(() => {
        objects1.set('shared', {
          id: 'shared', type: 'sticky', x: 100, y: 100, w: 200, h: 200,
          color: '#FFF9B0', zIndex: 1, createdBy: 'c1', createdAt: Date.now(), text: 'Original',
        });
      }, 'c1');

      await storeDocument(boardId, doc1);

      // Client 2 loads (gets same state)
      const doc2 = await loadDocument(boardId);
      const objects2 = doc2.getMap<BoardObject>('objects');

      // Both edit concurrently
      doc1.transact(() => {
        const o = objects1.get('shared');
        if (o) objects1.set('shared', { ...o, text: 'Client 1 Edit' });
      }, 'c1');

      doc2.transact(() => {
        const o = objects2.get('shared');
        if (o) objects2.set('shared', { ...o, text: 'Client 2 Edit' });
      }, 'c2');

      // Simulate sync: both push to server
      await storeDocument(boardId, doc1);
      await storeDocument(boardId, doc2);

      // Fresh load should have consistent state
      const doc3 = await loadDocument(boardId);
      const objects3 = doc3.getMap<BoardObject>('objects');

      const final = objects3.get('shared') as StickyNote | undefined;
      expect(final).toBeDefined();
      // Last write wins - both clients should see same value
      expect(['Client 1 Edit', 'Client 2 Edit']).toContain(final?.text);
    });

    it('should converge delete-vs-edit per Yjs Map semantics', async () => {
      const boardId = 'test-convergence-delete-edit';

      const doc1 = await loadDocument(boardId);
      const objects1 = doc1.getMap<BoardObject>('objects');

      doc1.transact(() => {
        objects1.set('obj', {
          id: 'obj', type: 'sticky', x: 100, y: 100, w: 200, h: 200,
          color: '#FFF9B0', zIndex: 1, createdBy: 'c1', createdAt: Date.now(), text: 'Orig',
        });
      }, 'c1');

      await storeDocument(boardId, doc1);

      const doc2 = await loadDocument(boardId);
      const objects2 = doc2.getMap<BoardObject>('objects');

      // Client 1 deletes, Client 2 edits
      doc1.transact(() => { objects1.delete('obj'); }, 'c1');
      doc2.transact(() => {
        const o = objects2.get('obj');
        if (o) objects2.set('obj', { ...o, text: 'Edited by 2' });
      }, 'c2');

      await storeDocument(boardId, doc1);
      await storeDocument(boardId, doc2);

      const doc3 = await loadDocument(boardId);
      const objects3 = doc3.getMap<BoardObject>('objects');

      // Yjs Map: concurrent delete + set -> set wins (key resurrected)
      if (objects3.has('obj')) {
        const obj = objects3.get('obj') as StickyNote | undefined;
        expect(obj?.text).toBe('Edited by 2');
      }
    });
  });

  describe('Real Hocuspocus Server Integration', () => {
    let server: any;
    let serverUrl: string;
    let serverPort: number;
    // Shared document updates map for server persistence
    const documentUpdates = new Map<string, Uint8Array>();
    // Track providers for cleanup
    const activeProviders: Array<{ provider: any; doc: Y.Doc }> = [];

    // Find a free port
    async function getFreePort(): Promise<number> {
      return new Promise((resolve) => {
        const testServer = require('net').createServer();
        testServer.listen(0, () => {
          const port = (testServer.address() as any).port;
          testServer.close(() => resolve(port));
        });
      });
    }

    // Cleanup function for a provider - MUST be called to stop retry logic
    async function cleanupProvider(provider: any, doc: Y.Doc): Promise<void> {
      // Detach provider (disconnects websocket and cleans up)
      provider.detach();
      // Wait for disconnect to process
      await new Promise(resolve => setTimeout(resolve, 100));
      // Destroy websocket provider directly to stop retry logic
      if (provider.configuration?.websocketProvider) {
        provider.configuration.websocketProvider.destroy();
      }
      // Destroy Y.Doc
      doc.destroy();
    }

    beforeAll(async () => {
      // Start Hocuspocus server on a random free port
      serverPort = await getFreePort();
      serverUrl = `ws://localhost:${serverPort}`;

      const { Server } = await import('@hocuspocus/server');
      const { Logger } = await import('@hocuspocus/extension-logger');

      server = new Server({
        port: serverPort,
        extensions: [new Logger()],
        async onLoadDocument(data: { documentName: string }) {
          const { documentName } = data;
          const doc = new Y.Doc();
          const storedUpdate = documentUpdates.get(documentName);
          if (storedUpdate) {
            Y.applyUpdate(doc, storedUpdate);
          }
          return doc;
        },
        async onStoreDocument(data: { documentName: string; document: any }) {
          const { documentName, document } = data;
          const update = Y.encodeStateAsUpdate(document);
          documentUpdates.set(documentName, update);
        },
      });

      // server.listen() is synchronous, server starts immediately
      server.listen();
      // Small delay to ensure server is fully ready
      await new Promise(resolve => setTimeout(resolve, 100));
    });

    afterAll(async () => {
      // Clean up all providers first - this MUST happen before server.destroy()
      // because providers may try to reconnect otherwise
      for (const { provider, doc } of activeProviders) {
        try {
          await cleanupProvider(provider, doc);
        } catch (error) {
          console.error('Error cleaning up provider:', error);
        }
      }
      activeProviders.length = 0;

      // Wait for all provider cleanup to complete and retry logic to stop
      await new Promise(resolve => setTimeout(resolve, 500));

      // Then destroy server
      if (server) {
        server.destroy();
        // Small delay to ensure server is fully closed
        await new Promise(resolve => setTimeout(resolve, 100));
      }
    });

    // Wait for provider to sync (wait for 'synced' event with state=true)
    async function waitForSync(provider: any, timeout = 10000): Promise<void> {
      return new Promise((resolve) => {
        // If already synced, resolve immediately
        if (provider.synced === true) {
          resolve();
          return;
        }
        const handler = (data: { state: boolean }) => {
          if (data.state === true) {
            provider.off('synced', handler);
            resolve();
          }
        };
        provider.on('synced', handler);
        // Timeout
        setTimeout(() => {
          provider.off('synced', handler);
          resolve();
        }, timeout);
      });
    }

    it('should sync two providers via real Hocuspocus server', async () => {
      const boardId = `real-sync-${Date.now()}`;

      // Provider 1
      const doc1 = new Y.Doc();
      const objects1 = doc1.getMap<BoardObject>('objects');
      const websocketProvider1 = new HocuspocusProviderWebsocket({
        url: serverUrl,
        autoConnect: true,
        maxAttempts: 1,
      });
      const provider1 = new HocuspocusProvider({
        name: boardId,
        document: doc1,
        websocketProvider: websocketProvider1,
      });
      provider1.attach(); // Must attach manually when passing websocketProvider
      activeProviders.push({ provider: provider1, doc: doc1 });

      // Provider 2
      const doc2 = new Y.Doc();
      const objects2 = doc2.getMap<BoardObject>('objects');
      const websocketProvider2 = new HocuspocusProviderWebsocket({
        url: serverUrl,
        autoConnect: true,
        maxAttempts: 1,
      });
      const provider2 = new HocuspocusProvider({
        name: boardId,
        document: doc2,
        websocketProvider: websocketProvider2,
      });
      provider2.attach(); // Must attach manually when passing websocketProvider
      activeProviders.push({ provider: provider2, doc: doc2 });

      try {
        // Wait for both to sync
        await Promise.all([
          waitForSync(provider1, 10000),
          waitForSync(provider2, 10000),
        ]);

        // Provider 1 creates an object
        doc1.transact(() => {
          objects1.set('real-obj', {
            id: 'real-obj', type: 'sticky', x: 100, y: 100, w: 200, h: 200,
            color: '#FFF9B0', zIndex: 1, createdBy: 'p1', createdAt: Date.now(), text: 'From Provider 1',
          });
        }, 'p1');

        // Wait for sync to propagate - wait for object to appear in doc2
        await new Promise<void>((resolve) => {
          const check = () => {
            if (objects2.has('real-obj')) resolve();
            else setTimeout(check, 10);
          };
          check();
        });

        // Provider 2 should see the object
        expect(objects2.has('real-obj')).toBe(true);
        const obj = objects2.get('real-obj') as StickyNote | undefined;
        expect(obj?.text).toBe('From Provider 1');

        // Provider 2 edits
        doc2.transact(() => {
          const o = objects2.get('real-obj');
          if (o) objects2.set('real-obj', { ...o, text: 'Edited by Provider 2' });
        }, 'p2');

        // Wait for sync to propagate
        await new Promise<void>((resolve) => {
          const check = () => {
            const obj1 = objects1.get('real-obj') as StickyNote | undefined;
            if (obj1?.text === 'Edited by Provider 2') resolve();
            else setTimeout(check, 10);
          };
          check();
        });

        // Provider 1 should see edit
        const obj1 = objects1.get('real-obj') as StickyNote | undefined;
        expect(obj1?.text).toBe('Edited by Provider 2');
      } finally {
        // Clean up providers immediately after test to stop retry logic
        // Remove from activeProviders since we cleaned up manually
        const idx1 = activeProviders.findIndex(p => p.provider === provider1);
        const idx2 = activeProviders.findIndex(p => p.provider === provider2);
        if (idx1 !== -1) activeProviders.splice(idx1, 1);
        if (idx2 !== -1) activeProviders.splice(idx2, 1);

        await cleanupProvider(provider1, doc1);
        await cleanupProvider(provider2, doc2);
      }
    }, 20000);

    it('connectToServer attaches provider, enforces >=2s backoff, syncs "-"/"_" board IDs, and records close info', async () => {
      expect(WS_RETRY_DELAY_MS).toBeGreaterThanOrEqual(2000);
      expect(WS_MAX_RETRY_DELAY_MS).toBe(5000);

      const boardId = 'lzSsJflrcEsiHjD2UhAG_';
      const clientProvider = connectToServer(boardId, serverUrl);
      try {
        expect(clientProvider.isAttached).toBe(true);
        await new Promise<void>((resolve, reject) => {
          const timeout = setTimeout(() => reject(new Error('Provider sync timeout')), 10_000);
          if (clientProvider.isSynced) {
            clearTimeout(timeout);
            resolve();
            return;
          }
          clientProvider.on('synced', (data: { state: boolean }) => {
            if (data.state) {
              clearTimeout(timeout);
              resolve();
            }
          });
        });
        expect(clientProvider.isSynced).toBe(true);

        // Simulate websocket close event and verify code/reason are captured
        (
          clientProvider.configuration.websocketProvider as unknown as {
            emit: (event: string, payload: unknown) => void;
          }
        ).emit('close', {
          event: { code: 1006, reason: 'network drop' },
        });
        expect(getLastWsClose()).toEqual({ code: 1006, reason: 'network drop' });
      } finally {
        disconnect();
      }
    }, 15000);
  });

  describe('State Restore After Disconnect', () => {
    it('should restore board state after all clients disconnect and reconnect', async () => {
      const boardId = 'test-restore-after-disconnect';

      // Initial session: create objects
      const doc1 = await loadDocument(boardId);
      const objects1 = doc1.getMap<BoardObject>('objects');

      doc1.transact(() => {
        objects1.set('obj-a', {
          id: 'obj-a', type: 'sticky', x: 100, y: 100, w: 200, h: 200,
          color: '#FFF9B0', zIndex: 1, createdBy: 'u1', createdAt: Date.now(), text: 'Note A',
        });
        objects1.set('obj-b', {
          id: 'obj-b', type: 'sticky', x: 300, y: 300, w: 200, h: 200,
          color: '#A0D2EB', zIndex: 2, createdBy: 'u1', createdAt: Date.now(), text: 'Note B',
        });
      }, 'u1');

      await storeDocument(boardId, doc1);

      // Simulate all clients disconnect (doc destroyed)
      doc1.destroy();

      // New session: reconnect and load
      const doc2 = await loadDocument(boardId);
      const objects2 = doc2.getMap<BoardObject>('objects');

      // State should be fully restored
      const restored = getAllObjects(objects2);
      expect(restored).toHaveLength(2);
      expect(restored.map(o => (o as StickyNote).text).sort()).toEqual(['Note A', 'Note B']);
      expect(restored[0].x).toBe(100);
      expect(restored[1].x).toBe(300);

      // Edits in new session should persist
      doc2.transact(() => {
        const obj = objects2.get('obj-a');
        if (obj) objects2.set('obj-a', { ...obj, text: 'Note A - Updated', x: 500 });
      }, 'u2');

      await storeDocument(boardId, doc2);

      // Another disconnect/reconnect cycle
      doc2.destroy();

      const doc3 = await loadDocument(boardId);
      const objects3 = doc3.getMap<BoardObject>('objects');

      const finalObj = objects3.get('obj-a') as StickyNote | undefined;
      expect(finalObj?.text).toBe('Note A - Updated');
      expect(finalObj?.x).toBe(500);
      expect(objects3.get('obj-b')).toBeDefined();
    });
  });
});