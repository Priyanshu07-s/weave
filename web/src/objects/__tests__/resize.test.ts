/**
 * Component tests for object resize using real Board, Canvas, ResizeHandles,
 * StickyNote, Rectangle, Ellipse, TextObject, and Y.Doc.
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
  });
  Object.defineProperty(event, 'pointerId', {
    value: init.pointerId ?? 7,
    configurable: true,
  });
  return event;
}

describe('Object resize component tests', () => {
  let container: HTMLDivElement;
  let root: Root | null = null;
  let boardId: string;

  beforeEach(() => {
    localStorage.setItem('weave-display-name', 'Tester');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200 }));
    boardId = `resize-test-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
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

  it('selects a sticky note, captures pointer on SE & NW handles, and updates w/h/x/y in Y.Doc', async () => {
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
      text: 'Resizable note',
    });

    renderBoardApp();

    // Select the sticky note by clicking its element
    const noteGroup = container.querySelector('g[transform="translate(100, 120)"]');
    expect(noteGroup).not.toBeNull();
    await act(async () => {
      noteGroup!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });

    // Handles appear at all 4 corners and are rendered as the last child (top z-order)
    const seHandle = container.querySelector('[data-resize-handle="se"]') as SVGGElement | null;
    const nwHandle = container.querySelector('[data-resize-handle="nw"]') as SVGGElement | null;
    expect(seHandle).not.toBeNull();
    expect(nwHandle).not.toBeNull();
    expect(noteGroup!.lastElementChild?.getAttribute('data-resize-handles')).toBe('true');

    // Spy on setPointerCapture
    const captureSpy = vi.fn();
    seHandle!.setPointerCapture = captureSpy;

    // Drag SE handle outside the handle onto window
    await act(async () => {
      seHandle!.dispatchEvent(
        createPointerEvent('pointerdown', { clientX: 300, clientY: 320, button: 0, pointerId: 11 })
      );
      window.dispatchEvent(
        createPointerEvent('pointermove', { clientX: 380, clientY: 410, button: 0, pointerId: 11 })
      );
      window.dispatchEvent(
        createPointerEvent('pointerup', { clientX: 380, clientY: 410, button: 0, pointerId: 11 })
      );
    });

    expect(captureSpy).toHaveBeenCalledWith(11);

    const updatedAfterSe = board.objectsMap.get(noteId)?.toJSON();
    expect(updatedAfterSe).toBeDefined();
    expect(updatedAfterSe!.w).toBe(280);
    expect(updatedAfterSe!.h).toBe(290);
    expect(updatedAfterSe!.x).toBe(100);
    expect(updatedAfterSe!.y).toBe(120);

    // Drag NW handle to verify x and y also resize properly
    const nwHandleAfter = container.querySelector('[data-resize-handle="nw"]') as SVGGElement;
    nwHandleAfter.setPointerCapture = vi.fn();

    await act(async () => {
      nwHandleAfter.dispatchEvent(
        createPointerEvent('pointerdown', { clientX: 100, clientY: 120, button: 0, pointerId: 12 })
      );
      window.dispatchEvent(
        createPointerEvent('pointermove', { clientX: 70, clientY: 90, button: 0, pointerId: 12 })
      );
      window.dispatchEvent(
        createPointerEvent('pointerup', { clientX: 70, clientY: 90, button: 0, pointerId: 12 })
      );
    });

    const updatedAfterNw = board.objectsMap.get(noteId)?.toJSON();
    expect(updatedAfterNw!.x).toBe(70);
    expect(updatedAfterNw!.y).toBe(90);
    expect(updatedAfterNw!.w).toBe(310);
    expect(updatedAfterNw!.h).toBe(320);
  });

  it('shows resize handles on selection for all object types (sticky, rectangle, ellipse, text)', async () => {
    const board = getBoard(boardId);
    board.addObject({
      type: 'sticky',
      x: 50,
      y: 50,
      w: 160,
      h: 140,
      color: '#FFF9B0',
      zIndex: 1,
      createdBy: 'u',
      text: 'S',
    });
    board.addObject({
      type: 'rectangle',
      x: 300,
      y: 50,
      w: 150,
      h: 100,
      color: '#1F9A83',
      zIndex: 2,
      createdBy: 'u',
      strokeWidth: 2,
      fill: 'transparent',
    });
    board.addObject({
      type: 'ellipse',
      x: 50,
      y: 300,
      w: 150,
      h: 100,
      color: '#1F9A83',
      zIndex: 3,
      createdBy: 'u',
      strokeWidth: 2,
      fill: 'transparent',
    });
    board.addObject({
      type: 'text',
      x: 300,
      y: 300,
      w: 200,
      h: 60,
      color: '#1F9A83',
      zIndex: 4,
      createdBy: 'u',
      text: 'Label',
      fontSize: 16,
      fontFamily: 'sans-serif',
    });

    renderBoardApp();

    const coords = [
      'translate(50, 50)',
      'translate(300, 50)',
      'translate(50, 300)',
      'translate(300, 300)',
    ];

    for (const transformVal of coords) {
      const group = container.querySelector(`g[transform="${transformVal}"]`);
      expect(group).not.toBeNull();
      await act(async () => {
        group!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      });
      const handles = group!.querySelectorAll('[data-resize-handle]');
      expect(handles.length).toBe(4);
      expect(group!.lastElementChild?.getAttribute('data-resize-handles')).toBe('true');
    }
  });

  it('keeps resize handles at a constant >= 12px on-screen size across zoom levels', async () => {
    const board = getBoard(boardId);
    board.addObject({
      type: 'sticky',
      x: 100,
      y: 100,
      w: 200,
      h: 200,
      color: '#FFF9B0',
      zIndex: 1,
      createdBy: 'u',
      text: 'Zoom handle test',
    });

    const svg = renderBoardApp();

    const noteGroup = container.querySelector('g[transform="translate(100, 100)"]');
    await act(async () => {
      noteGroup!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });

    // Zoom out deeply using Ctrl+wheel multiple times
    for (let i = 0; i < 6; i++) {
      await act(async () => {
        svg.dispatchEvent(
          new WheelEvent('wheel', {
            deltaY: 200,
            ctrlKey: true,
            clientX: 200,
            clientY: 200,
            bubbles: true,
            cancelable: true,
          })
        );
      });
    }

    const scaleText = container.querySelector('button[aria-label="Reset zoom"]')?.textContent || '100%';
    const zoomedOutScale = parseInt(scaleText, 10) / 100;
    expect(zoomedOutScale).toBeLessThan(0.5);

    const handleRectOut = container.querySelector('[data-resize-handle="se"] rect')!;
    const canvasWidthOut = parseFloat(handleRectOut.getAttribute('width')!);
    expect(canvasWidthOut * zoomedOutScale).toBeGreaterThanOrEqual(11.9);

    // Reset then zoom in well above 100%
    const zoomResetBtn = container.querySelector('button[aria-label="Reset zoom"]') as HTMLButtonElement;
    const zoomInBtn = container.querySelector('button[aria-label="Zoom in"]') as HTMLButtonElement;
    await act(async () => {
      zoomResetBtn.click();
    });
    for (let i = 0; i < 4; i++) {
      await act(async () => {
        zoomInBtn.click();
      });
    }

    const zoomedInText = container.querySelector('button[aria-label="Reset zoom"]')?.textContent || '100%';
    const zoomedInScale = parseInt(zoomedInText, 10) / 100;
    expect(zoomedInScale).toBeGreaterThan(1.2);

    const handleRectIn = container.querySelector('[data-resize-handle="se"] rect')!;
    const canvasWidthIn = parseFloat(handleRectIn.getAttribute('width')!);
    expect(canvasWidthIn * zoomedInScale).toBeGreaterThanOrEqual(11.9);
  });
});
