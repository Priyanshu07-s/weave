/**
 * AI Organize Preview Components
 * 1. AIOrganizePreview: renders ghost columns/notes in canvas coordinates under the Canvas transform
 * 2. AIOrganizeActionBar: screen-fixed Accept / Discard overlay bar
 * Does NOT write to the Yjs document - purely visual.
 */

import { useMemo } from 'react';
import type { StickyNote } from './types';
import type { OrganizeLayoutResult } from './organizeLayout';
import { getRenderObjectColor, type Theme } from '../theme';

export interface AIColumn {
  title: string;
  noteIds: string[];
}

export interface AIOrganizePreviewProps {
  layout: OrganizeLayoutResult;
  stickyNotes: StickyNote[];
  theme?: Theme;
  onDiscard: () => void;
}

export interface AIOrganizeActionBarProps {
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

export function AIOrganizePreview({
  layout,
  stickyNotes,
  theme = 'light',
  onDiscard,
}: AIOrganizePreviewProps) {
  const noteMap = useMemo(() => {
    const map = new Map<string, StickyNote>();
    stickyNotes.forEach((note) => map.set(note.id, note));
    return map;
  }, [stickyNotes]);

  if (layout.columns.length === 0) return null;

  return (
    <g className="ai-organize-preview" pointerEvents="none">
      {/* Clickable canvas backdrop to discard */}
      <rect
        x={layout.bounds.x - 10000}
        y={layout.bounds.y - 10000}
        width={layout.bounds.w + 20000}
        height={layout.bounds.h + 20000}
        style={{ fill: 'var(--preview-backdrop)' }}
        pointerEvents="all"
        onClick={onDiscard}
      />

      {layout.columns.map((col, colIndex) => {
        const baseColor = COLUMN_COLORS[colIndex % COLUMN_COLORS.length];
        const color = getRenderObjectColor(baseColor, theme);
        return (
          <g key={`${colIndex}-${col.title}`}>
            {/* Column dashed container */}
            <rect
              x={col.x}
              y={col.y}
              width={col.w}
              height={col.h}
              rx={12}
              stroke={color}
              strokeWidth={2}
              strokeDasharray="8,4"
              style={{
                fill: 'var(--preview-column-bg)',
                filter: 'drop-shadow(0 8px 24px rgba(0,0,0,0.18))',
              }}
            />

            {/* Column title header box */}
            <rect
              x={col.titleBox.x}
              y={col.titleBox.y}
              width={col.titleBox.w}
              height={col.titleBox.h}
              rx={12}
              fill={color}
              opacity={0.14}
            />

            {/* Column title wrapped/truncated cleanly within column width */}
            <foreignObject
              x={col.titleBox.x + 8}
              y={col.titleBox.y + 4}
              width={Math.max(1, col.titleBox.w - 44)}
              height={Math.max(1, col.titleBox.h - 8)}
              style={{ pointerEvents: 'none' }}
            >
              <div
                title={col.title}
                style={{
                  width: '100%',
                  height: '100%',
                  display: 'flex',
                  alignItems: 'center',
                  fontSize: '15px',
                  fontWeight: 600,
                  color,
                  fontFamily: 'system-ui, -apple-system, sans-serif',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {col.title}
              </div>
            </foreignObject>

            {/* Note count badge */}
            <text
              x={col.titleBox.x + col.titleBox.w - 14}
              y={col.titleBox.y + col.titleBox.h / 2 + 1}
              textAnchor="end"
              dominantBaseline="middle"
              fontSize="12"
              fill={color}
              fontFamily="system-ui, -apple-system, sans-serif"
              opacity={0.75}
            >
              {col.notes.length}
            </text>

            {/* Ghost sticky notes using real w/h */}
            {col.notes.map((placedNote) => {
              const sourceNote = noteMap.get(placedNote.id);
              if (!sourceNote) return null;
              return (
                <g key={placedNote.id} transform={`translate(${placedNote.x}, ${placedNote.y})`}>
                  <rect
                    className="sticky-note-surface"
                    x={0}
                    y={0}
                    width={placedNote.w}
                    height={placedNote.h}
                    rx={4}
                    fill={sourceNote.color}
                    opacity={0.82}
                    strokeWidth={1}
                    style={{
                      stroke: 'var(--preview-note-stroke)',
                      filter: 'drop-shadow(0 2px 8px rgba(0,0,0,0.12))',
                    }}
                  />
                  <path
                    d={`M${Math.max(0, placedNote.w - 16)} 0 L${placedNote.w} 0 L${placedNote.w} 16 Z`}
                    style={{ fill: 'var(--preview-note-fold)' }}
                  />
                  <foreignObject
                    x={12}
                    y={12}
                    width={Math.max(1, placedNote.w - 24)}
                    height={Math.max(1, placedNote.h - 24)}
                    style={{
                      pointerEvents: 'none',
                      ...({ '--text-secondary': '#374151' } as React.CSSProperties),
                    }}
                  >
                    <div
                      style={{
                        fontSize: '13px',
                        lineHeight: '1.4',
                        color: sourceNote.text ? 'var(--note-text)' : 'var(--text-secondary)',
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
                      {sourceNote.text || '(empty)'}
                    </div>
                  </foreignObject>
                </g>
              );
            })}
          </g>
        );
      })}
    </g>
  );
}

/**
 * Screen-fixed Accept / Discard bar shown while AI preview is active.
 */
export function AIOrganizeActionBar({ onAccept, onDiscard }: AIOrganizeActionBarProps) {
  return (
    <div
      className="ai-organize-action-bar"
      role="dialog"
      aria-label="AI organize preview actions"
      style={{
        position: 'fixed',
        bottom: '56px',
        left: '50%',
        transform: 'translateX(-50%)',
        zIndex: 1000,
        display: 'flex',
        alignItems: 'center',
        gap: '12px',
        padding: '10px 16px',
        background: 'var(--action-bar-bg)',
        border: '1px solid var(--border-color)',
        borderRadius: '12px',
        boxShadow: 'var(--shadow-md)',
        fontFamily: 'system-ui, -apple-system, sans-serif',
      }}
    >
      <span style={{ fontSize: '13px', color: 'var(--text-primary)', fontWeight: 500 }}>
        Preview AI layout
      </span>
      <button
        type="button"
        onClick={onDiscard}
        style={{
          padding: '8px 16px',
          borderRadius: '8px',
          border: '1px solid var(--border-input)',
          background: 'var(--bg-surface-elevated)',
          color: 'var(--text-primary)',
          fontSize: '13px',
          fontWeight: 500,
          cursor: 'pointer',
        }}
      >
        Discard (Esc)
      </button>
      <button
        type="button"
        onClick={onAccept}
        style={{
          padding: '8px 16px',
          borderRadius: '8px',
          border: 'none',
          background: 'var(--accent-bg)',
          color: 'var(--accent-on-bg)',
          fontSize: '13px',
          fontWeight: 600,
          cursor: 'pointer',
        }}
      >
        Accept
      </button>
    </div>
  );
}
