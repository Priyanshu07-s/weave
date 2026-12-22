/**
 * Tests for Canvas navigation:
 * - Plain wheel / trackpad scroll pans (deltaX / deltaY)
 * - Ctrl/Cmd + wheel zooms toward cursor
 * - Zoom clamped to 10% - 400% (0.1 - 4.0)
 * - Native non-passive wheel listener calls preventDefault()
 * - Space+drag, Select-tool empty-canvas drag, middle/right/Shift/Alt drag pan
 * - Toolbar zoom in / out / reset buttons
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import React, { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
  Canvas,
  MAX_SCALE,
  MIN_SCALE,
  clampScale,
  computeWheelTransform,
  zoomAtCursor,
  type Transform,
} from '../Canvas';
import { Toolbar } from '../../toolbar/Toolbar';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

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

describe('Canvas navigation helpers', () => {
  it('clamps scale strictly between 10% and 400%', () => {
    expect(MIN_SCALE).toBe(0.1);
    expect(MAX_SCALE).toBe(4);
    expect(clampScale(0.01)).toBe(0.1);
    expect(clampScale(1.5)).toBe(1.5);
    expect(clampScale(8)).toBe(4);
  });

  it('pans on plain wheel / two-finger scroll using deltaX and deltaY', () => {
    const start: Transform = { x: 100, y: 200, scale: 1 };
    const next = computeWheelTransform(
      start,
      { deltaX: 40, deltaY: -25, clientX: 500, clientY: 400, ctrlKey: false, metaKey: false },
      { left: 0, top: 0, height: 800 }
    );

    expect(next).toEqual({ x: 60, y: 225, scale: 1 });
  });

  it('zooms toward the cursor on Ctrl+wheel and Cmd+wheel', () => {
    const start: Transform = { x: 0, y: 0, scale: 1 };
    const cursor = { clientX: 300, clientY: 200 };

    const zoomedIn = computeWheelTransform(
      start,
      { deltaX: 0, deltaY: -120, ctrlKey: true, ...cursor },
      { left: 100, top: 50, height: 800 }
    );
    expect(zoomedIn.scale).toBeGreaterThan(1);

    // Canvas point at (cursorX=200, cursorY=150) stays fixed under cursor
    const canvasXBefore = (200 - start.x) / start.scale;
    const canvasYBefore = (150 - start.y) / start.scale;
    const canvasXAfter = (200 - zoomedIn.x) / zoomedIn.scale;
    const canvasYAfter = (150 - zoomedIn.y) / zoomedIn.scale;
    expect(canvasXAfter).toBeCloseTo(canvasXBefore, 5);
    expect(canvasYAfter).toBeCloseTo(canvasYBefore, 5);

    const cmdZoomedOut = computeWheelTransform(
      start,
      { deltaX: 0, deltaY: 120, metaKey: true, ...cursor },
      { left: 100, top: 50, height: 800 }
    );
    expect(cmdZoomedOut.scale).toBeLessThan(1);
  });
});

describe('Canvas navigation interactions & Toolbar zoom', () => {
  let container: HTMLDivElement;
  let root: Root | null = null;

  beforeEach(() => {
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
  });

  function renderCanvasHarness(allowEmptyLeftDragPan = true) {
    let latestTransform: Transform = { x: 0, y: 0, scale: 1 };

    function Harness() {
      const [transform, setTransform] = useState<Transform>({ x: 0, y: 0, scale: 1 });
      latestTransform = transform;

      return React.createElement(
        'div',
        null,
        React.createElement(Toolbar, {
          activeTool: 'select',
          onToolChange: () => {},
          scale: transform.scale,
          onZoomIn: () => setTransform((p) => zoomAtCursor(p, 400, 300, p.scale * 1.2)),
          onZoomOut: () => setTransform((p) => zoomAtCursor(p, 400, 300, p.scale / 1.2)),
          onZoomReset: () => setTransform({ x: 0, y: 0, scale: 1 }),
        }),
        React.createElement(
          'div',
          { style: { width: '800px', height: '600px' } },
          React.createElement(
            Canvas,
            {
              transform,
              onTransformChange: setTransform,
              allowEmptyLeftDragPan,
            },
            React.createElement('rect', {
              'data-testid': 'sample-obj',
              x: 50,
              y: 50,
              width: 100,
              height: 100,
            })
          )
        )
      );
    }

    root = createRoot(container);
    act(() => {
      root!.render(React.createElement(Harness));
    });

    const svg = container.querySelector('svg.canvas') as SVGSVGElement;
    svg.getBoundingClientRect = () => ({
      left: 0,
      top: 0,
      right: 800,
      bottom: 600,
      width: 800,
      height: 600,
      x: 0,
      y: 0,
      toJSON: () => {},
    });

    return {
      svg,
      getTransform: () => latestTransform,
    };
  }

  it('prevents default browser scroll/zoom on wheel and pans vs Ctrl+wheel zooms', async () => {
    const { svg, getTransform } = renderCanvasHarness();

    const panWheel = new WheelEvent('wheel', {
      deltaX: 35,
      deltaY: 50,
      bubbles: true,
      cancelable: true,
    });
    await act(async () => {
      svg.dispatchEvent(panWheel);
    });

    expect(panWheel.defaultPrevented).toBe(true);
    expect(getTransform()).toEqual({ x: -35, y: -50, scale: 1 });

    const zoomWheel = new WheelEvent('wheel', {
      deltaY: -100,
      ctrlKey: true,
      clientX: 400,
      clientY: 300,
      bubbles: true,
      cancelable: true,
    });
    await act(async () => {
      svg.dispatchEvent(zoomWheel);
    });

    expect(zoomWheel.defaultPrevented).toBe(true);
    expect(getTransform().scale).toBeGreaterThan(1);
    expect(getTransform().scale).toBeLessThanOrEqual(4);
  });

  it('pans on empty canvas drag with Select tool and on Space+drag over objects', async () => {
    const { svg, getTransform } = renderCanvasHarness(true);

    // Drag on empty canvas
    await act(async () => {
      svg.dispatchEvent(createPointerEvent('pointerdown', { button: 0, clientX: 100, clientY: 100 }));
      svg.dispatchEvent(createPointerEvent('pointermove', { button: 0, clientX: 160, clientY: 145 }));
      svg.dispatchEvent(createPointerEvent('pointerup', { button: 0, clientX: 160, clientY: 145 }));
    });
    expect(getTransform()).toEqual({ x: 60, y: 45, scale: 1 });

    // Hold Space and drag starting over an object
    const obj = container.querySelector('[data-testid="sample-obj"]')!;
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true }));
      obj.dispatchEvent(createPointerEvent('pointerdown', { button: 0, clientX: 80, clientY: 80 }));
      svg.dispatchEvent(createPointerEvent('pointermove', { button: 0, clientX: 120, clientY: 110 }));
      svg.dispatchEvent(createPointerEvent('pointerup', { button: 0, clientX: 120, clientY: 110 }));
      window.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', code: 'Space', bubbles: true }));
    });
    expect(getTransform()).toEqual({ x: 100, y: 75, scale: 1 });
  });

  it('pans on middle/right mouse and Shift/Alt drag', async () => {
    const { svg, getTransform } = renderCanvasHarness(false);

    // Middle mouse
    await act(async () => {
      svg.dispatchEvent(createPointerEvent('pointerdown', { button: 1, clientX: 10, clientY: 10 }));
      svg.dispatchEvent(createPointerEvent('pointermove', { button: 1, clientX: 30, clientY: 25 }));
      svg.dispatchEvent(createPointerEvent('pointerup', { button: 1, clientX: 30, clientY: 25 }));
    });
    expect(getTransform()).toEqual({ x: 20, y: 15, scale: 1 });

    // Shift + drag
    await act(async () => {
      svg.dispatchEvent(createPointerEvent('pointerdown', { button: 0, shiftKey: true, clientX: 50, clientY: 50 }));
      svg.dispatchEvent(createPointerEvent('pointermove', { button: 0, shiftKey: true, clientX: 80, clientY: 70 }));
      svg.dispatchEvent(createPointerEvent('pointerup', { button: 0, shiftKey: true, clientX: 80, clientY: 70 }));
    });
    expect(getTransform()).toEqual({ x: 50, y: 35, scale: 1 });

    // Alt + drag
    await act(async () => {
      svg.dispatchEvent(createPointerEvent('pointerdown', { button: 0, altKey: true, clientX: 50, clientY: 50 }));
      svg.dispatchEvent(createPointerEvent('pointermove', { button: 0, altKey: true, clientX: 60, clientY: 55 }));
      svg.dispatchEvent(createPointerEvent('pointerup', { button: 0, altKey: true, clientX: 60, clientY: 55 }));
    });
    expect(getTransform()).toEqual({ x: 60, y: 40, scale: 1 });
  });

  it('supports Toolbar zoom in, zoom out, and reset buttons', async () => {
    const { getTransform } = renderCanvasHarness();

    const zoomInBtn = container.querySelector('button[aria-label="Zoom in"]') as HTMLButtonElement;
    const zoomOutBtn = container.querySelector('button[aria-label="Zoom out"]') as HTMLButtonElement;
    const zoomResetBtn = container.querySelector('button[aria-label="Reset zoom"]') as HTMLButtonElement;

    expect(zoomInBtn).not.toBeNull();
    expect(zoomOutBtn).not.toBeNull();
    expect(zoomResetBtn).not.toBeNull();

    await act(async () => {
      zoomInBtn.click();
    });
    expect(getTransform().scale).toBeCloseTo(1.2, 5);
    expect(zoomResetBtn.textContent).toBe('120%');

    await act(async () => {
      zoomOutBtn.click();
      zoomOutBtn.click();
    });
    expect(getTransform().scale).toBeLessThan(1);

    await act(async () => {
      zoomResetBtn.click();
    });
    expect(getTransform()).toEqual({ x: 0, y: 0, scale: 1 });
    expect(zoomResetBtn.textContent).toBe('100%');
  });
});
