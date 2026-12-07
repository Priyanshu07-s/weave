/**
 * Unit Tests for Board Manager (per-board Y.Doc instances)
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import * as Y from 'yjs';
import { getBoard } from '../doc';
import type { StickyNote } from '../types';

describe('Board Manager', () => {
  beforeEach(() => {
    // Clear all boards - we can't access the internal map directly,
    // so we'll just use unique board IDs for each test
  });

  describe('getBoard', () => {
    it('should create a new board instance', () => {
      const board = getBoard('test-board-1');
      expect(board).toBeDefined();
      expect(board.doc).toBeInstanceOf(Y.Doc);
    });

    it('should return the same instance for the same boardId', () => {
      const board1 = getBoard('test-board-2');
      const board2 = getBoard('test-board-2');
      expect(board1).toBe(board2);
    });

    it('should create separate instances for different boardIds', () => {
      const board1 = getBoard('test-board-3');
      const board2 = getBoard('test-board-4');
      expect(board1).not.toBe(board2);
      expect(board1.doc).not.toBe(board2.doc);
    });

    it('should have objects and meta maps', () => {
      const board = getBoard('test-board-5');
      expect(board.objectsMap).toBeInstanceOf(Y.Map);
      expect(board.metaMap).toBeInstanceOf(Y.Map);
    });
  });

  describe('addObject', () => {
    it('should add an object to the board', () => {
      const board = getBoard('test-add-1');
      const id = board.addObject({
        type: 'sticky',
        x: 100,
        y: 100,
        w: 200,
        h: 200,
        color: '#FFF9B0',
        zIndex: 1,
        createdBy: 'user1',
        text: 'Hello',
      });

      expect(id).toBeDefined();
      expect(board.objectsMap.size).toBe(1);
      expect(board.objectsMap.has(id)).toBe(true);
    });

    it('should add object within a transaction', () => {
      const board = getBoard('test-add-2');
      let transactionCount = 0;
      board.doc.on('beforeTransaction', () => transactionCount++);

      board.addObject({
        type: 'sticky',
        x: 100,
        y: 100,
        w: 200,
        h: 200,
        color: '#FFF9B0',
        zIndex: 1,
        createdBy: 'user1',
        text: 'Hello',
      });

      // Should be within a single transaction
      expect(transactionCount).toBeGreaterThan(0);
    });

    it('should isolate objects per board', () => {
      const board1 = getBoard('test-isolate-1');
      const board2 = getBoard('test-isolate-2');

      board1.addObject({
        type: 'sticky',
        x: 0,
        y: 0,
        w: 100,
        h: 100,
        color: '#FFF9B0',
        zIndex: 1,
        createdBy: 'user1',
        text: 'Board 1',
      });

      board2.addObject({
        type: 'sticky',
        x: 0,
        y: 0,
        w: 100,
        h: 100,
        color: '#FFF9B0',
        zIndex: 1,
        createdBy: 'user1',
        text: 'Board 2',
      });

      expect(board1.objectsMap.size).toBe(1);
      expect(board2.objectsMap.size).toBe(1);

      const objects1 = board1.getAllObjects();
      const objects2 = board2.getAllObjects();

      expect(objects1.length).toBe(1);
      expect(objects2.length).toBe(1);
      expect((objects1[0] as StickyNote).text).toBe('Board 1');
      expect((objects2[0] as StickyNote).text).toBe('Board 2');
    });
  });

  describe('updateObject', () => {
    it('should update an existing object', () => {
      const board = getBoard('test-update-1');
      const id = board.addObject({
        type: 'sticky',
        x: 100,
        y: 100,
        w: 200,
        h: 200,
        color: '#FFF9B0',
        zIndex: 1,
        createdBy: 'user1',
        text: 'Original',
      });

      const result = board.updateObject(id, { text: 'Updated', x: 150 });
      expect(result).toBe(true);

      const objects = board.getAllObjects();
      const obj = objects.find(o => o.id === id) as StickyNote;
      expect(obj.text).toBe('Updated');
      expect(obj.x).toBe(150);
      expect(obj.y).toBe(100); // unchanged
    });

    it('should return false for non-existent object', () => {
      const board = getBoard('test-update-2');
      const result = board.updateObject('non-existent', { text: 'Test' });
      expect(result).toBe(false);
    });
  });

  describe('deleteObject', () => {
    it('should delete an existing object', () => {
      const board = getBoard('test-delete-1');
      const id = board.addObject({
        type: 'sticky',
        x: 100,
        y: 100,
        w: 200,
        h: 200,
        color: '#FFF9B0',
        zIndex: 1,
        createdBy: 'user1',
        text: 'To delete',
      });

      const result = board.deleteObject(id);
      expect(result).toBe(true);

      expect(board.objectsMap.has(id)).toBe(false);
      expect(board.objectsMap.size).toBe(0);
    });

    it('should return false for non-existent object', () => {
      const board = getBoard('test-delete-2');
      const result = board.deleteObject('non-existent');
      expect(result).toBe(false);
    });
  });

  describe('getAllObjects', () => {
    it('should return all objects sorted by zIndex', () => {
      const board = getBoard('test-getall-1');

      board.addObject({
        type: 'sticky',
        x: 0,
        y: 0,
        w: 100,
        h: 100,
        color: '#FFF9B0',
        zIndex: 3,
        createdBy: 'user1',
        text: 'Third',
      });

      board.addObject({
        type: 'sticky',
        x: 0,
        y: 0,
        w: 100,
        h: 100,
        color: '#FFF9B0',
        zIndex: 1,
        createdBy: 'user1',
        text: 'First',
      });

      board.addObject({
        type: 'sticky',
        x: 0,
        y: 0,
        w: 100,
        h: 100,
        color: '#FFF9B0',
        zIndex: 2,
        createdBy: 'user1',
        text: 'Second',
      });

      const objects = board.getAllObjects();
      expect(objects.length).toBe(3);
      expect((objects[0] as StickyNote).text).toBe('First');
      expect((objects[1] as StickyNote).text).toBe('Second');
      expect((objects[2] as StickyNote).text).toBe('Third');
    });

    it('should return empty array when no objects', () => {
      const board = getBoard('test-getall-2');
      const objects = board.getAllObjects();
      expect(objects).toEqual([]);
    });
  });

  describe('subscribe', () => {
    it('should call callback with initial objects', () => {
      const board = getBoard('test-sub-1');
      const callback = vi.fn();
      const unsubscribe = board.subscribe(callback);

      expect(callback).toHaveBeenCalledWith([]);

      unsubscribe();
    });

    it('should call callback when objects change', () => {
      const board = getBoard('test-sub-2');
      const callback = vi.fn();
      const unsubscribe = board.subscribe(callback);

      callback.mockClear();

      board.addObject({
        type: 'sticky',
        x: 0,
        y: 0,
        w: 100,
        h: 100,
        color: '#FFF9B0',
        zIndex: 1,
        createdBy: 'user1',
        text: 'New',
      });

      expect(callback).toHaveBeenCalled();
      const lastCall = callback.mock.calls[callback.mock.calls.length - 1][0];
      expect(lastCall.length).toBe(1);

      unsubscribe();
    });

    it('should stop calling callback after unsubscribe', () => {
      const board = getBoard('test-sub-3');
      const callback = vi.fn();
      const unsubscribe = board.subscribe(callback);

      callback.mockClear();
      unsubscribe();

      board.addObject({
        type: 'sticky',
        x: 0,
        y: 0,
        w: 100,
        h: 100,
        color: '#FFF9B0',
        zIndex: 1,
        createdBy: 'user1',
        text: 'After unsubscribe',
      });

      expect(callback).not.toHaveBeenCalled();
    });

    it('should not affect other boards', () => {
      const board1 = getBoard('test-sub-iso-1');
      const board2 = getBoard('test-sub-iso-2');
      const callback1 = vi.fn();
      const callback2 = vi.fn();

      board1.subscribe(callback1);
      board2.subscribe(callback2);

      callback1.mockClear();
      callback2.mockClear();

      board1.addObject({
        type: 'sticky',
        x: 0,
        y: 0,
        w: 100,
        h: 100,
        color: '#FFF9B0',
        zIndex: 1,
        createdBy: 'user1',
        text: 'Board 1',
      });

      expect(callback1).toHaveBeenCalled();
      expect(callback2).not.toHaveBeenCalled();
    });
  });

  describe('UndoManager isolation', () => {
    it('should have separate undo managers per board', () => {
      const board1 = getBoard('test-undo-1');
      const board2 = getBoard('test-undo-2');

      expect(board1.undoManager).not.toBe(board2.undoManager);

      // Add object to board1
      board1.addObject({
        type: 'sticky',
        x: 0,
        y: 0,
        w: 100,
        h: 100,
        color: '#FFF9B0',
        zIndex: 1,
        createdBy: 'user1',
        text: 'Board 1',
      });

      // Undo on board1 should work
      expect(board1.undoManager.canUndo()).toBe(true);
      board1.undoManager.undo();
      expect(board1.objectsMap.size).toBe(0);

      // board2 should not be affected
      expect(board2.undoManager.canUndo()).toBe(false);
    });
  });

  describe('resize gesture', () => {
    it('should resize an object (simulating drag-resize gesture)', () => {
      const board = getBoard('test-resize-1');
      const id = board.addObject({
        type: 'sticky',
        x: 100,
        y: 100,
        w: 200,
        h: 200,
        color: '#FFF9B0',
        zIndex: 1,
        createdBy: 'user1',
        text: 'Resize me',
      });

      // Simulate beginGesture
      board.beginGesture();

      // Multiple intermediate resize updates (like during drag)
      board.updateDuringGesture(id, { w: 250, h: 250 });
      board.updateDuringGesture(id, { w: 300, h: 300 });
      board.updateDuringGesture(id, { w: 350, h: 350 });

      // End gesture - all updates applied in single transaction
      board.endGesture();

      const obj = board.getAllObjects().find(o => o.id === id);
      expect(obj).toBeDefined();
      expect(obj!.w).toBe(350);
      expect(obj!.h).toBe(350);
    });

    it('should create single undo step for resize gesture', async () => {
      const board = getBoard('test-resize-undo-1');
      const id = board.addObject({
        type: 'sticky',
        x: 100,
        y: 100,
        w: 200,
        h: 200,
        color: '#FFF9B0',
        zIndex: 1,
        createdBy: 'user1',
        text: 'Resize me',
      });

      // Wait for creation to be captured (captureTimeout = 500ms)
      await new Promise(r => setTimeout(r, 600));

      // Simulate resize gesture with multiple updates
      board.beginGesture();
      board.updateDuringGesture(id, { w: 250, h: 250 });
      board.updateDuringGesture(id, { w: 300, h: 300 });
      board.updateDuringGesture(id, { w: 350, h: 350 });
      board.endGesture();

      // Wait for gesture to be captured
      await new Promise(r => setTimeout(r, 600));

      // Undo should revert to original size in ONE step
      expect(board.undoManager.canUndo()).toBe(true);
      board.undoManager.undo();

      const obj = board.getAllObjects().find(o => o.id === id);
      expect(obj).toBeDefined();
      expect(obj!.w).toBe(200);
      expect(obj!.h).toBe(200);
    });

    it('should handle resize from different corners', () => {
      const board = getBoard('test-resize-corner-1');
      const id = board.addObject({
        type: 'rectangle',
        x: 100,
        y: 100,
        w: 200,
        h: 200,
        color: '#1F9A83',
        zIndex: 1,
        createdBy: 'user1',
        strokeWidth: 2,
        fill: 'transparent',
      });

      // Simulate top-left corner resize (nw) - changes x, y, w, h
      board.beginGesture();
      board.updateDuringGesture(id, { x: 80, y: 80, w: 220, h: 220 });
      board.updateDuringGesture(id, { x: 50, y: 50, w: 250, h: 250 });
      board.endGesture();

      const obj = board.getAllObjects().find(o => o.id === id);
      expect(obj!.x).toBe(50);
      expect(obj!.y).toBe(50);
      expect(obj!.w).toBe(250);
      expect(obj!.h).toBe(250);
    });
  });

  describe('duplicate', () => {
    it('should duplicate an object with offset position', () => {
      const board = getBoard('test-duplicate-1');
      const id = board.addObject({
        type: 'sticky',
        x: 100,
        y: 100,
        w: 200,
        h: 200,
        color: '#FFF9B0',
        zIndex: 5,
        createdBy: 'user1',
        text: 'Original',
      });

      const obj = board.getAllObjects().find(o => o.id === id)! as import('../types').StickyNote;

      // Duplicate (simulating Ctrl+D)
      const newId = board.addObject({
        ...obj,
        x: obj.x + 20,
        y: obj.y + 20,
        zIndex: Date.now(), // New zIndex on top
        createdBy: 'local-user',
      } as import('../types').BoardObjectInput);

      const objects = board.getAllObjects();
      expect(objects.length).toBe(2);

      const original = objects.find(o => o.id === id)! as import('../types').StickyNote;
      const duplicate = objects.find(o => o.id === newId)! as import('../types').StickyNote;

      expect(duplicate.x).toBe(original.x + 20);
      expect(duplicate.y).toBe(original.y + 20);
      expect(duplicate.text).toBe(original.text);
      expect(duplicate.id).not.toBe(original.id);
      expect(duplicate.zIndex).toBeGreaterThan(original.zIndex);
    });

    it('should create separate undo step for duplicate', async () => {
      const board = getBoard('test-duplicate-undo-1');
      const id = board.addObject({
        type: 'sticky',
        x: 100,
        y: 100,
        w: 200,
        h: 200,
        color: '#FFF9B0',
        zIndex: 5,
        createdBy: 'user1',
        text: 'Original',
      });

      // Wait for creation to be captured
      await new Promise(r => setTimeout(r, 600));

      const obj = board.getAllObjects().find(o => o.id === id)! as import('../types').StickyNote;
      board.addObject({
        ...obj,
        x: obj.x + 20,
        y: obj.y + 20,
        zIndex: Date.now(),
        createdBy: 'local-user',
      } as import('../types').BoardObjectInput);

      // Wait for duplicate to be captured
      await new Promise(r => setTimeout(r, 600));

      expect(board.objectsMap.size).toBe(2);
      expect(board.undoManager.canUndo()).toBe(true);

      // Undo duplicate
      board.undoManager.undo();
      expect(board.objectsMap.size).toBe(1);

      // Undo original creation
      board.undoManager.undo();
      expect(board.objectsMap.size).toBe(0);
    });
  });

  describe('z-order operations', () => {
    it('should bring object to front', () => {
      const board = getBoard('test-zorder-1');

      const id1 = board.addObject({
        type: 'sticky', x: 0, y: 0, w: 100, h: 100, color: '#FFF9B0', zIndex: 1, createdBy: 'u1', text: '1',
      });
      board.addObject({
        type: 'sticky', x: 0, y: 0, w: 100, h: 100, color: '#FFF9B0', zIndex: 2, createdBy: 'u1', text: '2',
      });
      board.addObject({
        type: 'sticky', x: 0, y: 0, w: 100, h: 100, color: '#FFF9B0', zIndex: 3, createdBy: 'u1', text: '3',
      });

      // Bring id1 to front (simulating Ctrl+Shift+])
      const maxZ = Math.max(...board.getAllObjects().map(o => o.zIndex));
      board.updateObject(id1, { zIndex: maxZ + 1 });

      const objects = board.getAllObjects();
      expect(objects[2].id).toBe(id1); // Last = topmost
      expect(objects[2].zIndex).toBe(4);
    });

    it('should send object to back', () => {
      const board = getBoard('test-zorder-2');

      board.addObject({
        type: 'sticky', x: 0, y: 0, w: 100, h: 100, color: '#FFF9B0', zIndex: 1, createdBy: 'u1', text: '1',
      });
      board.addObject({
        type: 'sticky', x: 0, y: 0, w: 100, h: 100, color: '#FFF9B0', zIndex: 2, createdBy: 'u1', text: '2',
      });
      const id3 = board.addObject({
        type: 'sticky', x: 0, y: 0, w: 100, h: 100, color: '#FFF9B0', zIndex: 3, createdBy: 'u1', text: '3',
      });

      // Send id3 to back (simulating Ctrl+Shift+[)
      const minZ = Math.min(...board.getAllObjects().map(o => o.zIndex));
      board.updateObject(id3, { zIndex: minZ - 1 });

      const objects = board.getAllObjects();
      expect(objects[0].id).toBe(id3); // First = bottommost
      expect(objects[0].zIndex).toBe(0);
    });

    it('should create undo step for z-order changes', async () => {
      const board = getBoard('test-zorder-undo-1');

      const id1 = board.addObject({
        type: 'sticky', x: 0, y: 0, w: 100, h: 100, color: '#FFF9B0', zIndex: 1, createdBy: 'u1', text: '1',
      });
      const id2 = board.addObject({
        type: 'sticky', x: 0, y: 0, w: 100, h: 100, color: '#FFF9B0', zIndex: 2, createdBy: 'u1', text: '2',
      });

      // Wait for creation to be captured
      await new Promise(r => setTimeout(r, 600));

      // Bring id1 to front
      const maxZ = Math.max(...board.getAllObjects().map(o => o.zIndex));
      board.updateObject(id1, { zIndex: maxZ + 1 });

      // Wait for update to be captured
      await new Promise(r => setTimeout(r, 600));

      expect(board.undoManager.canUndo()).toBe(true);
      board.undoManager.undo();

      const objects = board.getAllObjects();
      expect(objects[0].id).toBe(id1); // Back to original order
      expect(objects[1].id).toBe(id2);
      expect(objects[0].zIndex).toBe(1);
      expect(objects[1].zIndex).toBe(2);
    });
  });

  describe('undo/redo', () => {
    it('should undo and redo object creation', () => {
      const board = getBoard('test-undo-redo-1');

      board.addObject({
        type: 'sticky', x: 100, y: 100, w: 200, h: 200, color: '#FFF9B0', zIndex: 1, createdBy: 'u1', text: 'Test',
      });

      expect(board.objectsMap.size).toBe(1);
      expect(board.undoManager.canUndo()).toBe(true);
      expect(board.undoManager.canRedo()).toBe(false);

      board.undoManager.undo();
      expect(board.objectsMap.size).toBe(0);
      expect(board.undoManager.canUndo()).toBe(false);
      expect(board.undoManager.canRedo()).toBe(true);

      board.undoManager.redo();
      expect(board.objectsMap.size).toBe(1);
      expect(board.undoManager.canUndo()).toBe(true);
      expect(board.undoManager.canRedo()).toBe(false);
    });

    it('should undo and redo object updates', async () => {
      const board = getBoard('test-undo-redo-2');
      const id = board.addObject({
        type: 'sticky', x: 100, y: 100, w: 200, h: 200, color: '#FFF9B0', zIndex: 1, createdBy: 'u1', text: 'Original',
      });

      // Wait for creation to be captured
      await new Promise(r => setTimeout(r, 600));

      board.updateObject(id, { text: 'Updated', x: 150 });

      // Wait for update to be captured
      await new Promise(r => setTimeout(r, 600));

      expect(board.undoManager.canUndo()).toBe(true);

      board.undoManager.undo();
      const obj = board.getAllObjects().find(o => o.id === id)! as import('../types').StickyNote;
      expect(obj.text).toBe('Original');
      expect(obj.x).toBe(100);

      board.undoManager.redo();
      const obj2 = board.getAllObjects().find(o => o.id === id)! as import('../types').StickyNote;
      expect(obj2.text).toBe('Updated');
      expect(obj2.x).toBe(150);
    });

    it('should undo and redo object deletion', async () => {
      const board = getBoard('test-undo-redo-3');
      const id = board.addObject({
        type: 'sticky', x: 100, y: 100, w: 200, h: 200, color: '#FFF9B0', zIndex: 1, createdBy: 'u1', text: 'To delete',
      });

      // Wait for creation to be captured
      await new Promise(r => setTimeout(r, 600));

      board.deleteObject(id);

      // Wait for deletion to be captured
      await new Promise(r => setTimeout(r, 600));

      expect(board.objectsMap.size).toBe(0);
      expect(board.undoManager.canUndo()).toBe(true);

      board.undoManager.undo();
      expect(board.objectsMap.size).toBe(1);
      expect(board.objectsMap.has(id)).toBe(true);

      board.undoManager.redo();
      expect(board.objectsMap.size).toBe(0);
    });

    it('should clear redo stack on new action after undo', async () => {
      const board = getBoard('test-undo-redo-4');
      const id = board.addObject({
        type: 'sticky', x: 100, y: 100, w: 200, h: 200, color: '#FFF9B0', zIndex: 1, createdBy: 'u1', text: 'Test',
      });

      // Wait for creation to be captured
      await new Promise(r => setTimeout(r, 600));

      board.updateObject(id, { text: 'Step 1' });

      // Wait for update to be captured
      await new Promise(r => setTimeout(r, 600));

      board.updateObject(id, { text: 'Step 2' });

      // Wait for update to be captured
      await new Promise(r => setTimeout(r, 600));

      board.undoManager.undo(); // Back to 'Step 1'
      board.undoManager.undo(); // Back to 'Original'

      // New action should clear redo stack
      board.updateObject(id, { text: 'New Branch' });

      expect(board.undoManager.canUndo()).toBe(true);
      expect(board.undoManager.canRedo()).toBe(false);

      // Cannot redo to 'Step 2' anymore
      const obj = board.getAllObjects().find(o => o.id === id)! as import('../types').StickyNote;
      expect(obj.text).toBe('New Branch');
    });
  });
});