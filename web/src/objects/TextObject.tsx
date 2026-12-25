/**
 * Text Object Component
 * Renders a text label with move, resize (all 4 corners), and double-click to edit text
 */

import { useRef, useState, useCallback, useEffect } from 'react';
import { getBoard } from '../board';
import type { TextObject } from '../board/types';
import { ResizeHandles, type ResizeHandle } from './ResizeHandles';
import { getRenderObjectColor, type Theme } from '../theme';

interface TextObjectProps {
  textObj: TextObject;
  boardId: string;
  isSelected: boolean;
  scale?: number;
  theme?: Theme;
  onSelect: (id: string) => void;
  onDragStart: (id: string, clientX: number, clientY: number) => void;
  onResizeStart: (id: string, clientX: number, clientY: number, startW: number, startH: number, handle: ResizeHandle) => void;
}

const DEFAULT_FONT_SIZE = 16;
const DEFAULT_FONT_FAMILY = 'system-ui, -apple-system, sans-serif';

export function TextObjectComponent({
  textObj,
  boardId,
  isSelected,
  scale = 1,
  theme = 'light',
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

  useEffect(() => {
    setEditColor(textObj.color);
  }, [textObj.color]);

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

  const handleDragPointerOrMouseDown = useCallback(
    (e: React.PointerEvent | React.MouseEvent) => {
      if (isEditing) return;
      e.stopPropagation();
      if (e.button === 0 && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        onDragStart(textObj.id, e.clientX, e.clientY);
      }
    },
    [textObj.id, isEditing, onDragStart]
  );

  const handleResizePointerDown = useCallback(
    (clientX: number, clientY: number, handle: ResizeHandle) => {
      if (isEditing) return;
      onResizeStart(textObj.id, clientX, clientY, textObj.w, textObj.h, handle);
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
        filter: 'drop-shadow(0 0 0 2px var(--accent)) drop-shadow(0 0 0 4px var(--selection-halo-bg))',
      }
    : {};
  const resolveTextColor = (color: string | undefined) => {
    if (!color || color.toLowerCase() === '#1f2328') {
      return 'var(--text-on-canvas)';
    }
    return getRenderObjectColor(color, theme);
  };
  const displayColor = resolveTextColor(textObj.color);
  const displayEditColor = resolveTextColor(editColor);

  // Render resize handles at all 4 corners
  const renderResizeHandles = () => {
    if (!isSelected || isEditing) return null;
    return (
      <ResizeHandles
        width={textObj.w}
        height={textObj.h}
        scale={scale}
        onResizeStart={handleResizePointerDown}
      />
    );
  };

  return (
    <g
      data-object-id={textObj.id}
      transform={`translate(${textObj.x}, ${textObj.y})`}
      onClick={handleClick}
      onDoubleClick={handleDoubleClick}
      onPointerDown={handleDragPointerOrMouseDown}
      onMouseDown={handleDragPointerOrMouseDown}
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
            className="text-object-textarea"
            value={editText}
            onChange={(e) => setEditText(e.target.value)}
            onKeyDown={handleKeyDown}
            onBlur={handleBlur}
            placeholder="Double-click to edit..."
            style={{
              width: '100%',
              height: '100%',
              padding: '8px',
              resize: 'none',
              fontFamily: editFontFamily,
              fontSize: `${editFontSize}px`,
              lineHeight: '1.4',
              backgroundColor: 'var(--input-bg)',
              outline: 'none',
              color: displayEditColor,
              caretColor: displayEditColor,
              colorScheme: theme,
              boxSizing: 'border-box',
              border: '1px solid var(--accent)',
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
                color: textObj.text ? displayColor : 'var(--text-secondary)',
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