/**
 * Infinite Canvas Component
 * SVG-based canvas with pan, zoom, and grid background
 */

import { useRef, useEffect, useState, useCallback } from 'react';

export interface Point {
  x: number;
  y: number;
}

export interface Transform {
  x: number;
  y: number;
  scale: number;
}

const MIN_SCALE = 0.1;
const MAX_SCALE = 5;
const GRID_SIZE = 50;

export function Canvas({
  children,
  transform: controlledTransform,
  onTransformChange,
  onViewportChange,
  onClick,
  onMouseMove,
  onMouseLeave,
}: {
  children: React.ReactNode;
  transform?: Transform;
  onTransformChange?: (transform: Transform) => void;
  onViewportChange?: (viewport: { width: number; height: number }) => void;
  onClick?: (e: React.MouseEvent<SVGSVGElement>) => void;
  onMouseMove?: (e: React.MouseEvent<SVGSVGElement>) => void;
  onMouseLeave?: (e: React.MouseEvent<SVGSVGElement>) => void;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [internalTransform, setInternalTransform] = useState<Transform>({ x: 0, y: 0, scale: 1 });
  const transform = controlledTransform ?? internalTransform;
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const isPanning = useRef(false);
  const panStart = useRef<Point>({ x: 0, y: 0 });
  const transformStart = useRef<Transform>({ x: 0, y: 0, scale: 1 });

  // Update viewport size on resize
  useEffect(() => {
    const updateSize = () => {
      if (svgRef.current) {
        const rect = svgRef.current.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          const nextViewport = { width: rect.width, height: rect.height };
          setViewport(nextViewport);
          onViewportChange?.(nextViewport);
        }
      }
    };
    updateSize();
    window.addEventListener('resize', updateSize);
    return () => window.removeEventListener('resize', updateSize);
  }, [onViewportChange]);

  // Apply transform to SVG group
  const applyTransform = useCallback((newTransform: Transform) => {
    const clampedScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, newTransform.scale));
    const newT = { ...newTransform, scale: clampedScale };
    if (!controlledTransform) {
      setInternalTransform(newT);
    }
    onTransformChange?.(newT);
  }, [controlledTransform, onTransformChange]);

  // Pan handlers
  const handlePointerDown = useCallback(
    (e: React.PointerEvent) => {
      // Pan with: space + drag, middle mouse, or right click
      const shouldPan =
        e.button === 1 || // middle mouse
        e.button === 2 || // right click
        (e.button === 0 && (e.shiftKey || e.altKey)) || // shift/alt + left click
        (e.button === 0 && e.ctrlKey); // ctrl + left click (alternative)

      if (!shouldPan) return;

      e.preventDefault();
      isPanning.current = true;
      panStart.current = { x: e.clientX, y: e.clientY };
      transformStart.current = { ...transform };
      (e.target as HTMLElement).setPointerCapture(e.pointerId);
    },
    [transform]
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent) => {
      if (!isPanning.current) return;

      const dx = e.clientX - panStart.current.x;
      const dy = e.clientY - panStart.current.y;

      applyTransform({
        x: transformStart.current.x + dx,
        y: transformStart.current.y + dy,
        scale: transformStart.current.scale,
      });
    },
    [applyTransform]
  );

  const handlePointerUp = useCallback((e: React.PointerEvent) => {
    if (!isPanning.current) return;
    isPanning.current = false;
    (e.target as HTMLElement).releasePointerCapture(e.pointerId);
  }, []);

  // Zoom handlers
  const handleWheel = useCallback(
    (e: React.WheelEvent) => {
      e.preventDefault();

      // Zoom toward cursor
      const rect = svgRef.current?.getBoundingClientRect();
      if (!rect) return;

      const cursorX = e.clientX - rect.left;
      const cursorY = e.clientY - rect.top;

      // Calculate zoom factor
      const zoomFactor = e.deltaY > 0 ? 0.9 : 1.1;
      const newScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, transform.scale * zoomFactor));

      // Calculate new pan to zoom toward cursor
      const scaleRatio = newScale / transform.scale;
      const newX = cursorX - (cursorX - transform.x) * scaleRatio;
      const newY = cursorY - (cursorY - transform.y) * scaleRatio;

      applyTransform({ x: newX, y: newY, scale: newScale });
    },
    [transform, applyTransform]
  );

  // Touch pinch zoom
  const touchesRef = useRef<Map<number, Point>>(new Map());

  const handleTouchStart = useCallback((e: React.TouchEvent) => {
    if (e.touches.length === 2) {
      e.preventDefault();
      touchesRef.current.clear();
      Array.from(e.touches).forEach((touch) => {
        touchesRef.current.set(touch.identifier, { x: touch.clientX, y: touch.clientY });
      });
    }
  }, []);

  const handleTouchMove = useCallback(
    (e: React.TouchEvent) => {
      if (e.touches.length === 2 && touchesRef.current.size === 2) {
        e.preventDefault();

        const touch1 = e.touches[0];
        const touch2 = e.touches[1];

        const prevTouch1 = touchesRef.current.get(touch1.identifier);
        const prevTouch2 = touchesRef.current.get(touch2.identifier);

        if (!prevTouch1 || !prevTouch2) return;

        // Calculate distance between touches
        const prevDist = Math.hypot(
          prevTouch1.x - prevTouch2.x,
          prevTouch1.y - prevTouch2.y
        );
        const currDist = Math.hypot(
          touch1.clientX - touch2.clientX,
          touch1.clientY - touch2.clientY
        );

        if (prevDist === 0) return;

        const scaleFactor = currDist / prevDist;
        const newScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, transform.scale * scaleFactor));

        // Center point between touches
        const centerX = (touch1.clientX + touch2.clientX) / 2;
        const centerY = (touch1.clientY + touch2.clientY) / 2;

        const rect = svgRef.current?.getBoundingClientRect();
        if (!rect) return;

        const cursorX = centerX - rect.left;
        const cursorY = centerY - rect.top;

        const scaleRatio = newScale / transform.scale;
        const newX = cursorX - (cursorX - transform.x) * scaleRatio;
        const newY = cursorY - (cursorY - transform.y) * scaleRatio;

        applyTransform({ x: newX, y: newY, scale: newScale });

        // Update touch positions
        touchesRef.current.set(touch1.identifier, { x: touch1.clientX, y: touch1.clientY });
        touchesRef.current.set(touch2.identifier, { x: touch2.clientX, y: touch2.clientY });
      }
    },
    [transform, applyTransform]
  );

  const handleTouchEnd = useCallback(() => {
    touchesRef.current.clear();
  }, []);

  // Prevent context menu on right click (used for panning)
  const handleContextMenu = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
  }, []);

  // Keyboard shortcuts for zoom
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!svgRef.current) return;

      // Reset view: Ctrl/Cmd + 0
      if ((e.ctrlKey || e.metaKey) && e.key === '0') {
        e.preventDefault();
        applyTransform({ x: viewport.width / 2, y: viewport.height / 2, scale: 1 });
      }

      // Zoom in: Ctrl/Cmd + =
      if ((e.ctrlKey || e.metaKey) && (e.key === '=' || e.key === '+')) {
        e.preventDefault();
        const centerX = viewport.width / 2;
        const centerY = viewport.height / 2;
        const newScale = Math.min(MAX_SCALE, transform.scale * 1.2);
        const scaleRatio = newScale / transform.scale;
        const newX = centerX - (centerX - transform.x) * scaleRatio;
        const newY = centerY - (centerY - transform.y) * scaleRatio;
        applyTransform({ x: newX, y: newY, scale: newScale });
      }

      // Zoom out: Ctrl/Cmd + -
      if ((e.ctrlKey || e.metaKey) && e.key === '-') {
        e.preventDefault();
        const centerX = viewport.width / 2;
        const centerY = viewport.height / 2;
        const newScale = Math.max(MIN_SCALE, transform.scale / 1.2);
        const scaleRatio = newScale / transform.scale;
        const newX = centerX - (centerX - transform.x) * scaleRatio;
        const newY = centerY - (centerY - transform.y) * scaleRatio;
        applyTransform({ x: newX, y: newY, scale: newScale });
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [transform, viewport, applyTransform]);

  // Grid pattern
  const gridPattern = (
    <defs>
      <pattern id="grid" width={GRID_SIZE} height={GRID_SIZE} patternUnits="userSpaceOnUse">
        <path d="M 0 0 L 50 0 L 50 50 L 0 50 Z" fill="none" stroke="#E0E0E0" strokeWidth="0.5" />
      </pattern>
      <pattern
        id="grid-major"
        width={GRID_SIZE * 5}
        height={GRID_SIZE * 5}
        patternUnits="userSpaceOnUse"
      >
        <rect width={GRID_SIZE * 5} height={GRID_SIZE * 5} fill="url(#grid)" />
        <path
          d="M 0 0 L 250 0 L 250 250 L 0 250 Z"
          fill="none"
          stroke="#C0C0C0"
          strokeWidth="1"
        />
      </pattern>
    </defs>
  );

  return (
    <svg
      ref={svgRef}
      className="canvas"
      style={{
        width: '100%',
        height: '100%',
        touchAction: 'none',
        cursor: isPanning.current ? 'grabbing' : 'grab',
      }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerLeave={handlePointerUp}
      onWheel={handleWheel}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onContextMenu={handleContextMenu}
      onClick={onClick}
      onMouseMove={onMouseMove}
      onMouseLeave={onMouseLeave}
    >
      {gridPattern}
      {/* Grid background */}
      <rect
        width="100%"
        height="100%"
        fill="url(#grid-major)"
        transform={`scale(${1 / transform.scale}) translate(${-transform.x / transform.scale}, ${-transform.y / transform.scale})`}
        style={{ pointerEvents: 'none' }}
      />
      {/* Canvas content group with transform */}
      <g
        transform={`translate(${transform.x}, ${transform.y}) scale(${transform.scale})`}
        style={{ transformOrigin: '0 0' }}
      >
        {children}
      </g>
    </svg>
  );
}

// Export coordinate conversion utilities
export function createCoordinateUtils(transform: Transform) {
  return {
    screenToCanvas: (screenX: number, screenY: number): Point => ({
      x: (screenX - transform.x) / transform.scale,
      y: (screenY - transform.y) / transform.scale,
    }),
    canvasToScreen: (canvasX: number, canvasY: number): Point => ({
      x: canvasX * transform.scale + transform.x,
      y: canvasY * transform.scale + transform.y,
    }),
  };
}
