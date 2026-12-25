/**
 * Sticky Note Component
 * Renders a sticky note on the canvas with double-click to edit
 */

import { useRef, useState, useCallback, useEffect } from 'react';
import { getBoard } from '../board';
import type { StickyNote } from '../board/types';
import { ResizeHandles, type ResizeHandle } from './ResizeHandles';

interface StickyNoteProps {
  note: StickyNote;
  boardId: string;
  isSelected: boolean;
  scale?: number;
  onSelect: (id: string) => void;
  onDragStart: (id: string, clientX: number, clientY: number) => void;
  onResizeStart: (id: string, clientX: number, clientY: number, startW: number, startH: number, handle: ResizeHandle) => void;
}

const COLORS = ['#FFF9B0', '#FFD6A5', '#A0D2EB', '#B5EAD7', '#FFB5BA', '#C7CEEA'];

export function StickyNoteComponent({
  note,
  boardId,
  isSelected,
  scale = 1,
  onSelect,
  onDragStart,
  onResizeStart,
}: StickyNoteProps) {
  const board = getBoard(boardId);
  const textAreaRef = useRef<HTMLTextAreaElement>(null);
  const [isEditing, setIsEditing] = useState(false);
  const [editText, setEditText] = useState(note.text);
  const [noteColor, setNoteColor] = useState(note.color);

  useEffect(() => {
    setNoteColor(note.color);
  }, [note.color]);

  // Handle click to select
  const handleClick = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      if (!isEditing) {
        onSelect(note.id);
      }
    },
    [note.id, isEditing, onSelect]
  );

  // Handle double click to edit
  const handleDoubleClick = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      if (!isEditing) {
        setEditText(note.text);
        setIsEditing(true);
        // Focus the textarea after render
        setTimeout(() => textAreaRef.current?.focus(), 0);
      }
    },
    [note.text, isEditing]
  );

  // Handle drag start for moving (supports pointer and mouse events)
  const handleDragPointerOrMouseDown = useCallback(
    (e: React.PointerEvent | React.MouseEvent) => {
      if (isEditing) return;
      e.stopPropagation();
      if (e.button === 0 && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        onDragStart(note.id, e.clientX, e.clientY);
      }
    },
    [note.id, isEditing, onDragStart]
  );

  const handleResizePointerDown = useCallback(
    (clientX: number, clientY: number, handle: ResizeHandle) => {
      if (isEditing) return;
      onResizeStart(note.id, clientX, clientY, note.w, note.h, handle);
    },
    [note.id, isEditing, onResizeStart, note.w, note.h]
  );

  // Commit edit
  const commitEdit = useCallback(() => {
    if (isEditing) {
      board.updateObject(note.id, { text: editText });
      setIsEditing(false);
    }
  }, [note.id, editText, isEditing, board]);

  // Handle keyboard in edit mode
  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === 'Escape') {
        setEditText(note.text); // Revert
        setIsEditing(false);
      } else if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        commitEdit();
      }
    },
    [note.text, commitEdit]
  );

  // Handle blur
  const handleBlur = useCallback(() => {
    commitEdit();
  }, [commitEdit]);

  // Color picker
  const handleColorChange = useCallback(
    (color: string) => {
      setNoteColor(color);
      board.updateObject(note.id, { color });
    },
    [note.id, board]
  );

  // Selection highlight
  const selectionStyle = isSelected
    ? {
        filter: 'drop-shadow(0 0 0 2px var(--accent)) drop-shadow(0 0 0 4px var(--selection-halo-bg))',
      }
    : {};

  // Render resize handles at all 4 corners
  const renderResizeHandles = () => {
    if (!isSelected || isEditing) return null;
    return (
      <ResizeHandles
        width={note.w}
        height={note.h}
        scale={scale}
        onResizeStart={handleResizePointerDown}
      />
    );
  };

  return (
    <g
      className="sticky-note-group"
      data-object-id={note.id}
      transform={`translate(${note.x}, ${note.y})`}
      onClick={handleClick}
      onDoubleClick={handleDoubleClick}
      onPointerDown={handleDragPointerOrMouseDown}
      onMouseDown={handleDragPointerOrMouseDown}
      style={{
        cursor: isEditing ? 'text' : 'move',
        ...({ '--text-secondary': '#374151' } as React.CSSProperties),
        ...selectionStyle,
      }}
    >
      {/* Sticky note background */}
      <rect
        className="sticky-note-surface"
        x={0}
        y={0}
        width={note.w}
        height={note.h}
        rx={4}
        fill={noteColor}
        strokeWidth={1}
        style={{
          stroke: 'var(--sticky-stroke)',
          filter: 'drop-shadow(var(--shadow-note))',
        }}
      />
      {/* Top bar with color picker (on hover) */}
      <rect
        data-sticky-header="true"
        x={0}
        y={0}
        width={note.w}
        height={28}
        rx={4}
        ry={0}
        style={{ fill: 'var(--sticky-header-overlay)' }}
      />
      {/* Color indicator dot */}
      <circle
        className="sticky-note-surface"
        cx={12}
        cy={14}
        r={6}
        fill={noteColor}
        strokeWidth={2}
        style={{ cursor: 'pointer', stroke: 'var(--avatar-ring)' }}
        onPointerDown={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          const currentIndex = COLORS.indexOf(noteColor);
          const nextColor = COLORS[(currentIndex + 1) % COLORS.length];
          handleColorChange(nextColor);
        }}
      />
      {/* Delete button (top right) */}
      {isSelected && !isEditing && (
        <g
          transform={`translate(${note.w - 28}, 4)`}
          onPointerDown={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            board.deleteObject(note.id);
          }}
          style={{ cursor: 'pointer' }}
        >
          <circle
            cx={12}
            cy={12}
            r={10}
            strokeWidth={1}
            style={{ fill: 'var(--sticky-delete-bg)', stroke: 'var(--danger)' }}
          />
          <line x1={8} y1={8} x2={16} y2={16} strokeWidth={2} strokeLinecap="round" style={{ stroke: 'var(--danger)' }} />
          <line x1={16} y1={8} x2={8} y2={16} strokeWidth={2} strokeLinecap="round" style={{ stroke: 'var(--danger)' }} />
        </g>
      )}
      {/* Note text / inline editor */}
      <foreignObject
        x={8}
        y={32}
        width={Math.max(1, note.w - 16)}
        height={Math.max(1, note.h - 40)}
        style={{ pointerEvents: isEditing ? 'auto' : 'none', overflow: 'hidden' }}
      >
        {isEditing ? (
          <textarea
            ref={textAreaRef}
            className="sticky-note-textarea"
            value={editText}
            onChange={(e) => setEditText(e.target.value)}
            onKeyDown={handleKeyDown}
            onBlur={handleBlur}
            placeholder="Double-click to edit..."
            style={{
              width: '100%',
              height: '100%',
              padding: '4px 0',
              border: 'none',
              resize: 'none',
              fontFamily: '"Cormorant Garamond", Georgia, serif',
              fontSize: '16px',
              lineHeight: '1.5',
              backgroundColor: noteColor,
              outline: 'none',
              color: 'var(--note-text)',
              caretColor: 'var(--note-text)',
              colorScheme: 'light',
              boxSizing: 'border-box',
            }}
            spellCheck={false}
          />
        ) : (
          <div
            style={{
              width: '100%',
              height: '100%',
              padding: '4px 0',
              fontFamily: '"Cormorant Garamond", Georgia, serif',
              fontSize: '16px',
              lineHeight: '1.5',
              color: note.text ? 'var(--note-text)' : 'var(--text-secondary)',
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word',
              overflow: 'hidden',
            }}
          >
            {note.text || 'Double-click to edit...'}
          </div>
        )}
      </foreignObject>
      {/* Resize handles (all 4 corners) */}
      {renderResizeHandles()}
    </g>
  );
}
