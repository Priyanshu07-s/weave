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

export const MIN_SCALE = 0.1;
export const MAX_SCALE = 4;
const GRID_SIZE = 50;

export function clampScale(scale: number): number {
  return Math.max(MIN_SCALE, Math.min(MAX_SCALE, scale));
}

export function zoomAtCursor(
  transform: Transform,
  cursorX: number,
  cursorY: number,
  targetScale: number
): Transform {
  const newScale = clampScale(targetScale);
  const scaleRatio = newScale / transform.scale;
  return {
    x: cursorX - (cursorX - transform.x) * scaleRatio,
    y: cursorY - (cursorY - transform.y) * scaleRatio,
    scale: newScale,
  };
}

export interface WheelNavigationInput {
  deltaX: number;
  deltaY: number;
  deltaMode?: number;
  ctrlKey?: boolean;
  metaKey?: boolean;
  clientX: number;
  clientY: number;
}

export function computeWheelTransform(
  transform: Transform,
  wheel: WheelNavigationInput,
  rect: { left: number; top: number; height?: number }
): Transform {
  const modeMultiplier =
    wheel.deltaMode === 1 ? 16 : wheel.deltaMode === 2 ? (rect.height || 800) : 1;
  const dx = wheel.deltaX * modeMultiplier;
  const dy = wheel.deltaY * modeMultiplier;

  if (wheel.ctrlKey || wheel.metaKey) {
    const cursorX = wheel.clientX - rect.left;
    const cursorY = wheel.clientY - rect.top;
    const clampedDy = Math.max(-200, Math.min(200, dy));
    const zoomFactor = clampedDy === 0 ? 1 : Math.exp(-clampedDy * 0.0025);
    return zoomAtCursor(transform, cursorX, cursorY, transform.scale * zoomFactor);
  }

  return {
    x: transform.x - dx,
    y: transform.y - dy,
    scale: transform.scale,
  };
}

