/**
 * AI Organize Preview Component
 * Renders a ghost preview of the proposed column layout
 * Does NOT write to the Yjs document - purely visual
 */

import { useMemo } from 'react';
import type { StickyNote } from '../board/types';

export interface AIColumn {
  title: string;
  noteIds: string[];
}

export interface AIOrganizePreviewProps {
  columns: AIColumn[];
  stickyNotes: StickyNote[];
  transform: { x: number; y: number; scale: number };
  onAccept: () => void;
  onDiscard: () => void;
}

const COLUMN_COLORS = [
  '#1F9A83', // teal
  '#F0A500', // amber
  '#FF6B6B', // red
  '#4ECDC4', // cyan
  '#9B59B6', // purple
];

const COLUMN_GAP = 40;
const NOTE_GAP = 20;
const COLUMN_PADDING = 20;
const TITLE_HEIGHT = 40;
const MAX_NOTE_WIDTH = 220;
const NOTE_HEIGHT = 140;

export function AIOrganizePreview({
  columns,
  stickyNotes,
  transform,
  onAccept,
  onDiscard,
}: AIOrganizePreviewProps) {
  // Create a map for quick lookup
  const noteMap = useMemo(() => {
    const map = new Map<string, StickyNote>();
    stickyNotes.forEach(note => map.set(note.id, note));
    return map;
  }, [stickyNotes]);

  // Calculate layout for ghost preview
  const layout = useMemo(() => {
    let currentX = 0;
    const columnLayouts = columns.map((col, colIndex) => {
      const validNotes = col.noteIds
        .map(id => noteMap.get(id))
        .filter((note): note is StickyNote => note !== undefined);

      const columnWidth = Math.max(280, MAX_NOTE_WIDTH + COLUMN_PADDING * 2);
      const columnHeight = TITLE_HEIGHT + NOTE_GAP + validNotes.length * (NOTE_HEIGHT + NOTE_GAP) + COLUMN_PADDING;

      const notesLayout = validNotes.map((note, noteIndex) => ({
        note,
        x: currentX + COLUMN_PADDING,
        y: COLUMN_PADDING + TITLE_HEIGHT + NOTE_GAP + noteIndex * (NOTE_HEIGHT + NOTE_GAP),
        w: MAX_NOTE_WIDTH,
        h: NOTE_HEIGHT,
      }));

      const result = {
        title: col.title,
        x: currentX,
        y: 0,
        w: columnWidth,
        h: columnHeight,
        color: COLUMN_COLORS[colIndex % COLUMN_COLORS.length],
        notes: notesLayout,
      };

      currentX += columnWidth + COLUMN_GAP;
      return result;
    });

    return { columns: columnLayouts, totalWidth: currentX - COLUMN_GAP };
  }, [columns, noteMap]);

  // Center the preview on screen
  const centerX = -transform.x / transform.scale;
  const centerY = -transform.y / transform.scale;
  const startX = centerX - layout.totalWidth / 2;
  const startY = centerY - 200; // Approximate center

  if (columns.length === 0) return null;

  return (
    <g className="ai-organize-preview" pointerEvents="none">
      {/* Background overlay */}
      <rect
        x="-9999"
        y="-9999"
        width="19998"
        height="19998"
        fill="rgba(0,0,0,0.15)"
        pointerEvents="all"
        onClick={onDiscard}
      />

      {/* Columns */}
      {layout.columns.map((col, colIndex) => (
        <g key={colIndex} transform={`translate(${startX + col.x}, ${startY + col.y})`}>
          {/* Column background */}
          <rect
            x="0"
            y="0"
            width={col.w}
            height={col.h}
            rx="12"
            fill="rgba(255,255,255,0.95)"
            stroke={col.color}
            strokeWidth="2"
            strokeDasharray="8,4"
            filter="drop-shadow(0 8px 24px rgba(0,0,0,0.12))"
          />

          {/* Column title background */}
          <rect
            x="0"
            y="0"
            width={col.w}
            height={TITLE_HEIGHT}
            rx="12"
            ry="0"
            fill={col.color}
            opacity="0.15"
          />

          {/* Column title */}
          <text
            x={col.w / 2}
            y={TITLE_HEIGHT / 2 + 5}
            textAnchor="middle"
            dominantBaseline="middle"
            fontSize="14"
            fontWeight="600"
            fill={col.color}
            fontFamily="system-ui, -apple-system, sans-serif"
          >
            {col.title}
          </text>

          {/* Note count badge */}
          <text
            x={col.w - 16}
            y={TITLE_HEIGHT / 2 + 4}
            textAnchor="end"
            dominantBaseline="middle"
            fontSize="11"
            fill={col.color}
            fontFamily="system-ui, -apple-system, sans-serif"
            opacity="0.7"
          >
            {col.notes.length}
          </text>

          {/* Ghost sticky notes */}
          {col.notes.map((noteLayout) => (
            <g key={noteLayout.note.id} transform={`translate(${noteLayout.x}, ${noteLayout.y})`}>
              {/* Sticky note background */}
              <rect
                x="0"
                y="0"
                width={noteLayout.w}
                height={noteLayout.h}
                rx="4"
                fill={noteLayout.note.color}
                opacity="0.7"
                stroke="rgba(0,0,0,0.1)"
                strokeWidth="1"
                filter="drop-shadow(0 2px 8px rgba(0,0,0,0.08))"
              />

              {/* Sticky note top fold */}
              <path
                d={`M${noteLayout.w - 16} 0 L${noteLayout.w} 0 L${noteLayout.w} 16 Z`}
                fill="rgba(0,0,0,0.05)"
              />

              {/* Sticky note text preview */}
              <foreignObject
                x="12"
                y="12"
                width={noteLayout.w - 24}
                height={noteLayout.h - 24}
                style={{ pointerEvents: 'none' }}
              >
                <div
                  style={{
                    fontSize: '13px',
                    lineHeight: '1.4',
                    color: 'rgba(0,0,0,0.8)',
                    fontFamily: 'system-ui, -apple-system, sans-serif',
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-word',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    display: '-webkit-box',
                    WebkitLineClamp: 6,
                    WebkitBoxOrient: 'vertical',
                  }}
                >
                  {noteLayout.note.text || '(empty)'}
                </div>
              </foreignObject>
            </g>
          ))}
        </g>
      ))}

      {/* Accept/Discard buttons */}
      <g
        transform={`translate(${startX + layout.totalWidth / 2 - 140}, ${startY + Math.max(...layout.columns.map(c => c.h)) + 30})`}
        pointerEvents="all"
      >
        {/* Discard button */}
        <g transform="translate(0, 0)" onClick={onDiscard} style={{ cursor: 'pointer' }}>
          <rect
            x="0"
            y="0"
            width="120"
            height="40"
            rx="8"
            fill="white"
            stroke="#ddd"
            strokeWidth="1"
            filter="drop-shadow(0 2px 8px rgba(0,0,0,0.1))"
          />
          <text
            x="60"
            y="25"
            textAnchor="middle"
            dominantBaseline="middle"
            fontSize="13"
            fontWeight="500"
            fill="#666"
            fontFamily="system-ui, -apple-system, sans-serif"
          >
            Discard
          </text>
        </g>

        {/* Accept button */}
        <g transform="translate(160, 0)" onClick={onAccept} style={{ cursor: 'pointer' }}>
          <rect
            x="0"
            y="0"
            width="120"
            height="40"
            rx="8"
            fill="#1F9A83"
            filter="drop-shadow(0 2px 8px rgba(31,154,131,0.3))"
          />
          <text
            x="60"
            y="25"
            textAnchor="middle"
            dominantBaseline="middle"
            fontSize="13"
            fontWeight="600"
            fill="white"
            fontFamily="system-ui, -apple-system, sans-serif"
          >
            Accept
          </text>
        </g>
      </g>
    </g>
  );
}