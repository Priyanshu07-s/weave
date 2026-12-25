/**
 * Component and Board tests for sticky note dragging:
 * - Full pointer drag (pointerdown, pointermove, pointerup) via real Board + Canvas + StickyNoteComponent
 * - Dragging while Sticky Note tool is active does not create a duplicate note on canvas click
 * - Dragging with Alt / Ctrl / Shift held does not duplicate or move the note
 * - Direct Board.beginGesture / updateDuringGesture / endGesture updates x/y in one undo step
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { getBoard } from '../../board/doc';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../../board/provider', () => ({
  connectToServer: vi.fn(),
  getConnectionStatus: vi.fn(() => ({ status: 'connected' })),
  getLastWsClose: vi.fn(() => null),
  getProvider: vi.fn(() => ({ isSynced: true, connect: vi.fn() })),
  onConnectionStatusChange: vi.fn(() => () => {}),
  onLastWsCloseChange: vi.fn(() => () => {}),
  reconnectIfDisconnected: vi.fn(),
  updateCursorPosition: vi.fn(),
  updateSelection: vi.fn(),
  getRemotePresence: vi.fn(() => []),
  onAwarenessChange: vi.fn(() => () => {}),
}));

vi.mock('../../board/offline', () => ({
  initOfflinePersistence: vi.fn(),
  initOnlineDetection: vi.fn(),
  getOfflineState: vi.fn(() => ({ isOnline: true, isSyncing: false, lastSynced: Date.now(), pendingChanges: 0 })),
  onOfflineStateChange: vi.fn(() => () => {}),
  forceSync: vi.fn(),
}));

import { Board } from '../../board/Board';

function createPointerEvent(
  type: string,
  init: {
    clientX?: number;
    clientY?: number;
    button?: number;
    shiftKey?: boolean;
    altKey?: boolean;
    ctrlKey?: boolean;
    pointerId?: number;
  } = {}
): Event {
  const EventCtor =
    typeof window.PointerEvent === 'function' ? window.PointerEvent : window.MouseEvent;
  const event = new EventCtor(type, {
    bubbles: true,
    cancelable: true,
    clientX: init.clientX ?? 0,
    clientY: init.clientY ?? 0,
    button: init.button ?? 0,
    shiftKey: init.shiftKey ?? false,
    altKey: init.altKey ?? false,
    ctrlKey: init.ctrlKey ?? false,
  });
  Object.defineProperty(event, 'pointerId', {
    value: init.pointerId ?? 1,
    configurable: true,
  });
  return event;
}

describe('Sticky note drag reproduction and regression tests', () => {
  let container: HTMLDivElement;
  let root: Root | null = null;
  let boardId: string;

  beforeEach(() => {
    localStorage.setItem('weave-display-name', 'Tester');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200 }));
    boardId = `drag-test-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root!.unmount();
      });
      root = null;
    }
    container.remove();
    vi.unstubAllGlobals();
  });

  function renderBoardApp() {
    root = createRoot(container);
    act(() => {
      root!.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: [`/board/${boardId}`] },
          React.createElement(
            Routes,
            null,
            React.createElement(Route, {
              path: '/board/:boardId',
              element: React.createElement(Board),
            })
          )
        )
      );
    });

    const svg = container.querySelector('svg.canvas') as SVGSVGElement;
    svg.getBoundingClientRect = () => ({
      left: 0,
      top: 0,
      right: 1200,
      bottom: 800,
      width: 1200,
      height: 800,
      x: 0,
      y: 0,
      toJSON: () => {},
    });
    return svg;
  }

  it('moves the same sticky note on pointerdown -> pointermove -> pointerup without creating a duplicate', async () => {
    const board = getBoard(boardId);
    const noteId = board.addObject({
      type: 'sticky',
      x: 100,
      y: 120,
      w: 200,
      h: 200,
      color: '#FFF9B0',
      zIndex: 1,
      createdBy: 'test-user',
      text: 'Drag me',
    });
    board.stopCapturing();

    const svg = renderBoardApp();

    const noteRect = container.querySelector('rect.sticky-note-surface') as SVGRectElement;
    expect(noteRect).not.toBeNull();

    await act(async () => {
      noteRect.dispatchEvent(
        createPointerEvent('pointerdown', { clientX: 150, clientY: 160, button: 0, pointerId: 3 })
      );
      window.dispatchEvent(
        createPointerEvent('pointermove', { clientX: 190, clientY: 200, button: 0, pointerId: 3 })
      );
      window.dispatchEvent(
        createPointerEvent('pointermove', { clientX: 250, clientY: 240, button: 0, pointerId: 3 })
      );
      window.dispatchEvent(
        createPointerEvent('pointermove', { clientX: 310, clientY: 290, button: 0, pointerId: 3 })
      );
      svg.dispatchEvent(
        createPointerEvent('pointerup', { clientX: 310, clientY: 290, button: 0, pointerId: 3 })
      );
      svg.dispatchEvent(
        new MouseEvent('click', { bubbles: true, cancelable: true, clientX: 310, clientY: 290, button: 0 })
      );
    });

    const allObjects = board.getAllObjects();
    expect(allObjects).toHaveLength(1);
    expect(allObjects[0].id).toBe(noteId);
    expect(allObjects[0].x).toBe(260);
    expect(allObjects[0].y).toBe(250);

    const noteGroups = container.querySelectorAll('.sticky-note-group');
    expect(noteGroups).toHaveLength(1);
    expect(container.querySelectorAll(`[data-object-id="${noteId}"]`)).toHaveLength(1);
    expect(noteGroups[0].getAttribute('transform')).toBe('translate(260, 250)');
    expect(container.textContent).toContain('Objects: 1');

    // Single undo restores original coordinates
    await act(async () => {
      board.undo();
    });
    const afterUndo = board.getAllObjects();
    expect(afterUndo).toHaveLength(1);
    expect(afterUndo[0].id).toBe(noteId);
    expect(afterUndo[0].x).toBe(100);
    expect(afterUndo[0].y).toBe(120);
  });

  it('does not leave or create a duplicate note when dragging right after placing a note with Sticky Note tool', async () => {
    const board = getBoard(boardId);
    const svg = renderBoardApp();

    // Activate Sticky Note tool and click canvas to place one sticky note
    const stickyToolBtn = container.querySelector('button[aria-label="Sticky Note"]') as HTMLButtonElement;
    expect(stickyToolBtn).not.toBeNull();

    await act(async () => {
      stickyToolBtn.click();
    });
    await act(async () => {
      svg.dispatchEvent(
        new MouseEvent('click', { bubbles: true, cancelable: true, clientX: 100, clientY: 120, button: 0 })
      );
    });

    expect(board.getAllObjects()).toHaveLength(1);
    const noteId = board.getAllObjects()[0].id;
    board.stopCapturing();

    const noteRect = container.querySelector('rect.sticky-note-surface') as SVGRectElement;
    expect(noteRect).not.toBeNull();

    // Simulate full browser pointer + mouse drag sequence releasing over empty canvas, followed by click on canvas
    await act(async () => {
      noteRect.dispatchEvent(
        createPointerEvent('pointerdown', { clientX: 150, clientY: 160, button: 0, pointerId: 4 })
      );
      noteRect.dispatchEvent(
        new MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: 150, clientY: 160, button: 0 })
      );

      window.dispatchEvent(
        createPointerEvent('pointermove', { clientX: 220, clientY: 210, button: 0, pointerId: 4 })
      );
      window.dispatchEvent(
        new MouseEvent('mousemove', { bubbles: true, cancelable: true, clientX: 220, clientY: 210, button: 0 })
      );
      window.dispatchEvent(
        createPointerEvent('pointermove', { clientX: 350, clientY: 340, button: 0, pointerId: 4 })
      );
      window.dispatchEvent(
        new MouseEvent('mousemove', { bubbles: true, cancelable: true, clientX: 350, clientY: 340, button: 0 })
      );

      svg.dispatchEvent(
        createPointerEvent('pointerup', { clientX: 350, clientY: 340, button: 0, pointerId: 4 })
      );
      svg.dispatchEvent(
        new MouseEvent('mouseup', { bubbles: true, cancelable: true, clientX: 350, clientY: 340, button: 0 })
      );
      svg.dispatchEvent(
        new MouseEvent('click', { bubbles: true, cancelable: true, clientX: 350, clientY: 340, button: 0 })
      );
    });

    const allObjects = board.getAllObjects();
    expect(allObjects).toHaveLength(1);
    expect(allObjects[0].id).toBe(noteId);
    expect(allObjects[0].x).toBe(300);
    expect(allObjects[0].y).toBe(300);

    const noteGroups = container.querySelectorAll('.sticky-note-group');
    expect(noteGroups).toHaveLength(1);
    expect(container.querySelectorAll(`[data-object-id="${noteId}"]`)).toHaveLength(1);
    expect(container.textContent).toContain('Objects: 1');
  });

  it('does not duplicate or move note when Alt, Ctrl, or Shift is held during pointer/mouse drag', async () => {
    const board = getBoard(boardId);
    const noteId = board.addObject({
      type: 'sticky',
      x: 100,
      y: 120,
      w: 200,
      h: 200,
      color: '#FFF9B0',
      zIndex: 1,
      createdBy: 'test-user',
      text: 'Modifier test',
    });

    const svg = renderBoardApp();

    // Also test while Sticky Note tool is active
    const stickyToolBtn = container.querySelector('button[aria-label="Sticky Note"]') as HTMLButtonElement;
    await act(async () => {
      stickyToolBtn.click();
    });

    const modifiers: Array<{ altKey?: boolean; ctrlKey?: boolean; shiftKey?: boolean }> = [
      { altKey: true },
      { ctrlKey: true },
      { shiftKey: true },
    ];

    for (const mod of modifiers) {
      const noteRect = container.querySelector('rect.sticky-note-surface') as SVGRectElement;
      await act(async () => {
        noteRect.dispatchEvent(
          createPointerEvent('pointerdown', { clientX: 150, clientY: 160, button: 0, pointerId: 5, ...mod })
        );
        noteRect.dispatchEvent(
          new MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: 150, clientY: 160, button: 0, ...mod })
        );
        window.dispatchEvent(
          createPointerEvent('pointermove', { clientX: 250, clientY: 260, button: 0, pointerId: 5, ...mod })
        );
        window.dispatchEvent(
          new MouseEvent('mousemove', { bubbles: true, cancelable: true, clientX: 250, clientY: 260, button: 0, ...mod })
        );
        svg.dispatchEvent(
          createPointerEvent('pointerup', { clientX: 250, clientY: 260, button: 0, pointerId: 5, ...mod })
        );
        svg.dispatchEvent(
          new MouseEvent('mouseup', { bubbles: true, cancelable: true, clientX: 250, clientY: 260, button: 0, ...mod })
        );
        svg.dispatchEvent(
          new MouseEvent('click', { bubbles: true, cancelable: true, clientX: 250, clientY: 260, button: 0, ...mod })
        );
      });

      const allObjects = board.getAllObjects();
      expect(allObjects).toHaveLength(1);
      expect(allObjects[0].id).toBe(noteId);
      expect(allObjects[0].x).toBe(100);
      expect(allObjects[0].y).toBe(120);
      expect(container.querySelectorAll('.sticky-note-group')).toHaveLength(1);
      expect(container.querySelectorAll(`[data-object-id="${noteId}"]`)).toHaveLength(1);
    }
  });

  it('updates x/y of the same object in a single undoable step via beginGesture / updateDuringGesture / endGesture', () => {
    const board = getBoard(boardId);
    const noteId = board.addObject({
      type: 'sticky',
      x: 100,
      y: 120,
      w: 200,
      h: 200,
      color: '#FFF9B0',
      zIndex: 1,
      createdBy: 'test-user',
      text: 'Direct gesture',
    });
    board.stopCapturing();

    board.beginGesture();
    board.updateDuringGesture(noteId, { x: 140, y: 150 });
    board.updateDuringGesture(noteId, { x: 210, y: 230 });
    board.updateDuringGesture(noteId, { x: 320, y: 340 });
    board.endGesture();

    const afterGesture = board.getAllObjects();
    expect(afterGesture).toHaveLength(1);
    expect(afterGesture[0].id).toBe(noteId);
    expect(afterGesture[0].x).toBe(320);
    expect(afterGesture[0].y).toBe(340);

    board.undo();
    const afterUndo = board.getAllObjects();
    expect(afterUndo).toHaveLength(1);
    expect(afterUndo[0].id).toBe(noteId);
    expect(afterUndo[0].x).toBe(100);
    expect(afterUndo[0].y).toBe(120);
  });
});