export function Canvas({
  children,
  transform: controlledTransform,
  onTransformChange,
  onViewportChange,
  allowEmptyLeftDragPan = false,
  onClick,
  onMouseMove,
  onMouseLeave,
}: {
  children?: React.ReactNode;
  transform?: Transform;
  onTransformChange?: (transform: Transform) => void;
  onViewportChange?: (viewport: { width: number; height: number }) => void;
  allowEmptyLeftDragPan?: boolean;
  onClick?: (e: React.MouseEvent<SVGSVGElement>) => void;
  onMouseMove?: (e: React.MouseEvent<SVGSVGElement>) => void;
  onMouseLeave?: (e: React.MouseEvent<SVGSVGElement>) => void;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [internalTransform, setInternalTransform] = useState<Transform>({ x: 0, y: 0, scale: 1 });
  const transform = controlledTransform ?? internalTransform;
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const [isPanningState, setIsPanningState] = useState(false);
  const [isSpacePressed, setIsSpacePressed] = useState(false);
  const isPanning = useRef(false);
  const didPanRef = useRef(false);
  const spacePressedRef = useRef(false);
  const panStart = useRef<Point>({ x: 0, y: 0 });
  const transformStart = useRef<Transform>({ x: 0, y: 0, scale: 1 });
  const latestTransformRef = useRef<Transform>(transform);
  latestTransformRef.current = transform;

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
    const newT = { ...newTransform, scale: clampScale(newTransform.scale) };
    if (!controlledTransform) {
      setInternalTransform(newT);
    }
    onTransformChange?.(newT);
  }, [controlledTransform, onTransformChange]);

  // Track Space key for temporary pan mode
  useEffect(() => {
    const isTypingTarget = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) return false;
      return (
        target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.isContentEditable
      );
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space' || e.key === ' ') {
        if (isTypingTarget(e.target)) return;
        e.preventDefault();
        if (!spacePressedRef.current) {
          spacePressedRef.current = true;
          setIsSpacePressed(true);
        }
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space' || e.key === ' ') {
        spacePressedRef.current = false;
        setIsSpacePressed(false);
      }
    };

    const handleBlur = () => {
      spacePressedRef.current = false;
      setIsSpacePressed(false);
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', handleBlur);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleBlur);
    };
  }, []);

  // Prevent child object drag and start canvas pan when holding Space/modifiers or using middle/right mouse buttons
  const handleMouseDownCapture = useCallback((e: React.MouseEvent<SVGSVGElement>) => {
    if (
      e.button === 1 ||
      e.button === 2 ||
      (e.button === 0 && (spacePressedRef.current || e.shiftKey || e.altKey || e.ctrlKey || e.metaKey))
    ) {
      e.stopPropagation();
    }
  }, []);

  // Pan helpers
  const startPan = useCallback((e: React.PointerEvent<SVGSVGElement>) => {
    e.preventDefault();
    e.stopPropagation();
    isPanning.current = true;
    didPanRef.current = false;
    setIsPanningState(true);
    panStart.current = { x: e.clientX, y: e.clientY };
    transformStart.current = { ...latestTransformRef.current };
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
  }, []);

  const handlePointerDownCapture = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      const shouldCapturePan =
        e.button === 1 || // middle mouse
        e.button === 2 || // right click
        (e.button === 0 && spacePressedRef.current) || // space + drag
        (e.button === 0 && (e.shiftKey || e.altKey || e.ctrlKey || e.metaKey)); // modifier + drag

      if (!shouldCapturePan) return;
      startPan(e);
    },
    [startPan]
  );

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      const isLeftOnEmptyCanvas =
        e.button === 0 && allowEmptyLeftDragPan && e.target === svgRef.current;

      if (!isLeftOnEmptyCanvas) return;
      startPan(e);
    },
    [allowEmptyLeftDragPan, startPan]
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      if (!isPanning.current) return;

      const dx = e.clientX - panStart.current.x;
      const dy = e.clientY - panStart.current.y;

      if (!didPanRef.current && Math.hypot(dx, dy) > 3) {
        didPanRef.current = true;
      }

      applyTransform({
        x: transformStart.current.x + dx,
        y: transformStart.current.y + dy,
        scale: transformStart.current.scale,
      });
    },
    [applyTransform]
  );

  const handlePointerUp = useCallback((e: React.PointerEvent<SVGSVGElement>) => {
    if (!isPanning.current) return;
    isPanning.current = false;
    setIsPanningState(false);
    try {
      (e.currentTarget as Element).releasePointerCapture?.(e.pointerId);
    } catch {
      // Ignore if pointer capture wasn't active
    }
    setTimeout(() => {
      didPanRef.current = false;
    }, 0);
  }, []);

  // Native non-passive wheel listener to prevent browser scroll & pinch-zoom reliably
  const applyTransformRef = useRef(applyTransform);
  applyTransformRef.current = applyTransform;

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;

    const handleNativeWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();

      const rect = svg.getBoundingClientRect();
      const nextTransform = computeWheelTransform(
        latestTransformRef.current,
        {
          deltaX: e.deltaX,
          deltaY: e.deltaY,
          deltaMode: e.deltaMode,
          ctrlKey: e.ctrlKey,
          metaKey: e.metaKey,
          clientX: e.clientX,
          clientY: e.clientY,
        },
        rect
      );

      applyTransformRef.current(nextTransform);
    };

    const preventGesture = (e: Event) => {
      e.preventDefault();
    };

    svg.addEventListener('wheel', handleNativeWheel, { passive: false });
    svg.addEventListener('gesturestart', preventGesture, { passive: false });
    svg.addEventListener('gesturechange', preventGesture, { passive: false });

    return () => {
      svg.removeEventListener('wheel', handleNativeWheel);
      svg.removeEventListener('gesturestart', preventGesture);
      svg.removeEventListener('gesturechange', preventGesture);
    };
  }, []);

  // Touch pinch zoom (non-passive so browser pinch/scroll never activates)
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
        const centerX = (touch1.clientX + touch2.clientX) / 2;
        const centerY = (touch1.clientY + touch2.clientY) / 2;

        const rect = svgRef.current?.getBoundingClientRect();
        if (!rect) return;

        const cursorX = centerX - rect.left;
        const cursorY = centerY - rect.top;
        const currentTransform = latestTransformRef.current;

        applyTransform(
          zoomAtCursor(
            currentTransform,
            cursorX,
            cursorY,
            currentTransform.scale * scaleFactor
          )
        );

        touchesRef.current.set(touch1.identifier, { x: touch1.clientX, y: touch1.clientY });
        touchesRef.current.set(touch2.identifier, { x: touch2.clientX, y: touch2.clientY });
      }
    },
    [applyTransform]
  );

  const handleTouchEnd = useCallback(() => {
    touchesRef.current.clear();
  }, []);

  const handleSvgClick = useCallback(
    (e: React.MouseEvent<SVGSVGElement>) => {
      if (didPanRef.current) {
        didPanRef.current = false;
        return;
      }
      onClick?.(e);
    },
    [onClick]
  );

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
        applyTransform({ x: 0, y: 0, scale: 1 });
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
        <path
          d="M 0 0 L 50 0 L 50 50 L 0 50 Z"
          fill="none"
          style={{ stroke: 'var(--grid-minor)' }}
          strokeWidth="0.5"
        />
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
          style={{ stroke: 'var(--grid-major)' }}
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
        overscrollBehavior: 'none',
        cursor: isPanningState ? 'grabbing' : isSpacePressed || allowEmptyLeftDragPan ? 'grab' : 'default',
      }}
      onPointerDownCapture={handlePointerDownCapture}
      onMouseDownCapture={handleMouseDownCapture}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onPointerLeave={handlePointerUp}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onContextMenu={handleContextMenu}
      onClick={handleSvgClick}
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
