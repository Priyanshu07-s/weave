/**
 * Main Board Component
 * Combines Canvas, Toolbar, and renders objects from Yjs
 * Includes Presence: remote cursors, selections, avatar stack
 */

import { useState, useCallback, useRef, useEffect, useMemo } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { nanoid } from 'nanoid';
import * as Y from 'yjs';
import { Canvas, createCoordinateUtils, type Point } from '../canvas';
import { Toolbar, type Tool, OrganizeAIButton } from '../toolbar';
import { StickyNoteComponent } from '../objects/StickyNote';
import { RectangleComponent } from '../objects/Rectangle';
import { EllipseComponent } from '../objects/Ellipse';
import { TextObjectComponent } from '../objects/TextObject';
import {
  useBoardObjects,
  useUndoRedo,
  getBoard,
} from '../board';
import { connectToServer, getConnectionStatus, onConnectionStatusChange, updateCursorPosition, updateSelection, getRemotePresence, onAwarenessChange } from '../board/provider';
import { initOfflinePersistence, initOnlineDetection, getOfflineState, onOfflineStateChange, forceSync } from '../board/offline';
import { RemoteCursor, RemoteSelectionHighlight } from './RemoteCursor';
import { AvatarStack } from './AvatarStack';
import { getOrPromptDisplayName } from './user';
import { AIOrganizePreview, type AIColumn } from './AIOrganizePreview';
import type { StickyNote } from './types';

