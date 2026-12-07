/**
 * Sticky Note Component
 * Renders a sticky note on the canvas with double-click to edit
 */

import { useRef, useState, useCallback } from 'react';
import { getBoard } from '../board';
import type { StickyNote } from '../board/types';

interface StickyNoteProps {
  note: StickyNote;
  boardId: string;
  isSelected: boolean;
  onSelect: (id: string) => void;
  onDragStart: (id: string, clientX: number, clientY: number) => void;
  onResizeStart: (id: string, clientX: number, clientY: number, startW: number, startH: number, handle: 'se' | 'sw' | 'ne' | 'nw') => void;
}

const COLORS = ['#FFF9B0', '#FFD6A5', '#A0D2EB', '#B5EAD7', '#FFB5BA', '#C7CEEA'];
const HANDLE_SIZE = 12;

export function StickyNoteComponent({
  note,
  boardId,
  isSelected,
  onSelect,
  onDragStart,
  onResizeStart,
}: StickyNoteProps) {
  const board = getBoard(boardId);
  const textAreaRef = useRef<HTMLTextAreaElement>(null);
  const [isEditing, setIsEditing] = useState(false);
  const [editText, setEditText] = useState(note.text);
  const [noteColor, setNoteColor] = useState(note.color);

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

  // Handle drag start for moving
  const handleMouseDown = useCallback(
    (e: React.MouseEvent) => {
      if (isEditing) return;
      e.stopPropagation();
      if (e.button === 0 && !e.shiftKey && !e.altKey && !e.ctrlKey) {
        e.preventDefault();
        onDragStart(note.id, e.clientX, e.clientY);
      }
    },
    [note.id, isEditing, onDragStart]
  );

  const createResizeHandler = useCallback(
    (handle: 'se' | 'sw' | 'ne' | 'nw') => (e: React.MouseEvent) => {
      if (isEditing) return;
      e.stopPropagation();
      e.preventDefault();
      onResizeStart(note.id, e.clientX, e.clientY, note.w, note.h, handle);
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

  // Render edit mode
  if (isEditing) {
    return (
      <foreignObject
        x={note.x}
        y={note.y}
        width={note.w}
        height={note.h}
        style={{ pointerEvents: 'auto' }}
      >
        <textarea
          ref={textAreaRef}
          value={editText}
          onChange={(e) => setEditText(e.target.value)}
          onKeyDown={handleKeyDown}
          onBlur={handleBlur}
          style={{
            width: '100%',
            height: '100%',
            padding: '12px',
            border: 'none',
            resize: 'none',
            fontFamily: 'inherit',
            fontSize: '14px',
            lineHeight: '1.5',
            background: 'transparent',
            outline: 'none',
            color: '#1B2B28',
            boxSizing: 'border-box',
          }}
          spellCheck={false}
        />
      </foreignObject>
    );
  }

  // Selection highlight
  const selectionStyle = isSelected
    ? {
        filter: 'drop-shadow(0 0 0 2px #1F9A83) drop-shadow(0 0 0 4px white)',
      }
    : {};

  // Render resize handles at all 4 corners
  const renderResizeHandles = () => {
    if (!isSelected) return null;

    const halfHandle = HANDLE_SIZE / 2;
    return (
      <>
        {/* Bottom-right (se) */}
        <g
          transform={`translate(${note.w - halfHandle}, ${note.h - halfHandle})`}
          style={{ cursor: 'se-resize' }}
          onMouseDown={createResizeHandler('se')}
        >
          <rect x={-halfHandle} y={-halfHandle} width={HANDLE_SIZE} height={HANDLE_SIZE} fill="#1F9A83" />
        </g>
        {/* Bottom-left (sw) */}
        <g
          transform={`translate(${halfHandle}, ${note.h - halfHandle})`}
          style={{ cursor: 'sw-resize' }}
          onMouseDown={createResizeHandler('sw')}
        >
          <rect x={-halfHandle} y={-halfHandle} width={HANDLE_SIZE} height={HANDLE_SIZE} fill="#1F9A83" />
        </g>
        {/* Top-right (ne) */}
        <g
          transform={`translate(${note.w - halfHandle}, ${halfHandle})`}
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
      transform={`translate(${note.x}, ${note.y})`}
      onClick={handleClick}
      onDoubleClick={handleDoubleClick}
      onMouseDown={handleMouseDown}
      style={{ cursor: isEditing ? 'text' : 'move', ...selectionStyle }}
    >
      {/* Sticky note background */}
      <rect
        x={0}
        y={0}
        width={note.w}
        height={note.h}
        rx={4}
        fill={noteColor}
        stroke="#E0E0E0"
        strokeWidth={1}
        style={{ boxShadow: '0 2px 8px rgba(0,0,0,0.1)' }}
      />
      {/* Top bar with color picker (on hover) */}
      <rect x={0} y={0} width={note.w} height={28} rx={4} ry={0} fill="rgba(0,0,0,0.03)" />
      {/* Color indicator dot */}
      <circle
        cx={12}
        cy={14}
        r={6}
        fill={noteColor}
        stroke="white"
        strokeWidth={2}
        style={{ cursor: 'pointer' }}
        onClick={(e) => {
          e.stopPropagation();
          const currentIndex = COLORS.indexOf(noteColor);
          const nextColor = COLORS[(currentIndex + 1) % COLORS.length];
          handleColorChange(nextColor);
        }}
      />
      {/* Delete button (top right) */}
      {isSelected && (
        <g
          transform={`translate(${note.w - 28}, 4)`}
          onClick={(e) => {
            e.stopPropagation();
            board.deleteObject(note.id);
          }}
          style={{ cursor: 'pointer' }}
        >
          <circle cx={12} cy={12} r={10} fill="rgba(255,255,255,0.9)" stroke="#FF6B6B" strokeWidth={1} />
          <line x1={8} y1={8} x2={16} y2={16} stroke="#FF6B6B" strokeWidth={2} strokeLinecap="round" />
          <line x1={16} y1={8} x2={8} y2={16} stroke="#FF6B6B" strokeWidth={2} strokeLinecap="round" />
        </g>
      )}
      {/* Note text */}
      <foreignObject
        x={8}
        y={32}
        width={note.w - 16}
        height={note.h - 40}
        style={{ pointerEvents: 'none', overflow: 'hidden' }}
      >
        <div
          style={{
            width: '100%',
            height: '100%',
            padding: '4px 0',
            fontFamily: '"Cormorant Garamond", Georgia, serif',
            fontSize: '16px',
            lineHeight: '1.5',
            color: '#1B2B28',
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-word',
            overflow: 'hidden',
          }}
        >
          {note.text || 'Double-click to edit...'}
        </div>
      </foreignObject>
      {/* Resize handles (all 4 corners) */}
      {renderResizeHandles()}
    </g>
  );
}
