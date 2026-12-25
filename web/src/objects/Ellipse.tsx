/**
 * Ellipse Component
 * Renders an ellipse shape with move, resize (all 4 corners), and double-click to edit properties
 */

import { useState, useCallback } from 'react';
import type { Ellipse } from '../board/types';
import { ResizeHandles, type ResizeHandle } from './ResizeHandles';
import { getRenderObjectColor, type Theme } from '../theme';

interface ShapeProps {
  shape: Ellipse;
  isSelected: boolean;
  scale?: number;
  theme?: Theme;
  onSelect: (id: string) => void;
  onDragStart: (id: string, clientX: number, clientY: number) => void;
  onResizeStart: (id: string, clientX: number, clientY: number, startW: number, startH: number, handle: ResizeHandle) => void;
}

const DEFAULT_STROKE_WIDTH = 2;
const DEFAULT_FILL = 'transparent';

export function EllipseComponent({
  shape,
  isSelected,
  scale = 1,
  theme = 'light',
  onSelect,
  onDragStart,
  onResizeStart,
}: ShapeProps) {
  const [isEditing, setIsEditing] = useState(false);
  const [editStrokeWidth, setEditStrokeWidth] = useState(shape.strokeWidth || DEFAULT_STROKE_WIDTH);
  const [editFill, setEditFill] = useState(shape.fill || DEFAULT_FILL);

  const handleClick = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      if (!isEditing) {
        onSelect(shape.id);
      }
    },
    [shape.id, isEditing, onSelect]
  );

  const handleDoubleClick = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      if (!isEditing) {
        setIsEditing(true);
      }
    },
    [isEditing]
  );

  const handleDragPointerOrMouseDown = useCallback(
    (e: React.PointerEvent | React.MouseEvent) => {
      if (isEditing) return;
      e.stopPropagation();
      if (e.button === 0 && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        onDragStart(shape.id, e.clientX, e.clientY);
      }
    },
    [shape.id, isEditing, onDragStart]
  );

  const handleResizePointerDown = useCallback(
    (clientX: number, clientY: number, handle: ResizeHandle) => {
      if (isEditing) return;
      onResizeStart(shape.id, clientX, clientY, shape.w, shape.h, handle);
    },
    [shape.id, isEditing, onResizeStart, shape.w, shape.h]
  );

  const handleStrokeWidthChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      setEditStrokeWidth(Math.max(1, Math.min(20, parseInt(e.target.value) || DEFAULT_STROKE_WIDTH)));
    },
    []
  );

  const handleFillChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      setEditFill(e.target.value);
    },
    []
  );

  // Selection highlight
  const selectionStyle = isSelected
    ? {
        filter: 'drop-shadow(0 0 0 2px var(--accent)) drop-shadow(0 0 0 4px var(--selection-halo-bg))',
      }
    : {};
  const strokeColor = shape.color
    ? getRenderObjectColor(shape.color, theme)
    : 'var(--shape-stroke)';

  // Render resize handles at all 4 corners (using bounding box)
  const renderResizeHandles = () => {
    if (!isSelected || isEditing) return null;
    return (
      <ResizeHandles
        width={shape.w}
        height={shape.h}
        scale={scale}
        onResizeStart={handleResizePointerDown}
      />
    );
  };

  return (
    <g
      data-object-id={shape.id}
      transform={`translate(${shape.x}, ${shape.y})`}
      onClick={handleClick}
      onDoubleClick={handleDoubleClick}
      onPointerDown={handleDragPointerOrMouseDown}
      onMouseDown={handleDragPointerOrMouseDown}
      style={{ cursor: isEditing ? 'default' : 'move', ...selectionStyle }}
    >
      {/* Ellipse shape */}
      <ellipse
        cx={shape.w / 2}
        cy={shape.h / 2}
        rx={shape.w / 2}
        ry={shape.h / 2}
        fill={editFill === 'transparent' ? 'none' : editFill}
        stroke={strokeColor}
        strokeWidth={editStrokeWidth}
      />

      {/* Edit mode overlay */}
      {isEditing && (
        <foreignObject
          x={10}
          y={10}
          width={200}
          height={80}
          style={{ pointerEvents: 'auto' }}
        >
          <div
            style={{
              padding: '8px',
              background: 'var(--bg-surface-elevated)',
              color: 'var(--text-primary)',
              border: '1px solid var(--border-color)',
              borderRadius: '4px',
              boxShadow: 'var(--shadow-md)',
              fontFamily: 'system-ui, -apple-system, sans-serif',
              fontSize: '13px',
            }}
          >
            <div style={{ marginBottom: '8px' }}>
              <label style={{ display: 'block', marginBottom: '4px' }}>Stroke Width</label>
              <input
                type="number"
                value={editStrokeWidth}
                onChange={handleStrokeWidthChange}
                min="1"
                max="20"
                style={{
                  width: '100%',
                  padding: '4px 8px',
                  background: 'var(--input-bg)',
                  color: 'var(--text-primary)',
                  caretColor: 'var(--text-primary)',
                  colorScheme: theme,
                  border: '1px solid var(--border-input)',
                  borderRadius: '4px',
                  fontSize: '13px',
                }}
              />
            </div>
            <div>
              <label style={{ display: 'block', marginBottom: '4px' }}>Fill Color</label>
              <input
                type="color"
                value={editFill === 'transparent' ? '#ffffff' : editFill}
                onChange={handleFillChange}
                style={{
                  width: '40px',
                  height: '28px',
                  background: 'var(--input-bg)',
                  colorScheme: theme,
                  border: '1px solid var(--border-input)',
                  borderRadius: '4px',
                  cursor: 'pointer',
                }}
              />
            </div>
          </div>
        </foreignObject>
      )}

      {/* Resize handles (all 4 corners) */}
      {renderResizeHandles()}
    </g>
  );
}