/**
 * Board Manager
 * Manages Yjs document instances for specific boards.
 * Objects are stored as nested Y.Maps to enable field-level concurrent editing.
 */

import * as Y from 'yjs';
import type { BoardObject, BoardObjectInput } from './types';

// Map of boardId to Board instance
const boards = new Map<string, Board>();

export class Board {
  doc: Y.Doc;
  objectsMap: Y.Map<Y.Map<any>>; // Map of objectId -> Y.Map (nested map for each object)
  metaMap: Y.Map<any>;
  undoManager: Y.UndoManager;
  clientId: string;
  // Gesture batching: collect updates during drag/resize, apply in single transaction
  private gestureUpdates: Map<string, Partial<BoardObject>> | null = null;

  constructor(_boardId: string) {
    this.doc = new Y.Doc();
    // objectsMap stores Y.Map for each object (field-level CRDT)
    this.objectsMap = this.doc.getMap<Y.Map<any>>('objects');
    this.metaMap = this.doc.getMap('meta');

    // Generate a unique client ID for this browser session
    this.clientId = `client-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;

    // Configure UndoManager to track only local changes on the entire document
    // We use the clientId as the origin for local transactions
    // Remote changes from Hocuspocus will have a different origin (or null)
    // Tracking the whole doc captures nested Y.Map field changes too
    this.undoManager = new Y.UndoManager(this.doc, {
      trackedOrigins: new Set([this.clientId]),
      captureTimeout: 500,
    });
  }

  generateId(): string {
    return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
  }

  // Helper to run a transaction with our client ID as origin
  transactLocal(fn: () => void): void {
    this.doc.transact(fn, this.clientId);
  }

  // Begin a gesture (drag/resize) - start collecting updates
  beginGesture(): void {
    this.gestureUpdates = new Map();
  }

  // Update an object during a gesture - collect changes without committing
  updateDuringGesture(id: string, updates: Partial<BoardObject>): boolean {
    if (!this.gestureUpdates) return false;

    const existing = this.gestureUpdates.get(id) || {};
    this.gestureUpdates.set(id, { ...existing, ...updates });
    return true;
  }

  // End a gesture - apply all collected updates in a single transaction
  endGesture(): void {
    if (!this.gestureUpdates || this.gestureUpdates.size === 0) {
      this.gestureUpdates = null;
      return;
    }

    this.transactLocal(() => {
      this.gestureUpdates!.forEach((updates, id) => {
        const objMap = this.objectsMap.get(id);
        if (objMap) {
          Object.entries(updates).forEach(([key, value]) => {
            objMap.set(key, value);
          });
        }
      });
    });

    this.gestureUpdates = null;
  }

  // Convert nested Y.Map to BoardObject
  private mapToObject(id: string, objMap: Y.Map<any>): BoardObject {
    const obj: Record<string, any> = { id };
    objMap.forEach((value, key) => {
      obj[key] = value;
    });
    return obj as BoardObject;
  }

  addObject(object: BoardObjectInput): string {
    const id = this.generateId();
    const newObject: BoardObject = {
      ...object,
      id,
      createdAt: Date.now(),
    } as BoardObject;

    this.transactLocal(() => {
      const objMap = new Y.Map();
      Object.entries(newObject).forEach(([key, value]) => {
        objMap.set(key, value);
      });
      this.objectsMap.set(id, objMap);
    });

    return id;
  }

  updateObject(id: string, updates: Partial<BoardObject>): boolean {
    const objMap = this.objectsMap.get(id);
    if (!objMap) return false;

    this.transactLocal(() => {
      Object.entries(updates).forEach(([key, value]) => {
        objMap.set(key, value);
      });
    });
    return true;
  }

  deleteObject(id: string): boolean {
    const existing = this.objectsMap.get(id);
    if (!existing) return false;

    this.transactLocal(() => {
      this.objectsMap.delete(id);
    });
    return true;
  }

  getAllObjects(): BoardObject[] {
    const objects: BoardObject[] = [];
    this.objectsMap.forEach((objMap, id) => {
      objects.push(this.mapToObject(id, objMap));
    });
    return objects.sort((a, b) => a.zIndex - b.zIndex || a.id.localeCompare(b.id));
  }

  subscribe(callback: (objects: BoardObject[]) => void): () => void {
    const handler = () => {
      callback(this.getAllObjects());
    };
    this.objectsMap.observeDeep(handler);
    callback(this.getAllObjects()); // Initial call
    return () => this.objectsMap.unobserveDeep(handler);
  }

  // Finalize current undo capture group so discrete actions (e.g. AI Accept) stay separate
  stopCapturing(): void {
    this.undoManager.stopCapturing();
  }

  // Expose undo/redo methods
  undo(): void {
    this.undoManager.undo();
  }

  redo(): void {
    this.undoManager.redo();
  }

  canUndo(): boolean {
    return this.undoManager.undoStack.length > 0;
  }

  canRedo(): boolean {
    return this.undoManager.redoStack.length > 0;
  }

  // Expose doc for direct access in AI operations
  getDoc(): Y.Doc {
    return this.doc;
  }

  // Expose objectsMap for direct access in AI operations
  getObjectsMap(): Y.Map<Y.Map<any>> {
    return this.objectsMap;
  }
}

/**
 * Get or create a Board instance
 */
export function getBoard(boardId: string): Board {
  if (!boards.has(boardId)) {
    boards.set(boardId, new Board(boardId));
  }
  return boards.get(boardId)!;
}
