/**
 * React Hook for Board Objects
 * Subscribes to Yjs objects map and returns current objects for React rendering
 */

import { useEffect, useState } from 'react';
import { getBoard } from './doc';
import type { BoardObject } from './types';

/**
 * Hook to get all board objects reactively
 * Returns objects sorted by zIndex
 */
export function useBoardObjects(boardId: string): BoardObject[] {
  const board = getBoard(boardId);
  const [objects, setObjects] = useState<BoardObject[]>(() => board.getAllObjects());

  useEffect(() => {
    const unsubscribe = board.subscribe(setObjects);
    return unsubscribe;
  }, [board]);

  return objects;
}

/**
 * Hook for undo/redo functionality
 */
export function useUndoRedo(boardId: string) {
  const board = getBoard(boardId);

  const undo = () => {
    if (board.canUndo()) {
      board.undo();
    }
  };

  const redo = () => {
    if (board.canRedo()) {
      board.redo();
    }
  };

  return {
    undo,
    redo,
    canUndo: board.canUndo(),
    canRedo: board.canRedo(),
  };
}

/**
 * Hook to get a specific object by ID
 */
export function useBoardObject(boardId: string, id: string | undefined): BoardObject | undefined {
  const objects = useBoardObjects(boardId);
  return objects.find((obj) => obj.id === id);
}
