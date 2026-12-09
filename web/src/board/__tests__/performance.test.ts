/**
 * Performance Benchmarks
 * Tests with recorded numbers for key operations
 * Run with: npm test -- --reporter=verbose
 */

import { describe, it, expect, beforeEach, afterEach, afterAll } from 'vitest';
import * as Y from 'yjs';
import { performance } from 'perf_hooks';
import type { BoardObject, StickyNote } from '../types';

// Performance thresholds (in milliseconds)
const PERF_THRESHOLDS = {
  // Yjs operations
  createDoc: 15,
  applyUpdate: 15,
  encodeStateAsUpdate: 35,

  // Board operations
  addObject: 5,
  updateObject: 3,
  deleteObject: 10,
  getAllObjects: 15,

  // Large dataset operations
  add100Objects: 100,
  add1000Objects: 800,
  update100Objects: 50,

  // Undo/Redo
  undo: 10,
  redo: 10,

  // Sync operations
  syncTwoProviders: 500,
};

// Results storage for reporting
const benchmarkResults: Record<string, number[]> = {};

function recordBenchmark(name: string, duration: number): void {
  if (!benchmarkResults[name]) {
    benchmarkResults[name] = [];
  }
  benchmarkResults[name].push(duration);
}

function getStats(name: string): { min: number; max: number; avg: number; p95: number; runs: number } {
  const results = benchmarkResults[name];
  if (!results || results.length === 0) {
    return { min: 0, max: 0, avg: 0, p95: 0, runs: 0 };
  }
  const sorted = [...results].sort((a, b) => a - b);
  const sum = sorted.reduce((a, b) => a + b, 0);
  return {
    min: sorted[0],
    max: sorted[sorted.length - 1],
    avg: sum / sorted.length,
    p95: sorted[Math.floor(sorted.length * 0.95)],
    runs: sorted.length,
  };
}

function printBenchmarkSummary(): void {
  console.log('\n╔══════════════════════════════════════════════════════════════════════════════╗');
  console.log('║                    PERFORMANCE BENCHMARK RESULTS                              ║');
  console.log('╠══════════════════════════════════════════════════════════════════════════════╣');
  console.log('║ Operation                    │   Min │   Max │   Avg │  P95 │ Runs │ Thresh ║');
  console.log('╠══════════════════════════════════════════════════════════════════════════════╣');

  for (const [name, threshold] of Object.entries(PERF_THRESHOLDS)) {
    const stats = getStats(name);
    if (stats.runs === 0) continue;

    const status = stats.avg <= threshold ? '✅' : '❌';
    console.log(
      `║ ${name.padEnd(30)} │ ${stats.min.toFixed(2).padStart(5)} │ ${stats.max.toFixed(2).padStart(5)} │ ${stats.avg.toFixed(2).padStart(5)} │ ${stats.p95.toFixed(2).padStart(5)} │ ${stats.runs.toString().padStart(4)} │ ${threshold.toString().padStart(5)}ms ${status} ║`
    );
  }
  console.log('╚══════════════════════════════════════════════════════════════════════════════╝\n');
}

// Register global teardown to print summary
if (typeof afterAll === 'function') {
  afterAll(() => {
    printBenchmarkSummary();
  });
}