export function Board() {
  const { boardId } = useParams<{ boardId: string }>();
  const navigate = useNavigate();

  // If no boardId (e.g., /board/new), generate one and redirect
  useEffect(() => {
    if (!boardId) {
      const newId = nanoid(10);
      navigate(`/board/${newId}`, { replace: true });
    }
  }, [boardId, navigate]);

  // Don't render until we have a boardId
  if (!boardId) {
    return null;
  }

  const [activeTool, setActiveTool] = useState<Tool>('select');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedColor, setSelectedColor] = useState<string>('#1F9A83');
  const [transform, setTransform] = useState({ x: 0, y: 0, scale: 1 });
  const [connectionStatus, setConnectionStatus] = useState<'connecting' | 'connected' | 'offline'>('connecting');
  const [showNameModal, setShowNameModal] = useState(false);
  const [localName, setLocalName] = useState<string>(() => getOrPromptDisplayName());
  const [remotePresence, setRemotePresence] = useState<Array<{
    clientId: number;
    user: { id: string; name: string; color: string; lightColor: string };
    cursor: { x: number; y: number } | null;
    selection: string[] | null;
  }>>([]);

  // AI Organize state
  const [aiPreviewColumns, setAiPreviewColumns] = useState<AIColumn[] | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  const objects = useBoardObjects(boardId);
  const { undo, redo, canUndo, canRedo } = useUndoRedo(boardId);
  const board = getBoard(boardId);
  const draggingId = useRef<string | null>(null);
  const dragStart = useRef<Point>({ x: 0, y: 0 });
  const objectStartPos = useRef<Point>({ x: 0, y: 0 });
  const rafId = useRef<number | null>(null);
  const pendingUpdate = useRef<{ id: string; x: number; y: number; w?: number; h?: number } | null>(null);
  const cursorThrottleRef = useRef<number | null>(null);
  const lastCursorPos = useRef<Point>({ x: 0, y: 0 });

  // Show name modal on first visit (if name is default 'Anonymous')
  useEffect(() => {
    const name = getOrPromptDisplayName();
    setLocalName(name);
    if (name === 'Anonymous') {
      setShowNameModal(true);
    }
  }, []);

  // Offline state
  const [offlineState, setOfflineState] = useState(getOfflineState());

  // Connect to Hocuspocus server
  useEffect(() => {
    connectToServer(boardId);
    initOfflinePersistence(boardId);
    initOnlineDetection();

    // Set initial status
    setConnectionStatus(getConnectionStatus().status);
    setOfflineState(getOfflineState());

    // Subscribe to status changes
    const unsubscribeStatus = onConnectionStatusChange((status) => {
      setConnectionStatus(status.status);
    });

    // Subscribe to awareness changes
    const unsubscribeAwareness = onAwarenessChange(() => {
      setRemotePresence(getRemotePresence());
    });

    // Subscribe to offline state changes
    const unsubscribeOffline = onOfflineStateChange((state) => {
      setOfflineState(state);
    });

    // Initialize remote presence
    setRemotePresence(getRemotePresence());

    return () => {
      unsubscribeStatus();
      unsubscribeAwareness();
      unsubscribeOffline();
    };
  }, [boardId]);

  // Coordinate utilities
  const coords = createCoordinateUtils(transform);

  // Throttled cursor update (~25 Hz = 40ms)
  const throttledUpdateCursor = useCallback((canvasX: number, canvasY: number) => {
    const now = Date.now();
    if (cursorThrottleRef.current && now - cursorThrottleRef.current < 40) {
      // Store for next frame
      lastCursorPos.current = { x: canvasX, y: canvasY };
      return;
    }
    cursorThrottleRef.current = now;
    updateCursorPosition(canvasX, canvasY);
  }, []);

  // Handle canvas mouse move - update local cursor position
  const handleCanvasMouseMove = useCallback(
    (e: React.MouseEvent<SVGSVGElement>) => {
      const canvasPoint = coords.screenToCanvas(e.clientX, e.clientY);
      throttledUpdateCursor(canvasPoint.x, canvasPoint.y);
    },
    [coords, throttledUpdateCursor]
  );

  // Handle canvas mouse leave - clear cursor position
  const handleCanvasMouseLeave = useCallback(() => {
    updateCursorPosition(0, 0, false);
  }, []);

  // Handle tool change
  const handleToolChange = useCallback((tool: Tool) => {
    setActiveTool(tool);
    setSelectedId(null);
    updateSelection([]);
  }, []);

  // Handle color change for selected object
  const handleColorChange = useCallback((color: string) => {
    if (selectedId) {
      setSelectedColor(color);
      board.updateObject(selectedId, { color });
    }
  }, [selectedId, board]);

  // Handle canvas click - create objects or clear selection
  const handleCanvasClick = useCallback(
    (e: React.MouseEvent<SVGSVGElement>) => {
      // Only handle if clicking directly on canvas (not on an object)
      if (e.target === e.currentTarget) {
        const canvasPoint = coords.screenToCanvas(e.clientX, e.clientY);
        if (activeTool === 'sticky') {
          board.addObject({
            type: 'sticky',
            x: canvasPoint.x,
            y: canvasPoint.y,
            w: 200,
            h: 200,
            color: '#FFF9B0',
            zIndex: Date.now(),
            createdBy: 'local-user',
            text: '',
          });
        } else if (activeTool === 'rectangle') {
          board.addObject({
            type: 'rectangle',
            x: canvasPoint.x,
            y: canvasPoint.y,
            w: 150,
            h: 100,
            color: '#1F9A83',
            zIndex: Date.now(),
            createdBy: 'local-user',
            strokeWidth: 2,
            fill: 'transparent',
          });
        } else if (activeTool === 'ellipse') {
          board.addObject({
            type: 'ellipse',
            x: canvasPoint.x,
            y: canvasPoint.y,
            w: 150,
            h: 100,
            color: '#1F9A83',
            zIndex: Date.now(),
            createdBy: 'local-user',
            strokeWidth: 2,
            fill: 'transparent',
          });
        } else if (activeTool === 'text') {
          board.addObject({
            type: 'text',
            x: canvasPoint.x,
            y: canvasPoint.y,
            w: 200,
            h: 60,
            color: '#1F9A83',
            zIndex: Date.now(),
            createdBy: 'local-user',
            text: '',
            fontSize: 16,
            fontFamily: 'system-ui, -apple-system, sans-serif',
          });
        }
        setSelectedId(null);
        updateSelection([]);
      }
    },
    [activeTool, coords, board]
  );

  // Select an object
  const handleSelect = useCallback((id: string) => {
    setSelectedId(id);
    updateSelection([id]);
  }, []);

  // Drag move handler (attached to window during drag)
  const handleDragMove = useCallback(
    (e: MouseEvent) => {
      if (!draggingId.current) return;

      const dx = e.clientX - dragStart.current.x;
      const dy = e.clientY - dragStart.current.y;

      const newX = objectStartPos.current.x + dx / transform.scale;
      const newY = objectStartPos.current.y + dy / transform.scale;

      // Throttle updates with requestAnimationFrame
      pendingUpdate.current = { id: draggingId.current, x: newX, y: newY };

      if (rafId.current === null) {
        rafId.current = requestAnimationFrame(() => {
          if (pendingUpdate.current) {
            board.updateDuringGesture(pendingUpdate.current.id, {
              x: pendingUpdate.current.x,
              y: pendingUpdate.current.y,
            });
            pendingUpdate.current = null;
          }
          rafId.current = null;
        });
      }
    },
    [transform.scale, board]
  );

  // Drag end handler (shared for mouseup, pointerup, pointercancel, blur)
  const handleDragEnd = useCallback(() => {
    draggingId.current = null;
    window.removeEventListener('mousemove', handleDragMove);
    window.removeEventListener('mouseup', handleDragEnd);
    window.removeEventListener('pointerup', handleDragEnd);
    window.removeEventListener('pointercancel', handleDragEnd);
    window.removeEventListener('blur', handleDragEnd);
    if (rafId.current) {
      cancelAnimationFrame(rafId.current);
      rafId.current = null;
      if (pendingUpdate.current) {
        board.updateDuringGesture(pendingUpdate.current.id, {
          x: pendingUpdate.current.x,
          y: pendingUpdate.current.y,
        });
        pendingUpdate.current = null;
      }
    }
    // End gesture batching - applies all updates in single transaction
    board.endGesture();
  }, [handleDragMove, board]);

  // Start dragging an object
  const handleDragStart = useCallback(
    (id: string, clientX: number, clientY: number) => {
      const obj = objects.find((o) => o.id === id);
      if (!obj) return;

      draggingId.current = id;
      dragStart.current = { x: clientX, y: clientY };
      objectStartPos.current = { x: obj.x, y: obj.y };
      setSelectedId(id);
      updateSelection([id]);

      // Begin gesture batching for single undo step
      board.beginGesture();

      // Attach global drag listeners (mouseup, pointerup, pointercancel, blur)
      window.addEventListener('mousemove', handleDragMove);
      window.addEventListener('mouseup', handleDragEnd);
      window.addEventListener('pointerup', handleDragEnd);
      window.addEventListener('pointercancel', handleDragEnd);
      window.addEventListener('blur', handleDragEnd);
    },
    [objects, handleDragMove, handleDragEnd, board]
  );

  // Start resizing an object
  // handle: 'se' (bottom-right), 'sw' (bottom-left), 'ne' (top-right), 'nw' (top-left)
  const handleResizeStart = useCallback(
    (id: string, clientX: number, clientY: number, startW: number, startH: number, handle: 'se' | 'sw' | 'ne' | 'nw' = 'se') => {
      const obj = objects.find((o) => o.id === id);
      if (!obj) return;

      draggingId.current = id;
      dragStart.current = { x: clientX, y: clientY };
      objectStartPos.current = { x: obj.x, y: obj.y };
      // Store resize-specific state
      const resizeStart = { w: startW, h: startH, x: obj.x, y: obj.y };
      setSelectedId(id);
      updateSelection([id]);

      // Begin gesture batching for single undo step
      board.beginGesture();

      const handleResizeMove = useCallback(
        (e: MouseEvent) => {
          if (!draggingId.current) return;

          const dx = e.clientX - dragStart.current.x;
          const dy = e.clientY - dragStart.current.y;

          // Convert deltas to canvas coordinates (divide by zoom scale)
          const deltaX = dx / transform.scale;
          const deltaY = dy / transform.scale;

          let newX = resizeStart.x;
          let newY = resizeStart.y;
          let newW = resizeStart.w;
          let newH = resizeStart.h;

          // Calculate new position and size based on handle
          switch (handle) {
            case 'se': // bottom-right: only w/h change
              newW = Math.max(50, resizeStart.w + deltaX);
              newH = Math.max(50, resizeStart.h + deltaY);
              break;
            case 'sw': // bottom-left: x and w change
              newX = Math.min(resizeStart.x + resizeStart.w - 50, resizeStart.x + deltaX);
              newW = Math.max(50, resizeStart.x + resizeStart.w - newX);
              newH = Math.max(50, resizeStart.h + deltaY);
              break;
            case 'ne': // top-right: y and h change
              newW = Math.max(50, resizeStart.w + deltaX);
              newY = Math.min(resizeStart.y + resizeStart.h - 50, resizeStart.y + deltaY);
              newH = Math.max(50, resizeStart.y + resizeStart.h - newY);
              break;
            case 'nw': // top-left: x, y, w, h all change
              newX = Math.min(resizeStart.x + resizeStart.w - 50, resizeStart.x + deltaX);
              newW = Math.max(50, resizeStart.x + resizeStart.w - newX);
              newY = Math.min(resizeStart.y + resizeStart.h - 50, resizeStart.y + deltaY);
              newH = Math.max(50, resizeStart.y + resizeStart.h - newY);
              break;
          }

          // Throttle updates with requestAnimationFrame
          pendingUpdate.current = { id: draggingId.current, x: newX, y: newY, w: newW, h: newH };

          if (rafId.current === null) {
            rafId.current = requestAnimationFrame(() => {
              if (pendingUpdate.current) {
                board.updateDuringGesture(pendingUpdate.current.id, {
                  x: pendingUpdate.current.x,
                  y: pendingUpdate.current.y,
                  w: pendingUpdate.current.w,
                  h: pendingUpdate.current.h,
                });
                pendingUpdate.current = null;
              }
              rafId.current = null;
            });
          }
        },
        [transform.scale, board]
      );

      const handleResizeEnd = useCallback(() => {
        draggingId.current = null;
        window.removeEventListener('mousemove', handleResizeMove);
        window.removeEventListener('mouseup', handleResizeEnd);
        window.removeEventListener('pointerup', handleResizeEnd);
        window.removeEventListener('pointercancel', handleResizeEnd);
        window.removeEventListener('blur', handleResizeEnd);
        if (rafId.current) {
          cancelAnimationFrame(rafId.current);
          rafId.current = null;
          if (pendingUpdate.current) {
            board.updateDuringGesture(pendingUpdate.current.id, {
              x: pendingUpdate.current.x,
              y: pendingUpdate.current.y,
              w: pendingUpdate.current.w,
              h: pendingUpdate.current.h,
            });
            pendingUpdate.current = null;
          }
        }
        // End gesture batching - applies all updates in single transaction
        board.endGesture();
      }, [handleResizeMove, board]);

      window.addEventListener('mousemove', handleResizeMove);
      window.addEventListener('mouseup', handleResizeEnd);
      window.addEventListener('pointerup', handleResizeEnd);
      window.addEventListener('pointercancel', handleResizeEnd);
      window.addEventListener('blur', handleResizeEnd);
    },
    [objects, transform.scale, board]
  );

  // Get sticky notes for AI organize
  const stickyNotes = useMemo(() => objects.filter((o): o is StickyNote => o.type === 'sticky'), [objects]);

  // AI Organize function
  const handleOrganizeWithAI = useCallback(async () => {
    if (stickyNotes.length < 2) return;

    setAiLoading(true);
    setAiError(null);
    setAiPreviewColumns(null);

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 45_000);

    try {
      const apiUrl = (import.meta.env.VITE_API_URL || 'http://localhost:1234').replace(/\/+$/, '');
      const url = `${apiUrl}/api/ai/organize`;

      console.log('[AI Organize] POST', url);

      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          notes: stickyNotes.map(n => ({
            id: n.id,
            type: n.type,
            text: n.text,
            x: n.x,
            y: n.y,
          })),
        }),
        signal: controller.signal,
      });

      console.log('[AI Organize] Response status:', response.status);

      let data: unknown;
      try {
        data = await response.json();
      } catch {
        data = { success: false, error: 'Invalid JSON response from server' };
      }

      if (!response.ok) {
        const errorMsg = (data as any)?.error || `HTTP ${response.status}: ${response.statusText}`;
        console.error('[AI Organize] Error:', errorMsg, 'Status:', response.status);
        throw new Error(errorMsg);
      }

      if (!(data as any)?.success) {
        const errorMsg = (data as any)?.error || 'Server returned success: false';
        console.error('[AI Organize] Error:', errorMsg);
        throw new Error(errorMsg);
      }

      setAiPreviewColumns((data as any).data.columns);
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        console.error('[AI Organize] Timeout after 45s');
        setAiError('Request timed out (45s). Server may be busy.');
      } else if (error instanceof TypeError && error.message.includes('fetch')) {
        console.error('[AI Organize] Network error:', error);
        setAiError('Server unreachable. Check your connection.');
      } else {
        const msg = error instanceof Error ? error.message : String(error);
        console.error('[AI Organize] Failed:', msg);
        setAiError(msg);
      }
      setAiPreviewColumns(null);
    } finally {
      clearTimeout(timeoutId);
      setAiLoading(false);
    }
  }, [stickyNotes]);

  // Accept AI preview - apply changes in single transaction
  const handleAcceptAIPreview = useCallback(() => {
    if (!aiPreviewColumns) return;

    const noteMap = new Map(stickyNotes.map(n => [n.id, n]));

    board.transactLocal(() => {
      let currentX = 0;
      const COLUMN_GAP = 40;
      const COLUMN_PADDING = 20;
      const TITLE_HEIGHT = 40;
      const NOTE_GAP = 20;
      const MAX_NOTE_WIDTH = 220;
      const NOTE_HEIGHT = 140;

      const objectsMap = board.getObjectsMap();

      aiPreviewColumns.forEach((col, colIndex) => {
        const validNoteIds = col.noteIds.filter(id => noteMap.has(id));
        const columnWidth = Math.max(280, MAX_NOTE_WIDTH + COLUMN_PADDING * 2);

        // Add column title text object
        const titleId = `title-${Date.now()}-${colIndex}-${Math.random().toString(36).slice(2, 9)}`;
        const titleObjMap = new Y.Map();
        titleObjMap.set('id', titleId);
        titleObjMap.set('type', 'text');
        titleObjMap.set('x', currentX + COLUMN_PADDING);
        titleObjMap.set('y', COLUMN_PADDING);
        titleObjMap.set('w', columnWidth - COLUMN_PADDING * 2);
        titleObjMap.set('h', TITLE_HEIGHT);
        titleObjMap.set('color', '#1F9A83');
        titleObjMap.set('zIndex', Date.now() + colIndex * 1000);
        titleObjMap.set('createdBy', 'local-user');
        titleObjMap.set('createdAt', Date.now());
        titleObjMap.set('text', col.title);
        titleObjMap.set('fontSize', 18);
        titleObjMap.set('fontFamily', 'system-ui, -apple-system, sans-serif');
        objectsMap.set(titleId, titleObjMap);

        // Move notes into column
        validNoteIds.forEach((noteId, noteIndex) => {
          const note = noteMap.get(noteId);
          if (note) {
            const objMap = objectsMap.get(noteId);
            if (objMap) {
              objMap.set('x', currentX + COLUMN_PADDING);
              objMap.set('y', COLUMN_PADDING + TITLE_HEIGHT + NOTE_GAP + noteIndex * (NOTE_HEIGHT + NOTE_GAP));
              objMap.set('w', MAX_NOTE_WIDTH);
              objMap.set('h', NOTE_HEIGHT);
            }
          }
        });

        currentX += columnWidth + COLUMN_GAP;
      });
    });

    setAiPreviewColumns(null);
  }, [aiPreviewColumns, stickyNotes, board]);

  // Discard AI preview
  const handleDiscardAIPreview = useCallback(() => {
    setAiPreviewColumns(null);
  }, []);

  // Handle keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Ignore shortcuts while typing in a text field or textarea
      const target = e.target as HTMLElement;
      const isTyping = target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable;
      if (isTyping) {
        // Only allow Escape to close editing
        if (e.key === 'Escape') return;
        return;
      }

      // Escape - clear selection
      if (e.key === 'Escape') {
        setSelectedId(null);
        updateSelection([]);
        return;
      }

      // Delete/Backspace - delete selected
      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedId) {
        board.deleteObject(selectedId);
        setSelectedId(null);
        updateSelection([]);
        return;
      }

      // Undo/Redo
      if ((e.ctrlKey || e.metaKey) && e.key === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          if (canRedo) redo();
        } else {
          if (canUndo) undo();
        }
        return;
      }

      // Duplicate (Ctrl+D)
      if ((e.ctrlKey || e.metaKey) && e.key === 'd' && selectedId) {
        e.preventDefault();
        const obj = objects.find((o) => o.id === selectedId);
        if (obj) {
          // eslint-disable-next-line @typescript-eslint/no-unused-vars
          const { id, createdAt, createdBy, ...rest } = obj;
          board.addObject({
            ...rest,
            x: obj.x + 20,
            y: obj.y + 20,
            zIndex: Date.now(),
            createdBy: 'local-user',
          } as import('../board/types').BoardObjectInput);
        }
        return;
      }

      // Bring to front (Ctrl+Shift+])
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.code === 'BracketRight' && selectedId) {
        e.preventDefault();
        const maxZ = Math.max(...objects.map(o => o.zIndex), 0);
        board.updateObject(selectedId, { zIndex: maxZ + 1 });
        return;
      }

      // Send to back (Ctrl+Shift+[)
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.code === 'BracketLeft' && selectedId) {
        e.preventDefault();
        const minZ = Math.min(...objects.map(o => o.zIndex), 0);
        board.updateObject(selectedId, { zIndex: minZ - 1 });
        return;
      }

      // Tool shortcuts
      if (!e.ctrlKey && !e.metaKey && !e.altKey) {
        switch (e.key.toLowerCase()) {
          case 'v':
            setActiveTool('select');
            break;
          case 's':
            setActiveTool('sticky');
            break;
          case 'r':
            setActiveTool('rectangle');
            break;
          case 'o':
            setActiveTool('ellipse');
            break;
          case 't':
            setActiveTool('text');
            break;
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedId, objects, canUndo, canRedo, undo, redo, board]);

  // Deterministic render order: sort by zIndex then id (tiebreaker)
  const sortedObjects = useMemo(
    () => [...objects].sort((a, b) => a.zIndex - b.zIndex || a.id.localeCompare(b.id)),
    [objects]
  );

  // Memoize remote cursors and selections for rendering
  const remoteCursors = useMemo(() => remotePresence.filter(p => p.cursor !== null), [remotePresence]);
  const remoteSelections = useMemo(() =>
    remotePresence
      .filter(p => p.selection && p.selection.length > 0)
      .map(p => ({
        ...p,
        selection: p.selection!.filter(selId => objects.some(o => o.id === selId))
      }))
      .filter(p => p.selection.length > 0)
  , [remotePresence, objects]);
  const avatarUsers = useMemo(() => remotePresence.map(p => ({
    userId: p.user.id,
    name: p.user.name,
    color: p.user.color,
    lightColor: p.user.lightColor,
  })), [remotePresence]);

  const handleNameSave = () => {
    const input = document.getElementById('weave-name-input') as HTMLInputElement | null;
    const name = input?.value.trim() || 'Anonymous';
    setLocalName(name);
    sessionStorage.setItem('weave-display-name', name);
    localStorage.setItem('weave-display-name', name);
    setShowNameModal(false);
  };

  // Render name modal
  const nameModal = showNameModal ? (
    <div
      style={{
        position: 'fixed',
        top: 0, left: 0, right: 0, bottom: 0,
        background: 'rgba(0, 0, 0, 0.5)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 10000,
        fontFamily: 'system-ui, -apple-system, sans-serif',
      } as React.CSSProperties}
      onClick={(e) => { if (e.target === e.currentTarget) handleNameSave(); }}
    >
      <div style={{
        background: 'white',
        padding: '24px',
        borderRadius: '12px',
        boxShadow: '0 20px 40px rgba(0,0,0,0.2)',
        minWidth: '320px',
        maxWidth: '90vw',
      } as React.CSSProperties}>
        <h2 style={{ margin: '0 0 16px', fontSize: '18px', fontWeight: 600 }}>Enter your display name</h2>
        <input
          type="text"
          id="weave-name-input"
          defaultValue={localName}
          style={{
            width: '100%',
            padding: '10px 12px',
            fontSize: '16px',
            border: '1px solid #ddd',
            borderRadius: '8px',
            boxSizing: 'border-box',
            outline: 'none',
          } as React.CSSProperties}
          placeholder="Your name"
          autoComplete="off"
          ref={(el) => { if (el) { el.focus(); el.select(); }}}
          onKeyDown={(e) => { if (e.key === 'Enter') handleNameSave(); if (e.key === 'Escape') handleNameSave(); }}
        />
        <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end', marginTop: '16px' }}>
          <button
            onClick={handleNameSave}
            style={{
              padding: '10px 20px',
              background: '#1F9A83',
              color: 'white',
              border: 'none',
              borderRadius: '8px',
              fontSize: '14px',
              fontWeight: 500,
              cursor: 'pointer',
            } as React.CSSProperties}
          >
            Continue
          </button>
        </div>
      </div>
    </div>
  ) : null;

  return (
    <div className="board" style={{ height: '100vh', display: 'flex', flexDirection: 'column' }}>
      {nameModal}
      <Toolbar
        activeTool={activeTool}
        onToolChange={handleToolChange}
        selectedId={selectedId}
        onColorChange={handleColorChange}
        currentColor={selectedColor}
      >
        <AvatarStack users={avatarUsers} maxVisible={5} size={28} />
        <OrganizeAIButton
          stickyNoteCount={stickyNotes.length}
          onClick={handleOrganizeWithAI}
          isLoading={aiLoading}
          error={aiError}
        />
      </Toolbar>
      <div className="board-canvas" style={{ flex: 1, position: 'relative' }}>
        <Canvas
          onTransformChange={setTransform}
          onClick={handleCanvasClick}
          onMouseMove={handleCanvasMouseMove}
          onMouseLeave={handleCanvasMouseLeave}
        >
          {/* Remote selection highlights (rendered below notes) */}
          {remoteSelections.flatMap((presence) =>
            presence.selection!.map((selId) => {
              const obj = objects.find((o) => o.id === selId);
              if (!obj) return null;
              return (
                <RemoteSelectionHighlight
                  key={`${presence.clientId}-${selId}`}
                  x={obj.x}
                  y={obj.y}
                  width={obj.w}
                  height={obj.h}
                  color={presence.user.color}
                  name={presence.user.name}
                  scale={transform.scale}
                />
              );
            })
          )}

          {/* All objects rendered in deterministic order (zIndex then id) */}
          {sortedObjects.map((obj) => {
            switch (obj.type) {
              case 'sticky':
                return (
                  <StickyNoteComponent
                    key={obj.id}
                    note={obj as import('../board/types').StickyNote}
                    boardId={boardId}
                    isSelected={selectedId === obj.id}
                    onSelect={handleSelect}
                    onDragStart={handleDragStart}
                    onResizeStart={handleResizeStart}
                  />
                );
              case 'rectangle':
                return (
                  <RectangleComponent
                    key={obj.id}
                    shape={obj as import('../board/types').Rectangle}
                    isSelected={selectedId === obj.id}
                    onSelect={handleSelect}
                    onDragStart={handleDragStart}
                    onResizeStart={handleResizeStart}
                  />
                );
              case 'ellipse':
                return (
                  <EllipseComponent
                    key={obj.id}
                    shape={obj as import('../board/types').Ellipse}
                    isSelected={selectedId === obj.id}
                    onSelect={handleSelect}
                    onDragStart={handleDragStart}
                    onResizeStart={handleResizeStart}
                  />
                );
              case 'text':
                return (
                  <TextObjectComponent
                    key={obj.id}
                    textObj={obj as import('../board/types').TextObject}
                    boardId={boardId}
                    isSelected={selectedId === obj.id}
                    onSelect={handleSelect}
                    onDragStart={handleDragStart}
                    onResizeStart={handleResizeStart}
                  />
                );
              default:
                return null;
            }
          })}

          {/* Remote cursors (rendered on top) */}
          {remoteCursors.map((presence) => (
            <RemoteCursor
              key={presence.clientId}
              x={presence.cursor!.x}
              y={presence.cursor!.y}
              name={presence.user.name}
              color={presence.user.color}
              lightColor={presence.user.lightColor}
              scale={transform.scale}
            />
          ))}

          {/* AI Organize Preview (ghost layer) */}
          {aiPreviewColumns && (
            <AIOrganizePreview
              columns={aiPreviewColumns}
              stickyNotes={stickyNotes}
              transform={transform}
              onAccept={handleAcceptAIPreview}
              onDiscard={handleDiscardAIPreview}
            />
          )}
        </Canvas>
      </div>
      <div className="board-status" style={{ padding: '8px 16px', fontSize: '12px', color: '#666', borderTop: '1px solid #eee', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
        <div style={{ display: 'flex', gap: '16px', alignItems: 'center', flexWrap: 'wrap' }}>
          <span>Objects: {objects.length}</span>
          <span>Zoom: {Math.round(transform.scale * 100)}%</span>
          <span>Tool: {activeTool}</span>
          {selectedId && <span>Selected: {selectedId.slice(0, 8)}...</span>}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          {/* Unified Connection + Offline Status */}
          {!offlineState.isOnline ? (
            <span style={{ color: '#FF6B6B', fontWeight: 500, display: 'flex', alignItems: 'center', gap: '4px' }}>
              <span>●</span> Offline
            </span>
          ) : connectionStatus === 'connecting' ? (
            <span style={{ color: '#F0A500', fontWeight: 500, display: 'flex', alignItems: 'center', gap: '4px' }}>
              <span>◐</span> Connecting...
            </span>
          ) : connectionStatus === 'connected' && offlineState.isSyncing ? (
            <span style={{ color: '#F0A500', fontWeight: 500, display: 'flex', alignItems: 'center', gap: '4px' }}>
              <span>◐</span> Syncing...
            </span>
          ) : connectionStatus === 'connected' && !offlineState.isSyncing ? (
            <>
              <span style={{ color: '#1F9A83', fontWeight: 500, display: 'flex', alignItems: 'center', gap: '4px' }}>
                <span>●</span> Connected
              </span>
              {offlineState.lastSynced && (
                <span style={{ color: '#1F9A83', fontSize: '11px' }}>
                  Last synced: {new Date(offlineState.lastSynced).toLocaleTimeString()}
                </span>
              )}
            </>
          ) : (
            <span style={{ color: '#1F9A83', fontWeight: 500, display: 'flex', alignItems: 'center', gap: '4px' }}>
              <span>●</span> Connected
            </span>
          )}
          {offlineState.pendingChanges > 0 && offlineState.isOnline && !offlineState.isSyncing && (
            <button
              onClick={forceSync}
              disabled={offlineState.isSyncing}
              style={{
                padding: '4px 8px',
                fontSize: '11px',
                background: '#1F9A83',
                color: 'white',
                border: 'none',
                borderRadius: '4px',
                cursor: offlineState.isSyncing ? 'not-allowed' : 'pointer',
                opacity: offlineState.isSyncing ? 0.6 : 1,
              }}
            >
              Sync ({offlineState.pendingChanges})
            </button>
          )}
        </div>
      </div>
    </div>
  );
}