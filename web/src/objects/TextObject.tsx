/**
 * Text Object Component
 * Renders a text label with move, resize (all 4 corners), and double-click to edit text
 */

import { useRef, useState, useCallback } from 'react';
import { getBoard } from '../board';
import type { TextObject } from '../board/types';

interface TextObjectProps {
  textObj: TextObject;
  boardId: string;
  isSelected: boolean;
  onSelect: (id: string) => void;
  onDragStart: (id: string, clientX: number, clientY: number) => void;
  onResizeStart: (id: string, clientX: number, clientY: number, startW: number, startH: number, handle: 'se' | 'sw' | 'ne' | 'nw') => void;
}

const DEFAULT_FONT_SIZE = 16;
const DEFAULT_FONT_FAMILY = 'system-ui, -apple-system, sans-serif';
const HANDLE_SIZE = 12;

export function TextObjectComponent({
  textObj,
  boardId,
  isSelected,
  onSelect,
  onDragStart,
  onResizeStart,
}: TextObjectProps) {
  const board = getBoard(boardId);
  const textAreaRef = useRef<HTMLTextAreaElement>(null);
  const [isEditing, setIsEditing] = useState(false);
  const [editText, setEditText] = useState(textObj.text);
  const [editFontSize, setEditFontSize] = useState(textObj.fontSize || DEFAULT_FONT_SIZE);
  const [editFontFamily, setEditFontFamily] = useState(textObj.fontFamily || DEFAULT_FONT_FAMILY);
  const [editColor, setEditColor] = useState(textObj.color);

  const handleClick = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      if (!isEditing) {
        onSelect(textObj.id);
      }
    },
    [textObj.id, isEditing, onSelect]
  );

  const handleDoubleClick = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      if (!isEditing) {
        setEditText(textObj.text);
        setIsEditing(true);
        setTimeout(() => textAreaRef.current?.focus(), 0);
      }
    },
    [textObj.text, isEditing]
  );

  const handleMouseDown = useCallback(
    (e: React.MouseEvent) => {
      if (isEditing) return;
      e.stopPropagation();
      if (e.button === 0 && !e.shiftKey && !e.altKey && !e.ctrlKey) {
        e.preventDefault();
        onDragStart(textObj.id, e.clientX, e.clientY);
      }
    },
    [textObj.id, isEditing, onDragStart]
  );

  const createResizeHandler = useCallback(
    (handle: 'se' | 'sw' | 'ne' | 'nw') => (e: React.MouseEvent) => {
      if (isEditing) return;
      e.stopPropagation();
      e.preventDefault();
      onResizeStart(textObj.id, e.clientX, e.clientY, textObj.w, textObj.h, handle);
    },
    [textObj.id, isEditing, onResizeStart, textObj.w, textObj.h]
  );

  const commitEdit = useCallback(() => {
    if (isEditing) {
      board.updateObject(textObj.id, {
        text: editText,
        fontSize: editFontSize,
        fontFamily: editFontFamily,
        color: editColor,
      });
      setIsEditing(false);
    }
  }, [textObj.id, isEditing, editText, editFontSize, editFontFamily, editColor, board]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === 'Escape') {
        setEditText(textObj.text);
        setEditFontSize(textObj.fontSize || DEFAULT_FONT_SIZE);
        setEditFontFamily(textObj.fontFamily || DEFAULT_FONT_FAMILY);
        setEditColor(textObj.color);
        setIsEditing(false);
      } else if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        commitEdit();
      }
    },
    [textObj.text, textObj.fontSize, textObj.fontFamily, textObj.color, commitEdit]
  );

  const handleBlur = useCallback(() => {
    commitEdit();
  }, [commitEdit]);

  // Selection highlight
  const selectionStyle = isSelected
    ? {
        filter: 'drop-shadow(0 0 0 2px #1F9A83) drop-shadow(0 0 0 4px white)',
      }
    : {};

  // Render resize handles at all 4 corners
  const renderResizeHandles = () => {
    if (!isSelected || isEditing) return null;

    const halfHandle = HANDLE_SIZE / 2;
    return (
      <>
        {/* Bottom-right (se) */}
        <g
          transform={`translate(${textObj.w - halfHandle}, ${textObj.h - halfHandle})`}
          style={{ cursor: 'se-resize' }}
          onMouseDown={createResizeHandler('se')}
        >
          <rect x={-halfHandle} y={-halfHandle} width={HANDLE_SIZE} height={HANDLE_SIZE} fill="#1F9A83" />
        </g>
        {/* Bottom-left (sw) */}
        <g
          transform={`translate(${halfHandle}, ${textObj.h - halfHandle})`}
          style={{ cursor: 'sw-resize' }}
          onMouseDown={createResizeHandler('sw')}
        >
          <rect x={-halfHandle} y={-halfHandle} width={HANDLE_SIZE} height={HANDLE_SIZE} fill="#1F9A83" />
        </g>
        {/* Top-right (ne) */}
        <g
          transform={`translate(${textObj.w - halfHandle}, ${halfHandle})`}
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
      transform={`translate(${textObj.x}, ${textObj.y})`}
      onClick={handleClick}
      onDoubleClick={handleDoubleClick}
      onMouseDown={handleMouseDown}
      style={{ cursor: isEditing ? 'text' : 'move', ...selectionStyle }}
    >
      {/* Background rect for hit testing and sizing */}
      <rect
        x={0}
        y={0}
        width={textObj.w}
        height={textObj.h}
        fill="transparent"
        stroke="transparent"
      />

      {/* Edit mode */}
      {isEditing ? (
        <foreignObject
          x={0}
          y={0}
          width={textObj.w}
          height={textObj.h}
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
              padding: '8px',
              resize: 'none',
              fontFamily: editFontFamily,
              fontSize: `${editFontSize}px`,
              lineHeight: '1.4',
              background: 'rgba(255,255,255,0.9)',
              outline: 'none',
              color: editColor,
              boxSizing: 'border-box',
              border: '1px solid #1F9A83',
              borderRadius: '4px',
            }}
            spellCheck={false}
          />
        </foreignObject>
      ) : (
        <>
          {/* Text display */}
          <foreignObject
            x={0}
            y={0}
            width={textObj.w}
            height={textObj.h}
            style={{ pointerEvents: 'none', overflow: 'hidden' }}
          >
            <div
              style={{
                width: '100%',
                height: '100%',
                padding: '8px',
                fontFamily: textObj.fontFamily,
                fontSize: `${textObj.fontSize}px`,
                lineHeight: '1.4',
                color: textObj.color,
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-word',
                overflow: 'hidden',
              }}
            >
              {textObj.text || 'Double-click to edit...'}
            </div>
          </foreignObject>
        </>
      )}

      {/* Resize handles (all 4 corners) */}
      {renderResizeHandles()}
    </g>
  );
}