describe('Performance Benchmarks', () => {
  let doc: Y.Doc;
  let objectsMap: Y.Map<BoardObject>;
  const RUN_COUNT = 10; // Number of runs for averaging

  beforeEach(() => {
    doc = new Y.Doc();
    objectsMap = doc.getMap<BoardObject>('objects');
  });

  afterEach(() => {
    doc.destroy();
  });

  describe('Yjs Core Operations', () => {
    it('should create Y.Doc quickly', () => {
      const durations: number[] = [];
      for (let i = 0; i < RUN_COUNT; i++) {
        const start = performance.now();
        const d = new Y.Doc();
        const duration = performance.now() - start;
        durations.push(duration);
        d.destroy();
      }
      const avg = durations.reduce((a, b) => a + b, 0) / durations.length;
      recordBenchmark('createDoc', avg);
      expect(avg).toBeLessThan(PERF_THRESHOLDS.createDoc);
    });

    it('should apply updates quickly', () => {
      const update = Y.encodeStateAsUpdate(doc);
      const durations: number[] = [];
      for (let i = 0; i < RUN_COUNT; i++) {
        const targetDoc = new Y.Doc();
        const start = performance.now();
        Y.applyUpdate(targetDoc, update);
        const duration = performance.now() - start;
        durations.push(duration);
        targetDoc.destroy();
      }
      const avg = durations.reduce((a, b) => a + b, 0) / durations.length;
      recordBenchmark('applyUpdate', avg);
      expect(avg).toBeLessThan(PERF_THRESHOLDS.applyUpdate);
    });

    it('should encode state as update quickly', () => {
      // Add some data first
      doc.transact(() => {
        for (let i = 0; i < 100; i++) {
          objectsMap.set(`obj-${i}`, {
            id: `obj-${i}`, type: 'sticky', x: i * 10, y: i * 10, w: 200, h: 200,
            color: '#FFF9B0', zIndex: i, createdBy: 'bench', createdAt: Date.now(), text: `Note ${i}`,
          });
        }
      });

      const durations: number[] = [];
      for (let i = 0; i < RUN_COUNT; i++) {
        const start = performance.now();
        Y.encodeStateAsUpdate(doc);
        const duration = performance.now() - start;
        durations.push(duration);
      }
      const avg = durations.reduce((a, b) => a + b, 0) / durations.length;
      recordBenchmark('encodeStateAsUpdate', avg);
      expect(avg).toBeLessThan(PERF_THRESHOLDS.encodeStateAsUpdate);
    });
  });

  describe('Board Operations', () => {
    function createStickyNote(id: string): StickyNote {
      return {
        id,
        type: 'sticky',
        x: 100,
        y: 100,
        w: 200,
        h: 200,
        color: '#FFF9B0',
        zIndex: Date.now(),
        createdBy: 'bench',
        createdAt: Date.now(),
        text: 'Test note',
      };
    }

    
    it('should add objects quickly', () => {
      const durations: number[] = [];
      for (let i = 0; i < RUN_COUNT; i++) {
        const start = performance.now();
        objectsMap.set(`obj-${i}`, createStickyNote(`obj-${i}`));
        const duration = performance.now() - start;
        durations.push(duration);
      }
      const avg = durations.reduce((a, b) => a + b, 0) / durations.length;
      recordBenchmark('addObject', avg);
      expect(avg).toBeLessThan(PERF_THRESHOLDS.addObject);
    });

    it('should update objects quickly', () => {
      objectsMap.set('obj-1', createStickyNote('obj-1'));

      const durations: number[] = [];
      for (let i = 0; i < RUN_COUNT; i++) {
        const start = performance.now();
        const obj = objectsMap.get('obj-1');
        if (obj) {
          objectsMap.set('obj-1', { ...obj, x: obj.x + 1, y: obj.y + 1 });
        }
        const duration = performance.now() - start;
        durations.push(duration);
      }
      const avg = durations.reduce((a, b) => a + b, 0) / durations.length;
      recordBenchmark('updateObject', avg);
      expect(avg).toBeLessThan(PERF_THRESHOLDS.updateObject);
    });

    it('should delete objects quickly', () => {
      const durations: number[] = [];
      for (let i = 0; i < RUN_COUNT; i++) {
        const id = `obj-del-${i}`;
        objectsMap.set(id, createStickyNote(id));

        const start = performance.now();
        objectsMap.delete(id);
        const duration = performance.now() - start;
        durations.push(duration);
      }
      const avg = durations.reduce((a, b) => a + b, 0) / durations.length;
      recordBenchmark('deleteObject', avg);
      expect(avg).toBeLessThan(PERF_THRESHOLDS.deleteObject);
    });

    it('should get all objects quickly', () => {
      // Pre-populate with 100 objects
      for (let i = 0; i < 100; i++) {
        objectsMap.set(`obj-${i}`, createStickyNote(`obj-${i}`));
      }

      const durations: number[] = [];
      for (let i = 0; i < RUN_COUNT; i++) {
        const start = performance.now();
        const objects: BoardObject[] = [];
        objectsMap.forEach((value) => objects.push(value));
        const duration = performance.now() - start;
        durations.push(duration);
      }
      const avg = durations.reduce((a, b) => a + b, 0) / durations.length;
      recordBenchmark('getAllObjects', avg);
      expect(avg).toBeLessThan(PERF_THRESHOLDS.getAllObjects);
    });

    it('should add 100 objects within threshold', () => {
      const start = performance.now();
      for (let i = 0; i < 100; i++) {
        objectsMap.set(`obj-${i}`, createStickyNote(`obj-${i}`));
      }
      const duration = performance.now() - start;
      recordBenchmark('add100Objects', duration);
      expect(duration).toBeLessThan(PERF_THRESHOLDS.add100Objects);
    });

    it('should add 1000 objects within threshold', () => {
      const start = performance.now();
      for (let i = 0; i < 1000; i++) {
        objectsMap.set(`obj-${i}`, createStickyNote(`obj-${i}`));
      }
      const duration = performance.now() - start;
      recordBenchmark('add1000Objects', duration);
      expect(duration).toBeLessThan(PERF_THRESHOLDS.add1000Objects);
    });

    it('should update 100 objects within threshold', () => {
      // Pre-populate
      for (let i = 0; i < 100; i++) {
        objectsMap.set(`obj-${i}`, createStickyNote(`obj-${i}`));
      }

      const start = performance.now();
      for (let i = 0; i < 100; i++) {
        const obj = objectsMap.get(`obj-${i}`);
        if (obj) {
          objectsMap.set(`obj-${i}`, { ...obj, x: obj.x + 10, y: obj.y + 10 });
        }
      }
      const duration = performance.now() - start;
      recordBenchmark('update100Objects', duration);
      expect(duration).toBeLessThan(PERF_THRESHOLDS.update100Objects);
    });
  });

  describe('Undo/Redo Performance', () => {
    it('should undo quickly', () => {
      const undoManager = new Y.UndoManager(objectsMap, { captureTimeout: 1000 });

      // Create some history
      for (let i = 0; i < 10; i++) {
        doc.transact(() => {
          objectsMap.set(`obj-${i}`, createStickyNote(`obj-${i}`));
        }, 'bench');
      }

      const durations: number[] = [];
      for (let i = 0; i < RUN_COUNT; i++) {
        const start = performance.now();
        undoManager.undo();
        const duration = performance.now() - start;
        durations.push(duration);
        // Redo to restore state for next iteration
        undoManager.redo();
      }
      const avg = durations.reduce((a, b) => a + b, 0) / durations.length;
      recordBenchmark('undo', avg);
      expect(avg).toBeLessThan(PERF_THRESHOLDS.undo);

      undoManager.destroy();
    });

    it('should redo quickly', () => {
      const undoManager = new Y.UndoManager(objectsMap, { captureTimeout: 1000 });

      // Create some history
      for (let i = 0; i < 10; i++) {
        doc.transact(() => {
          objectsMap.set(`obj-${i}`, createStickyNote(`obj-${i}`));
        }, 'bench');
      }

      // Undo first
      undoManager.undo();

      const durations: number[] = [];
      for (let i = 0; i < RUN_COUNT; i++) {
        const start = performance.now();
        undoManager.redo();
        const duration = performance.now() - start;
        durations.push(duration);
        // Undo again for next iteration
        undoManager.undo();
      }
      const avg = durations.reduce((a, b) => a + b, 0) / durations.length;
      recordBenchmark('redo', avg);
      expect(avg).toBeLessThan(PERF_THRESHOLDS.redo);

      undoManager.destroy();
    });
  });

  describe('Concurrent Editing Simulation', () => {
    it('should handle concurrent edits from multiple clients', () => {
      const doc1 = new Y.Doc();
      const doc2 = new Y.Doc();
      const objects1 = doc1.getMap<BoardObject>('objects');
      const objects2 = doc2.getMap<BoardObject>('objects');

      // Client 1 creates initial state
      doc1.transact(() => {
        for (let i = 0; i < 50; i++) {
          objects1.set(`obj-${i}`, createStickyNote(`obj-${i}`));
        }
      }, 'client1');

      // Sync to client 2
      const update = Y.encodeStateAsUpdate(doc1);
      Y.applyUpdate(doc2, update);

      // Both clients edit concurrently
      const start = performance.now();
      doc1.transact(() => {
        for (let i = 0; i < 25; i++) {
          const obj = objects1.get(`obj-${i}`);
          if (obj && 'text' in obj) objects1.set(`obj-${i}`, { ...obj, text: `Client 1: ${obj.text}` });
        }
      }, 'client1');

      doc2.transact(() => {
        for (let i = 25; i < 50; i++) {
          const obj = objects2.get(`obj-${i}`);
          if (obj && 'text' in obj) objects2.set(`obj-${i}`, { ...obj, text: `Client 2: ${obj.text}` });
        }
      }, 'client2');

      // Sync both ways
      const update1 = Y.encodeStateAsUpdate(doc1);
      const update2 = Y.encodeStateAsUpdate(doc2);
      Y.applyUpdate(doc1, update2);
      Y.applyUpdate(doc2, update1);

      const duration = performance.now() - start;
      recordBenchmark('syncTwoProviders', duration);
      expect(duration).toBeLessThan(PERF_THRESHOLDS.syncTwoProviders);

      // Verify convergence
      const final1 = objects1.get('obj-0');
      const final2 = objects2.get('obj-0');
      if (final1 && 'text' in final1 && final2 && 'text' in final2) {
        expect(final1.text).toBe(final2.text);
      } else {
        throw new Error('Convergence verification failed');
      }

      doc1.destroy();
      doc2.destroy();
    });
  });

  describe('Memory Usage', () => {
    it('should track document size after many operations', () => {
      // Add 1000 objects
      for (let i = 0; i < 1000; i++) {
        objectsMap.set(`obj-${i}`, createStickyNote(`obj-${i}`));
      }

      // Edit all objects 5 times
      for (let round = 0; round < 5; round++) {
        for (let i = 0; i < 1000; i++) {
          const obj = objectsMap.get(`obj-${i}`);
          if (obj) {
            objectsMap.set(`obj-${i}`, { ...obj, x: obj.x + 1, text: `Edit ${round}` });
          }
        }
      }

      const update = Y.encodeStateAsUpdate(doc);
      const sizeKB = update.length / 1024;

      console.log(`\n📊 Document size after 1000 objects + 5000 edits: ${sizeKB.toFixed(2)} KB`);

      // Should be reasonable (< 500KB for this workload)
      expect(sizeKB).toBeLessThan(500);
    });
  });
});

// Helper function for creating test notes
function createStickyNote(id: string): StickyNote {
  return {
    id,
    type: 'sticky',
    x: 100,
    y: 100,
    w: 200,
    h: 200,
    color: '#FFF9B0',
    zIndex: Date.now(),
    createdBy: 'bench',
    createdAt: Date.now(),
    text: 'Test note',
  };
}