/**
 * Shared corner resize handles for all board object types.
 * Keeps handles at a constant on-screen pixel size (>= 12px) regardless of zoom,
 * renders on top inside the object group, and captures the pointer on drag start.
 */

import type React from 'react';

export type ResizeHandle = 'se' | 'sw' | 'ne' | 'nw';

export const RESIZE_HANDLE_SCREEN_PX = 12;

interface ResizeHandlesProps {
  width: number;
  height: number;
  scale?: number;
  onResizeStart: (clientX: number, clientY: number, handle: ResizeHandle) => void;
}

const HANDLES: Array<{
  handle: ResizeHandle;
  cursor: string;
  getPosition: (w: number, h: number) => { x: number; y: number };
}> = [
  { handle: 'se', cursor: 'se-resize', getPosition: (w, h) => ({ x: w, y: h }) },
  { handle: 'sw', cursor: 'sw-resize', getPosition: (_w, h) => ({ x: 0, y: h }) },
  { handle: 'ne', cursor: 'ne-resize', getPosition: (w) => ({ x: w, y: 0 }) },
  { handle: 'nw', cursor: 'nw-resize', getPosition: () => ({ x: 0, y: 0 }) },
];

export function ResizeHandles({
  width,
  height,
  scale = 1,
  onResizeStart,
}: ResizeHandlesProps) {
  const safeScale = Math.max(0.1, scale);
  const handleSize = RESIZE_HANDLE_SCREEN_PX / safeScale;
  const halfHandle = handleSize / 2;
  const strokeWidth = 1.5 / safeScale;

  const createPointerDownHandler =
    (handle: ResizeHandle) => (e: React.PointerEvent<SVGGElement>) => {
      if (e.button !== undefined && e.button !== 0) return;
      e.stopPropagation();
      e.preventDefault();
      (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
      onResizeStart(e.clientX, e.clientY, handle);
    };

  const stopMousePropagation = (e: React.MouseEvent<SVGGElement>) => {
    e.stopPropagation();
    e.preventDefault();
  };

  return (
    <g data-resize-handles="true" style={{ pointerEvents: 'all' }}>
      {HANDLES.map(({ handle, cursor, getPosition }) => {
        const pos = getPosition(width, height);
        return (
          <g
            key={handle}
            data-resize-handle={handle}
            role="button"
            aria-label={`Resize ${handle}`}
            transform={`translate(${pos.x}, ${pos.y})`}
            style={{ cursor, pointerEvents: 'all' }}
            onPointerDown={createPointerDownHandler(handle)}
            onMouseDown={stopMousePropagation}
            onClick={(e) => e.stopPropagation()}
          >
            <rect
              x={-halfHandle}
              y={-halfHandle}
              width={handleSize}
              height={handleSize}
              rx={2 / safeScale}
              strokeWidth={strokeWidth}
              style={{
                fill: 'var(--accent)',
                stroke: 'var(--selection-halo-bg)',
              }}
            />
          </g>
        );
      })}
    </g>
  );
}
