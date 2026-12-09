/**
 * Roadmap Component
 * Converts sticky notes to roadmap items with Kanban-style columns
 * AI "Notes to Roadmap" feature
 */

import { useState, useCallback, useMemo } from 'react';
import { getBoard } from '../board';
import type { StickyNote } from '../board/types';

export type RoadmapStatus = 'todo' | 'in-progress' | 'done';

export interface RoadmapItem {
  id: string;
  text: string;
  status: RoadmapStatus;
  color: string;
  createdAt: number;
  updatedAt: number;
  sourceNoteId?: string; // Reference to original sticky note
}

interface RoadmapColumn {
  status: RoadmapStatus;
  label: string;
  items: RoadmapItem[];
}

const STATUS_LABELS: Record<RoadmapStatus, string> = {
  'todo': 'To Do',
  'in-progress': 'In Progress',
  'done': 'Done',
};

const STATUS_COLORS: Record<RoadmapStatus, string> = {
  'todo': '#FF6B6B',
  'in-progress': '#F0A500',
  'done': '#1F9A83',
};

const ROADMAP_COLUMNS: RoadmapStatus[] = ['todo', 'in-progress', 'done'];

export function RoadmapPanel({
  boardId,
  stickyNotes,
  onConvertToRoadmap,
  onClose,
}: {
  boardId: string;
  stickyNotes: StickyNote[];
  onConvertToRoadmap: (noteId: string, item: Omit<RoadmapItem, 'id' | 'createdAt' | 'updatedAt'>) => void;
  onClose: () => void;
}) {
  const [roadmapItems, setRoadmapItems] = useState<RoadmapItem[]>([]);
  const [isOpen, setIsOpen] = useState(true);

  // Load roadmap items from board (stored as a special map)
  const loadRoadmapItems = useCallback(() => {
    const board = getBoard(boardId);
    const roadmapMap = board.doc.getMap<RoadmapItem>('roadmap');
    const items: RoadmapItem[] = [];
    roadmapMap.forEach((value) => items.push(value));
    setRoadmapItems(items);
  }, [boardId]);

  // Initialize on mount
  const [initialized, setInitialized] = useState(false);
  if (!initialized) {
    loadRoadmapItems();
    setInitialized(true);
  }

  // Group items by status
  const columns = useMemo((): RoadmapColumn[] => {
    return ROADMAP_COLUMNS.map((status) => ({
      status,
      label: STATUS_LABELS[status],
      items: roadmapItems.filter((item) => item.status === status).sort((a, b) => a.updatedAt - b.updatedAt),
    }));
  }, [roadmapItems]);

  // Add new roadmap item
  const addRoadmapItem = useCallback((text: string, status: RoadmapStatus = 'todo', color: string = '#FFF9B0', sourceNoteId?: string) => {
    const board = getBoard(boardId);
    const roadmapMap = board.doc.getMap<RoadmapItem>('roadmap');

    const newItem: RoadmapItem = {
      id: crypto.randomUUID(),
      text,
      status,
      color,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      sourceNoteId,
    };

    board.doc.transact(() => {
      roadmapMap.set(newItem.id, newItem);
    });
  }, [boardId]);

  
  // Delete roadmap item
  const deleteRoadmapItem = useCallback((itemId: string) => {
    const board = getBoard(boardId);
    const roadmapMap = board.doc.getMap<RoadmapItem>('roadmap');

    board.doc.transact(() => {
      roadmapMap.delete(itemId);
    });
  }, [boardId]);

  // Convert sticky note to roadmap item
  const handleConvertNote = useCallback((note: StickyNote) => {
    if (!note.text.trim()) return;

    addRoadmapItem(note.text, 'todo', note.color, note.id);

    // Optionally delete the original sticky note
    onConvertToRoadmap(note.id, {
      text: note.text,
      status: 'todo',
      color: note.color,
      sourceNoteId: note.id,
    });
  }, [addRoadmapItem, onConvertToRoadmap]);

  if (!isOpen) return null;

  return (
    <div
      style={{
        position: 'fixed',
        top: 60,
        right: 16,
        bottom: 60,
        width: '400px',
        background: 'white',
        border: '1px solid #e0e0e0',
        borderRadius: '12px',
        boxShadow: '0 8px 32px rgba(0,0,0,0.12)',
        zIndex: 1000,
        display: 'flex',
        flexDirection: 'column',
        fontFamily: 'system-ui, -apple-system, sans-serif',
      }}
    >
      {/* Header */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '16px',
          borderBottom: '1px solid #e0e0e0',
          background: '#fafafa',
          borderRadius: '12px 12px 0 0',
        }}
      >
        <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 600, color: '#1B2B28' }}>
          🗺️ Roadmap
        </h3>
        <button
          onClick={() => { setIsOpen(false); onClose(); }}
          style={{
            background: 'none',
            border: 'none',
            fontSize: '20px',
            cursor: 'pointer',
            color: '#666',
            padding: '4px',
            lineHeight: 1,
          }}
          aria-label="Close roadmap"
        >
          ✕
        </button>
      </div>

      {/* Sticky notes available for conversion */}
      {stickyNotes.length > 0 && (
        <div style={{ padding: '12px 16px', borderBottom: '1px solid #e0e0e0', background: '#fefce8' }}>
          <div style={{ fontSize: '12px', fontWeight: 600, color: '#666', marginBottom: '8px', textTransform: 'uppercase' }}>
            Sticky Notes (click to add)
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
            {stickyNotes.slice(0, 8).map((note) => (
              <button
                key={note.id}
                onClick={() => handleConvertNote(note)}
                style={{
                  padding: '6px 12px',
                  background: note.color,
                  border: '1px solid #e0e0e0',
                  borderRadius: '20px',
                  fontSize: '12px',
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  maxWidth: '160px',
                  textAlign: 'left',
                  transition: 'transform 0.1s',
                }}
                title={note.text || 'Empty note'}
              >
                {note.text ? note.text.slice(0, 30) + (note.text.length > 30 ? '...' : '') : 'Empty note'}
              </button>
            ))}
            {stickyNotes.length > 8 && (
              <span style={{ fontSize: '12px', color: '#999', alignSelf: 'center' }}>
                +{stickyNotes.length - 8} more
              </span>
            )}
          </div>
        </div>
      )}

      {/* Kanban columns */}
      <div style={{ flex: 1, overflow: 'auto', padding: '12px' }}>
        <div style={{ display: 'flex', gap: '12px', minHeight: '300px' }}>
          {columns.map((column) => (
            <div
              key={column.status}
              style={{
                flex: 1,
                minWidth: 0,
                background: '#fafafa',
                borderRadius: '8px',
                border: '1px solid #e0e0e0',
                display: 'flex',
                flexDirection: 'column',
                minHeight: '300px',
              }}
            >
              {/* Column header */}
              <div
                style={{
                  padding: '10px 12px',
                  background: STATUS_COLORS[column.status],
                  color: 'white',
                  borderRadius: '8px 8px 0 0',
                  fontSize: '13px',
                  fontWeight: 600,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                <span>{STATUS_LABELS[column.status]}</span>
                <span
                  style={{
                    background: 'rgba(255,255,255,0.2)',
                    padding: '2px 8px',
                    borderRadius: '10px',
                    fontSize: '11px',
                  }}
                >
                  {column.items.length}
                </span>
              </div>

              {/* Column items */}
              <div
                style={{
                  flex: 1,
                  overflow: 'auto',
                  padding: '8px',
                  minHeight: '200px',
                }}
              >
                {column.items.length === 0 ? (
                  <div style={{ color: '#999', fontSize: '12px', textAlign: 'center', padding: '20px' }}>
                    Drop items here
                  </div>
                ) : (
                  column.items.map((item) => (
                    <div
                      key={item.id}
                      style={{
                        background: item.color,
                        border: '1px solid #e0e0e0',
                        borderRadius: '6px',
                        padding: '10px',
                        marginBottom: '8px',
                        boxShadow: '0 1px 3px rgba(0,0,0,0.05)',
                        cursor: 'grab',
                      }}
                      draggable
                      onDragStart={(e) => {
                        e.dataTransfer.setData('text/plain', item.id);
                        e.dataTransfer.effectAllowed = 'move';
                      }}
                      onDragOver={(e) => {
                        e.preventDefault();
                        e.dataTransfer.dropEffect = 'move';
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        const draggedId = e.dataTransfer.getData('text/plain');
                        if (draggedId && draggedId !== item.id) {
                          // Could implement reordering here
                        }
                      }}
                    >
                      <div style={{ fontSize: '13px', color: '#1B2B28', lineHeight: 1.5, marginBottom: '6px' }}>
                        {item.text}
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        {item.sourceNoteId && (
                          <span style={{ fontSize: '10px', color: '#666' }}>From sticky note</span>
                        )}
                        <button
                          onClick={() => deleteRoadmapItem(item.id)}
                          style={{
                            background: 'none',
                            border: 'none',
                            color: '#999',
                            cursor: 'pointer',
                            padding: '2px',
                            fontSize: '14px',
                            lineHeight: 1,
                          }}
                          aria-label="Delete roadmap item"
                        >
                          ✕
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>

              {/* Add item button */}
              <button
                onClick={() => addRoadmapItem('', column.status)}
                style={{
                  padding: '8px',
                  background: 'none',
                  border: '1px dashed #ccc',
                  borderTop: 'none',
                  borderRadius: '0 0 8px 8px',
                  color: '#666',
                  fontSize: '12px',
                  cursor: 'pointer',
                  width: '100%',
                  transition: 'background 0.1s',
                }}
                onMouseEnter={(e) => e.currentTarget.style.background = '#f0f0f0'}
                onMouseLeave={(e) => e.currentTarget.style.background = 'none'}
              >
                + Add item
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* Footer */}
      <div
        style={{
          padding: '12px 16px',
          borderTop: '1px solid #e0e0e0',
          background: '#fafafa',
          borderRadius: '0 0 12px 12px',
          fontSize: '11px',
          color: '#999',
          textAlign: 'center',
        }}
      >
        Drag items between columns to update status
      </div>
    </div>
  );
}

// Export helper to show roadmap button in toolbar
export function RoadmapButton({
  stickyNotes,
  onOpenRoadmap,
}: {
  stickyNotes: StickyNote[];
  onOpenRoadmap: () => void;
}) {
  const hasNotes = stickyNotes.length > 0;

  return (
    <button
      type="button"
      onClick={onOpenRoadmap}
      disabled={!hasNotes}
      style={{
        padding: '8px',
        background: hasNotes ? '#1F9A83' : '#f0f0f0',
        color: hasNotes ? 'white' : '#ccc',
        border: 'none',
        borderRadius: '6px',
        cursor: hasNotes ? 'pointer' : 'not-allowed',
        display: 'flex',
        alignItems: 'center',
        gap: '6px',
        fontSize: '13px',
        fontWeight: 500,
        transition: 'background 0.1s',
      }}
      title={hasNotes ? 'Open Roadmap (convert sticky notes)' : 'No sticky notes to convert'}
    >
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M9 11l3 3L22 4" />
        <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
      </svg>
      <span>Roadmap</span>
      {hasNotes && (
        <span style={{
          background: 'rgba(255,255,255,0.2)',
          padding: '2px 6px',
          borderRadius: '10px',
          fontSize: '11px',
        }}>
          {stickyNotes.length}
        </span>
      )}
    </button>
  );
}