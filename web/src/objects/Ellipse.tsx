/**
 * Ellipse Component
 * Renders an ellipse shape with move, resize (all 4 corners), and double-click to edit properties
 */

import { useState, useCallback } from 'react';
import type { Ellipse } from '../board/types';

interface ShapeProps {
  shape: Ellipse;
  isSelected: boolean;
  onSelect: (id: string) => void;
  onDragStart: (id: string, clientX: number, clientY: number) => void;
  onResizeStart: (id: string, clientX: number, clientY: number, startW: number, startH: number, handle: 'se' | 'sw' | 'ne' | 'nw') => void;
}

const DEFAULT_STROKE_WIDTH = 2;
const DEFAULT_FILL = 'transparent';
const HANDLE_SIZE = 12;

export function EllipseComponent({
  shape,
  isSelected,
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

  const handleMouseDown = useCallback(
    (e: React.MouseEvent) => {
      if (isEditing) return;
      e.stopPropagation();
      if (e.button === 0 && !e.shiftKey && !e.altKey && !e.ctrlKey) {
        e.preventDefault();
        onDragStart(shape.id, e.clientX, e.clientY);
      }
    },
    [shape.id, isEditing, onDragStart]
  );

  const createResizeHandler = useCallback(
    (handle: 'se' | 'sw' | 'ne' | 'nw') => (e: React.MouseEvent) => {
      if (isEditing) return;
      e.stopPropagation();
      e.preventDefault();
      onResizeStart(shape.id, e.clientX, e.clientY, shape.w, shape.h, handle);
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
        filter: 'drop-shadow(0 0 0 2px #1F9A83) drop-shadow(0 0 0 4px white)',
      }
    : {};

  // Render resize handles at all 4 corners (using bounding box)
  const renderResizeHandles = () => {
    if (!isSelected || isEditing) return null;

    const halfHandle = HANDLE_SIZE / 2;
    return (
      <>
        {/* Bottom-right (se) */}
        <g
          transform={`translate(${shape.w - halfHandle}, ${shape.h - halfHandle})`}
          style={{ cursor: 'se-resize' }}
          onMouseDown={createResizeHandler('se')}
        >
          <rect x={-halfHandle} y={-halfHandle} width={HANDLE_SIZE} height={HANDLE_SIZE} fill="#1F9A83" />
        </g>
        {/* Bottom-left (sw) */}
        <g
          transform={`translate(${halfHandle}, ${shape.h - halfHandle})`}
          style={{ cursor: 'sw-resize' }}
          onMouseDown={createResizeHandler('sw')}
        >
          <rect x={-halfHandle} y={-halfHandle} width={HANDLE_SIZE} height={HANDLE_SIZE} fill="#1F9A83" />
        </g>
        {/* Top-right (ne) */}
        <g
          transform={`translate(${shape.w - halfHandle}, ${halfHandle})`}
          style={{ cursor: 'ne-resize' }}
          onMouseDown={createResizeHandler('ne')}
        >
          <rect x={-halfHandle} y={-halfHandle} width={HANDLE_SIZE} height={HANDLE_SIZE} fill="#1F9A83" />
        </g>
        {/* Top-left (nw) */}
        <g
          transform={`translate(${halfHandle}, ${halfHandle})`}
          style={{ cursor: 'nw-resize' }}
          onMouseDown={createResizeHandler('nw')}
        >
          <rect x={-halfHandle} y={-halfHandle} width={HANDLE_SIZE} height={HANDLE_SIZE} fill="#1F9A83" />
        </g>
      </>
    );
  };

  return (
    <g
      transform={`translate(${shape.x}, ${shape.y})`}
      onClick={handleClick}
      onDoubleClick={handleDoubleClick}
      onMouseDown={handleMouseDown}
      style={{ cursor: isEditing ? 'default' : 'move', ...selectionStyle }}
    >
      {/* Ellipse shape */}
      <ellipse
        cx={shape.w / 2}
        cy={shape.h / 2}
        rx={shape.w / 2}
        ry={shape.h / 2}
        fill={editFill === 'transparent' ? 'none' : editFill}
        stroke={shape.color}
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
              background: 'white',
              border: '1px solid #ddd',
              borderRadius: '4px',
              boxShadow: '0 2px 8px rgba(0,0,0,0.15)',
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
                  border: '1px solid #ddd',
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
                  border: '1px solid #ddd',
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