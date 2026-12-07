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
});