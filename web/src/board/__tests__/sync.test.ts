/**
 * Sync Tests for Yjs CRDT
 * Tests that two Y.Docs exchange updates and converge after concurrent edits
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as Y from 'yjs';
import type { BoardObject, StickyNote } from '../types';

describe('Yjs CRDT Sync', () => {
  let doc1: Y.Doc;
  let doc2: Y.Doc;
  let objects1: Y.Map<BoardObject>;
  let objects2: Y.Map<BoardObject>;

  beforeEach(() => {
    doc1 = new Y.Doc();
    doc2 = new Y.Doc();
    objects1 = doc1.getMap<BoardObject>('objects');
    objects2 = doc2.getMap<BoardObject>('objects');
  });

  afterEach(() => {
    doc1.destroy();
    doc2.destroy();
  });

  // Helper to sync docs
  const syncDocs = (from: Y.Doc, to: Y.Doc) => {
    const update = Y.encodeStateAsUpdate(from);
    Y.applyUpdate(to, update);
  };

  // Helper to get all objects
  const getAllObjects = (map: Y.Map<BoardObject>): BoardObject[] => {
    const objects: BoardObject[] = [];
    map.forEach((value) => objects.push(value));
    return objects.sort((a, b) => a.zIndex - b.zIndex);
  };

  // Helper to create a sticky note object
  const createStickyNote = (overrides: Partial<StickyNote> = {}): StickyNote => ({
    id: `obj-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
    type: 'sticky',
    x: 100,
    y: 100,
    w: 200,
    h: 200,
    color: '#FFF9B0',
    zIndex: 1,
    createdAt: Date.now(),
    createdBy: 'client-1',
    text: '',
    ...overrides,
  });

  it('should converge after concurrent edits to different objects', () => {
    // Add object A to doc1
    const objA = createStickyNote({
      id: 'obj-a',
      createdBy: 'client-1',
      text: 'Original A',
    });

    doc1.transact(() => {
      objects1.set('obj-a', objA);
    }, 'client-1');

    // Sync doc1 to doc2
    syncDocs(doc1, doc2);

    // Both docs have the object
    expect(getAllObjects(objects1)).toHaveLength(1);
    expect(getAllObjects(objects2)).toHaveLength(1);

    // Concurrent edits: doc1 edits obj A, doc2 adds obj B
    doc1.transact(() => {
      const obj = objects1.get('obj-a') as StickyNote | undefined;
      if (obj) {
        objects1.set('obj-a', { ...obj, text: 'Edited by client-1' });
      }
    }, 'client-1');

    doc2.transact(() => {
      const objB = createStickyNote({
        id: 'obj-b',
        x: 300,
        y: 300,
        color: '#A0D2EB',
        zIndex: 2,
        createdBy: 'client-2',
        text: 'New B',
      });
      objects2.set('obj-b', objB);
    }, 'client-2');

    // Sync both ways
    syncDocs(doc1, doc2);
    syncDocs(doc2, doc1);

    // Both docs should have both objects with correct content
    const objs1 = getAllObjects(objects1);
    const objs2 = getAllObjects(objects2);

    expect(objs1).toHaveLength(2);
    expect(objs2).toHaveLength(2);

    const a1 = objs1.find(o => o.id === 'obj-a') as StickyNote | undefined;
    const b1 = objs1.find(o => o.id === 'obj-b') as StickyNote | undefined;
    const a2 = objs2.find(o => o.id === 'obj-a') as StickyNote | undefined;
    const b2 = objs2.find(o => o.id === 'obj-b') as StickyNote | undefined;

    expect(a1?.text).toBe('Edited by client-1');
    expect(a2?.text).toBe('Edited by client-1');
    expect(b1?.text).toBe('New B');
    expect(b2?.text).toBe('New B');
  });

  it('should converge after concurrent edits to the same object', () => {
    // Add object to doc1
    const obj = createStickyNote({
      id: 'obj-shared',
      createdBy: 'client-1',
      text: 'Original',
    });

    doc1.transact(() => {
      objects1.set('obj-shared', obj);
    }, 'client-1');

    // Sync to doc2
    syncDocs(doc1, doc2);

    // Concurrent edits: both clients edit the same object's text
    doc1.transact(() => {
      const o = objects1.get('obj-shared') as StickyNote | undefined;
      if (o) {
        objects1.set('obj-shared', { ...o, text: 'Edited by client-1' });
      }
    }, 'client-1');

    doc2.transact(() => {
      const o = objects2.get('obj-shared') as StickyNote | undefined;
      if (o) {
        objects2.set('obj-shared', { ...o, text: 'Edited by client-2' });
      }
    }, 'client-2');

    // Sync both ways
    syncDocs(doc1, doc2);
    syncDocs(doc2, doc1);

    // Both docs should converge to the same state
    // Yjs uses last-write-wins for Map keys, so the final value depends on timing
    // But both docs should have the SAME value
    const o1 = objects1.get('obj-shared') as StickyNote | undefined;
    const o2 = objects2.get('obj-shared') as StickyNote | undefined;

    expect(o1?.text).toBe(o2?.text);
    expect(['Edited by client-1', 'Edited by client-2']).toContain(o1?.text);
  });

  it('should converge when client A deletes a note while client B edits a field of that same note', () => {
    // Add object to doc1
    const obj = createStickyNote({
      id: 'obj-delete-edit',
      createdBy: 'client-1',
      text: 'Original Text',
    });

    doc1.transact(() => {
      objects1.set('obj-delete-edit', obj);
    }, 'client-1');

    // Sync to doc2
    syncDocs(doc1, doc2);

    // Concurrent: client A deletes the note, client B edits the text field
    doc1.transact(() => {
      objects1.delete('obj-delete-edit');
    }, 'client-1');

    doc2.transact(() => {
      const o = objects2.get('obj-delete-edit') as StickyNote | undefined;
      if (o) {
        objects2.set('obj-delete-edit', { ...o, text: 'Edited by Client B' });
      }
    }, 'client-2');

    // Sync both ways
    syncDocs(doc1, doc2);
    syncDocs(doc2, doc1);

    // Both docs should converge to the same state
    const has1 = objects1.has('obj-delete-edit');
    const has2 = objects2.has('obj-delete-edit');

    expect(has1).toBe(has2);

    // Note: In Yjs Y.Map, concurrent delete + set on same key results in
    // the SET winning (last-write-wins per key). The deleted key is resurrected
    // with the edited values. This is Yjs's designed behavior for Y.Map.
    // If "delete wins" semantics are required (PRD C6), application-level logic
    // would need to track deletion intent separately (e.g., a 'deleted' flag).
    if (has1) {
      expect((objects1.get('obj-delete-edit') as StickyNote | undefined)?.text).toBe('Edited by Client B');
      expect((objects2.get('obj-delete-edit') as StickyNote | undefined)?.text).toBe('Edited by Client B');
    }
  });

  it('should converge after multiple rapid syncs', () => {
    // Add initial objects
    const objA = createStickyNote({
      id: 'obj-a',
      createdBy: 'client-1',
      text: 'A',
    });

    const objB = createStickyNote({
      id: 'obj-b',
      x: 300,
      y: 300,
      color: '#A0D2EB',
      zIndex: 2,
      createdBy: 'client-2',
      text: 'B',
    });

    doc1.transact(() => {
      objects1.set('obj-a', objA);
    }, 'client-1');

    doc2.transact(() => {
      objects2.set('obj-b', objB);
    }, 'client-2');

    // Multiple rapid syncs
    for (let i = 0; i < 5; i++) {
      syncDocs(doc1, doc2);
      syncDocs(doc2, doc1);
    }

    // Both should have both objects
    expect(getAllObjects(objects1)).toHaveLength(2);
    expect(getAllObjects(objects2)).toHaveLength(2);
  });

  it('should handle position updates converging', () => {
    const obj = createStickyNote({
      id: 'obj-move',
      createdBy: 'client-1',
      text: 'Movable',
    });

    doc1.transact(() => {
      objects1.set('obj-move', obj);
    }, 'client-1');

    syncDocs(doc1, doc2);

    // Concurrent position updates
    doc1.transact(() => {
      const o = objects1.get('obj-move') as StickyNote | undefined;
      if (o) {
        objects1.set('obj-move', { ...o, x: 500, y: 500 });
      }
    }, 'client-1');

    doc2.transact(() => {
      const o = objects2.get('obj-move') as StickyNote | undefined;
      if (o) {
        objects2.set('obj-move', { ...o, x: 600, y: 600 });
      }
    }, 'client-2');

    syncDocs(doc1, doc2);
    syncDocs(doc2, doc1);

    // Both should converge to same position
    const p1 = objects1.get('obj-move') as StickyNote | undefined;
    const p2 = objects2.get('obj-move') as StickyNote | undefined;

    expect(p1?.x).toBe(p2?.x);
    expect(p1?.y).toBe(p2?.y);
  });

  it('should handle zIndex updates converging', () => {
    const objA = createStickyNote({
      id: 'obj-a',
      createdBy: 'client-1',
      text: 'A',
    });

    const objB = createStickyNote({
      id: 'obj-b',
      x: 300,
      y: 300,
      color: '#A0D2EB',
      zIndex: 2,
      createdBy: 'client-2',
      text: 'B',
    });

    doc1.transact(() => {
      objects1.set('obj-a', objA);
      objects1.set('obj-b', objB);
    }, 'client-1');

    syncDocs(doc1, doc2);

    // Both clients try to bring their object to front
    doc1.transact(() => {
      const a = objects1.get('obj-a') as StickyNote | undefined;
      if (a) {
        objects1.set('obj-a', { ...a, zIndex: 10 });
      }
    }, 'client-1');

    doc2.transact(() => {
      const b = objects2.get('obj-b') as StickyNote | undefined;
      if (b) {
        objects2.set('obj-b', { ...b, zIndex: 10 });
      }
    }, 'client-2');

    syncDocs(doc1, doc2);
    syncDocs(doc2, doc1);

    // Both should have same zIndex values
    const a1 = objects1.get('obj-a') as StickyNote | undefined;
    const b1 = objects1.get('obj-b') as StickyNote | undefined;
    const a2 = objects2.get('obj-a') as StickyNote | undefined;
    const b2 = objects2.get('obj-b') as StickyNote | undefined;

    expect(a1?.zIndex).toBe(a2?.zIndex);
    expect(b1?.zIndex).toBe(b2?.zIndex);
  });

  it('should handle color updates converging', () => {
    const obj = createStickyNote({
      id: 'obj-color',
      createdBy: 'client-1',
      text: 'Colorful',
    });

    doc1.transact(() => {
      objects1.set('obj-color', obj);
    }, 'client-1');

    syncDocs(doc1, doc2);

    // Concurrent color changes
    doc1.transact(() => {
      const o = objects1.get('obj-color') as StickyNote | undefined;
      if (o) {
        objects1.set('obj-color', { ...o, color: '#FF6B6B' });
      }
    }, 'client-1');

    doc2.transact(() => {
      const o = objects2.get('obj-color') as StickyNote | undefined;
      if (o) {
        objects2.set('obj-color', { ...o, color: '#1F9A83' });
      }
    }, 'client-2');

    syncDocs(doc1, doc2);
    syncDocs(doc2, doc1);

    // Both should converge to same color
    const c1 = objects1.get('obj-color') as StickyNote | undefined;
    const c2 = objects2.get('obj-color') as StickyNote | undefined;

    expect(c1?.color).toBe(c2?.color);
  });

  it('should handle size updates converging', () => {
    const obj = createStickyNote({
      id: 'obj-size',
      createdBy: 'client-1',
      text: 'Resizable',
    });

    doc1.transact(() => {
      objects1.set('obj-size', obj);
    }, 'client-1');

    syncDocs(doc1, doc2);

    // Concurrent size changes
    doc1.transact(() => {
      const o = objects1.get('obj-size') as StickyNote | undefined;
      if (o) {
        objects1.set('obj-size', { ...o, w: 300, h: 400 });
      }
    }, 'client-1');

    doc2.transact(() => {
      const o = objects2.get('obj-size') as StickyNote | undefined;
      if (o) {
        objects2.set('obj-size', { ...o, w: 500, h: 250 });
      }
    }, 'client-2');

    syncDocs(doc1, doc2);
    syncDocs(doc2, doc1);

    // Both should converge to same size
    const s1 = objects1.get('obj-size') as StickyNote | undefined;
    const s2 = objects2.get('obj-size') as StickyNote | undefined;

    expect(s1?.w).toBe(s2?.w);
    expect(s1?.h).toBe(s2?.h);
  });
});