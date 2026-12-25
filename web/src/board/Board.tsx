/**
 * Main Board Component
 * Combines Canvas, Toolbar, and renders objects from Yjs
 * Includes Presence: remote cursors, selections, avatar stack
 */

import { useState, useCallback, useRef, useEffect, useMemo } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { Canvas, createCoordinateUtils, zoomAtCursor, type Point } from '../canvas';
import { Toolbar, type Tool, OrganizeAIButton } from '../toolbar';
import { StickyNoteComponent } from '../objects/StickyNote';
import { RectangleComponent } from '../objects/Rectangle';
import { EllipseComponent } from '../objects/Ellipse';
import { TextObjectComponent } from '../objects/TextObject';
import type { ResizeHandle } from '../objects/ResizeHandles';
import {
  useBoardObjects,
  useUndoRedo,
  getBoard,
} from '../board';
import {
  connectToServer,
  getConnectionStatus,
  getLastWsClose,
  onConnectionStatusChange,
  onLastWsCloseChange,
  reconnectIfDisconnected,
  updateCursorPosition,
  updateSelection,
  getRemotePresence,
  onAwarenessChange,
  type LastWsCloseInfo,
} from '../board/provider';
import { initOfflinePersistence, initOnlineDetection, getOfflineState, onOfflineStateChange, forceSync } from '../board/offline';
import { formatLastWsClose, useColdStartBanner } from './coldStart';
import { generateBoardId } from './boardId';
import { useTheme } from '../theme';
import { RemoteCursor, RemoteSelectionHighlight } from './RemoteCursor';
import { AvatarStack } from './AvatarStack';
import { getOrPromptDisplayName } from './user';
import { AIOrganizeActionBar, AIOrganizePreview } from './AIOrganizePreview';
import { AI_SLOW_NOTICE_TEXT, applyOrganizeLayout, organizeNotesWithAI } from './aiClient';
import { computeFitTransform, computeOrganizeLayout, type OrganizeLayoutResult } from './organizeLayout';
import type { StickyNote } from './types';

export function Board() {
  const { boardId } = useParams<{ boardId: string }>();
  const navigate = useNavigate();
  const needsGeneratedBoardId = !boardId || boardId === 'new';

  // If no boardId (e.g., /board/new), generate one immediately without waiting for network
  useEffect(() => {
    if (needsGeneratedBoardId) {
      const newId = generateBoardId();
      navigate(`/board/${newId}`, { replace: true });
    }
  }, [needsGeneratedBoardId, navigate]);

  if (needsGeneratedBoardId) {
    return null;
  }

  return <BoardView boardId={boardId} />;
}

export function BoardView({ boardId }: { boardId: string }) {

  const [activeTool, setActiveTool] = useState<Tool>('select');
  const { theme, toggleTheme } = useTheme();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedColor, setSelectedColor] = useState<string>('#1F9A83');
  const [transform, setTransform] = useState({ x: 0, y: 0, scale: 1 });
  const [viewport, setViewport] = useState({ width: 1200, height: 800 });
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
  const [aiPreviewLayout, setAiPreviewLayout] = useState<OrganizeLayoutResult | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiStatusMessage, setAiStatusMessage] = useState<string | null>(null);

  const objects = useBoardObjects(boardId);
  const { undo, redo, canUndo, canRedo } = useUndoRedo(boardId);
  const board = getBoard(boardId);
  const draggingId = useRef<string | null>(null);
  const didDragRef = useRef(false);
  const didDragResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dragStart = useRef<Point>({ x: 0, y: 0 });
  const objectStartPos = useRef<Point>({ x: 0, y: 0 });
  const rafId = useRef<number | null>(null);
  const pendingUpdate = useRef<{ id: string; x: number; y: number; w?: number; h?: number } | null>(null);
  const scaleRef = useRef(transform.scale);
  scaleRef.current = transform.scale;
  const resizeStateRef = useRef<{
    id: string;
    startClientX: number;
    startClientY: number;
    startX: number;
    startY: number;
    startW: number;
    startH: number;
    handle: ResizeHandle;
  } | null>(null);
  const pendingResizeUpdate = useRef<{ id: string; x: number; y: number; w: number; h: number } | null>(null);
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

  // Offline state & last WebSocket close details
  const [offlineState, setOfflineState] = useState(getOfflineState());
  const [lastWsClose, setLastWsClose] = useState<LastWsCloseInfo | null>(() => getLastWsClose());

  // Connect to Hocuspocus server
  useEffect(() => {
    connectToServer(boardId);
    initOfflinePersistence(boardId);
    initOnlineDetection();

    // Set initial status
    setConnectionStatus(getConnectionStatus().status);
    setOfflineState(getOfflineState());
    setLastWsClose(getLastWsClose());

    // Subscribe to status changes
    const unsubscribeStatus = onConnectionStatusChange((status) => {
      setConnectionStatus(status.status);
    });

    const unsubscribeLastClose = onLastWsCloseChange((info) => {
      setLastWsClose(info);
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
      unsubscribeLastClose();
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
      if (didDragRef.current) {
        didDragRef.current = false;
        return;
      }
      // Only handle if clicking directly on empty canvas without pan modifier keys
      if (
        e.target === e.currentTarget &&
        !e.altKey &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.shiftKey
      ) {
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
            color: '#1f2328',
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
  const handleSelect = useCallback(
    (id: string) => {
      setSelectedId(id);
      const obj = objects.find((o) => o.id === id);
      if (obj) {
        setSelectedColor(obj.color);
      }
      updateSelection([id]);
    },
    [objects]
  );

  // Drag move handler (attached to window during drag)
  const handleDragMove = useCallback(
    (e: PointerEvent | MouseEvent) => {
      if (!draggingId.current) return;

      const scale = Math.max(0.1, scaleRef.current);
      const dx = e.clientX - dragStart.current.x;
      const dy = e.clientY - dragStart.current.y;

      const newX = objectStartPos.current.x + dx / scale;
      const newY = objectStartPos.current.y + dy / scale;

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
    [board]
  );

  // Drag end handler (shared for pointerup, mouseup, pointercancel, blur)
  const handleDragEnd = useCallback(() => {
    if (!draggingId.current) return;
    draggingId.current = null;
    window.removeEventListener('pointermove', handleDragMove);
    window.removeEventListener('mousemove', handleDragMove);
    window.removeEventListener('pointerup', handleDragEnd);
    window.removeEventListener('mouseup', handleDragEnd);
    window.removeEventListener('pointercancel', handleDragEnd);
    window.removeEventListener('blur', handleDragEnd);
    if (rafId.current) {
      cancelAnimationFrame(rafId.current);
      rafId.current = null;
    }
    if (pendingUpdate.current) {
      board.updateDuringGesture(pendingUpdate.current.id, {
        x: pendingUpdate.current.x,
        y: pendingUpdate.current.y,
      });
      pendingUpdate.current = null;
    }
    // End gesture batching - applies all updates in single transaction
    board.endGesture();
    if (didDragResetTimerRef.current) {
      clearTimeout(didDragResetTimerRef.current);
    }
    didDragResetTimerRef.current = setTimeout(() => {
      didDragRef.current = false;
      didDragResetTimerRef.current = null;
    }, 0);
  }, [handleDragMove, board]);

  useEffect(() => {
    return () => {
      if (didDragResetTimerRef.current) {
        clearTimeout(didDragResetTimerRef.current);
      }
      if (draggingId.current) {
        handleDragEnd();
      }
    };
  }, [handleDragEnd]);

  // Start dragging an object
  const handleDragStart = useCallback(
    (id: string, clientX: number, clientY: number) => {
      if (draggingId.current) return;
      const obj = objects.find((o) => o.id === id);
      if (!obj) return;

      if (didDragResetTimerRef.current) {
        clearTimeout(didDragResetTimerRef.current);
        didDragResetTimerRef.current = null;
      }
      didDragRef.current = true;
      draggingId.current = id;
      dragStart.current = { x: clientX, y: clientY };
      objectStartPos.current = { x: obj.x, y: obj.y };
      setSelectedId(id);
      updateSelection([id]);

      // Begin gesture batching for single undo step
      board.beginGesture();

      // Attach global drag listeners (pointermove, mousemove, pointerup, mouseup, pointercancel, blur)
      window.addEventListener('pointermove', handleDragMove);
      window.addEventListener('mousemove', handleDragMove);
      window.addEventListener('pointerup', handleDragEnd);
      window.addEventListener('mouseup', handleDragEnd);
      window.addEventListener('pointercancel', handleDragEnd);
      window.addEventListener('blur', handleDragEnd);
    },
    [objects, handleDragMove, handleDragEnd, board]
  );

  const handleRetryConnect = useCallback(() => {
    reconnectIfDisconnected();
  }, []);

  const coldStart = useColdStartBanner(connectionStatus === 'connected', {
    onRetryConnect: handleRetryConnect,
  });
  const lastWsCloseText = formatLastWsClose(lastWsClose);

  // Resize handlers (top-level hooks; active resize state kept in ref so no hooks inside callbacks)
  const handleResizeMove = useCallback(
    (e: PointerEvent | MouseEvent) => {
      const state = resizeStateRef.current;
      if (!state) return;

      const scale = Math.max(0.1, scaleRef.current);
      const deltaX = (e.clientX - state.startClientX) / scale;
      const deltaY = (e.clientY - state.startClientY) / scale;

      let newX = state.startX;
      let newY = state.startY;
      let newW = state.startW;
      let newH = state.startH;

      switch (state.handle) {
        case 'se':
          newW = Math.max(50, state.startW + deltaX);
          newH = Math.max(50, state.startH + deltaY);
          break;
        case 'sw':
          newW = Math.max(50, state.startW - deltaX);
          newX = state.startX + (state.startW - newW);
          newH = Math.max(50, state.startH + deltaY);
          break;
        case 'ne':
          newW = Math.max(50, state.startW + deltaX);
          newH = Math.max(50, state.startH - deltaY);
          newY = state.startY + (state.startH - newH);
          break;
        case 'nw':
          newW = Math.max(50, state.startW - deltaX);
          newX = state.startX + (state.startW - newW);
          newH = Math.max(50, state.startH - deltaY);
          newY = state.startY + (state.startH - newH);
          break;
      }

      pendingResizeUpdate.current = { id: state.id, x: newX, y: newY, w: newW, h: newH };
      board.updateDuringGesture(state.id, { x: newX, y: newY, w: newW, h: newH });
    },
    [board]
  );

  const handleResizeEnd = useCallback(
    function onResizeEnd() {
      if (!resizeStateRef.current) return;
      resizeStateRef.current = null;

      window.removeEventListener('pointermove', handleResizeMove);
      window.removeEventListener('mousemove', handleResizeMove);
      window.removeEventListener('pointerup', onResizeEnd);
      window.removeEventListener('mouseup', onResizeEnd);
      window.removeEventListener('pointercancel', onResizeEnd);
      window.removeEventListener('blur', onResizeEnd);

      if (pendingResizeUpdate.current) {
        board.updateDuringGesture(pendingResizeUpdate.current.id, {
          x: pendingResizeUpdate.current.x,
          y: pendingResizeUpdate.current.y,
          w: pendingResizeUpdate.current.w,
          h: pendingResizeUpdate.current.h,
        });
        pendingResizeUpdate.current = null;
      }
      board.endGesture();
    },
    [handleResizeMove, board]
  );

  useEffect(() => {
    return () => {
      if (resizeStateRef.current) {
        handleResizeEnd();
      }
    };
  }, [handleResizeEnd]);

  // Start resizing an object
  // handle: 'se' (bottom-right), 'sw' (bottom-left), 'ne' (top-right), 'nw' (top-left)
  const handleResizeStart = useCallback(
    (id: string, clientX: number, clientY: number, startW: number, startH: number, handle: ResizeHandle = 'se') => {
      const obj = objects.find((o) => o.id === id);
      if (!obj) return;

      resizeStateRef.current = {
        id,
        startClientX: clientX,
        startClientY: clientY,
        startX: obj.x,
        startY: obj.y,
        startW,
        startH,
        handle,
      };
      pendingResizeUpdate.current = null;
      setSelectedId(id);
      updateSelection([id]);

      // Begin gesture batching for single undo step
      board.beginGesture();

      window.addEventListener('pointermove', handleResizeMove);
      window.addEventListener('mousemove', handleResizeMove);
      window.addEventListener('pointerup', handleResizeEnd);
      window.addEventListener('mouseup', handleResizeEnd);
      window.addEventListener('pointercancel', handleResizeEnd);
      window.addEventListener('blur', handleResizeEnd);
    },
    [objects, handleResizeMove, handleResizeEnd, board]
  );

  const handleZoomIn = useCallback(() => {
    setTransform((prev) => zoomAtCursor(prev, viewport.width / 2, viewport.height / 2, prev.scale * 1.2));
  }, [viewport.width, viewport.height]);

  const handleZoomOut = useCallback(() => {
    setTransform((prev) => zoomAtCursor(prev, viewport.width / 2, viewport.height / 2, prev.scale / 1.2));
  }, [viewport.width, viewport.height]);

  const handleZoomReset = useCallback(() => {
    setTransform({ x: 0, y: 0, scale: 1 });
  }, []);

  // Get sticky notes for AI organize
  const stickyNotes = useMemo(() => objects.filter((o): o is StickyNote => o.type === 'sticky'), [objects]);

  // AI Organize function
  const handleOrganizeWithAI = useCallback(async () => {
    if (stickyNotes.length < 2) return;

    setAiLoading(true);
    setAiError(null);
    setAiStatusMessage(null);
    setAiPreviewLayout(null);

    try {
      const columns = await organizeNotesWithAI(stickyNotes, {
        onSlowWait: () => setAiStatusMessage(AI_SLOW_NOTICE_TEXT),
      });
      const layout = computeOrganizeLayout(stickyNotes, columns);
      setAiPreviewLayout(layout);
      if (layout.columns.length > 0) {
        setTransform(computeFitTransform(layout.bounds, viewport));
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      setAiError(msg);
      setAiPreviewLayout(null);
    } finally {
      setAiStatusMessage(null);
      setAiLoading(false);
    }
  }, [stickyNotes, viewport]);

  // Accept AI preview - apply changes in single transaction
  const handleAcceptAIPreview = useCallback(() => {
    if (!aiPreviewLayout) return;

    applyOrganizeLayout(board, aiPreviewLayout);
    setAiPreviewLayout(null);
  }, [aiPreviewLayout, board]);

  // Discard AI preview
  const handleDiscardAIPreview = useCallback(() => {
    setAiPreviewLayout(null);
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

      // Escape - discard AI preview if active, otherwise clear selection
      if (e.key === 'Escape') {
        if (aiPreviewLayout) {
          handleDiscardAIPreview();
          return;
        }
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
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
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
  }, [selectedId, objects, canUndo, canRedo, undo, redo, board, aiPreviewLayout, handleDiscardAIPreview]);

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
        background: 'var(--bg-overlay)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 10000,
        fontFamily: 'system-ui, -apple-system, sans-serif',
      } as React.CSSProperties}
      onClick={(e) => { if (e.target === e.currentTarget) handleNameSave(); }}
    >
      <div style={{
        background: 'var(--bg-surface-elevated)',
        color: 'var(--text-primary)',
        padding: '24px',
        borderRadius: '12px',
        border: '1px solid var(--border-color)',
        boxShadow: 'var(--shadow-lg)',
        minWidth: '320px',
        maxWidth: '90vw',
      } as React.CSSProperties}>
        <h2 style={{ margin: '0 0 16px', fontSize: '18px', fontWeight: 600, color: 'var(--text-primary)' }}>
          Enter your display name
        </h2>
        <input
          type="text"
          id="weave-name-input"
          defaultValue={localName}
          style={{
            width: '100%',
            padding: '10px 12px',
            fontSize: '16px',
            background: 'var(--input-bg)',
            color: 'var(--text-primary)',
            caretColor: 'var(--text-primary)',
            border: '1px solid var(--border-input)',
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
              background: 'var(--accent-bg)',
              color: 'var(--accent-on-bg)',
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
    <div className="board" style={{ height: '100vh', display: 'flex', flexDirection: 'column', background: 'var(--bg-page)', color: 'var(--text-primary)' }}>
      {nameModal}
      <Toolbar
        activeTool={activeTool}
        onToolChange={handleToolChange}
        selectedId={selectedId}
        onColorChange={handleColorChange}
        currentColor={selectedColor}
        scale={transform.scale}
        onZoomIn={handleZoomIn}
        onZoomOut={handleZoomOut}
        onZoomReset={handleZoomReset}
        theme={theme}
        onToggleTheme={toggleTheme}
      >
        <AvatarStack users={avatarUsers} maxVisible={5} size={28} />
        <OrganizeAIButton
          stickyNoteCount={stickyNotes.length}
          onClick={handleOrganizeWithAI}
          isLoading={aiLoading}
          error={aiError}
          statusMessage={aiStatusMessage}
        />
      </Toolbar>
      {coldStart.status !== 'hidden' && (
        <div
          className={`cold-start-banner ${
            coldStart.status === 'waking' ? 'cold-start-banner--waking' : 'cold-start-banner--error'
          }`}
          role="status"
          aria-live="polite"
          data-testid="cold-start-banner"
        >
          <div className="cold-start-banner-main">
            {coldStart.status === 'waking' && (
              <span className="cold-start-spinner" aria-hidden="true" />
            )}
            <span>{coldStart.message}</span>
            <details className="cold-start-details">
              <summary>Details</summary>
              <div className="cold-start-urls">
                <div><code>VITE_API_URL</code>: {coldStart.apiUrl}</div>
                <div><code>VITE_WS_URL</code>: {coldStart.wsUrl}</div>
                <div><code>Origin</code>: {coldStart.pageOrigin || 'unknown'}</div>
                {lastWsCloseText && <div>{lastWsCloseText}</div>}
              </div>
            </details>
          </div>
        </div>
      )}
      <div className="board-canvas" style={{ flex: 1, position: 'relative' }}>
        <Canvas
          transform={transform}
          onTransformChange={setTransform}
          onViewportChange={setViewport}
          allowEmptyLeftDragPan={activeTool === 'select'}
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
                  theme={theme}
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
                    scale={transform.scale}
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
                    scale={transform.scale}
                    theme={theme}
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
                    scale={transform.scale}
                    theme={theme}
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
                    scale={transform.scale}
                    theme={theme}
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
              theme={theme}
            />
          ))}

          {/* AI Organize Preview (ghost layer in canvas coordinates) */}
          {aiPreviewLayout && (
            <AIOrganizePreview
              layout={aiPreviewLayout}
              stickyNotes={stickyNotes}
              theme={theme}
              onDiscard={handleDiscardAIPreview}
            />
          )}
        </Canvas>
        {aiPreviewLayout && (
          <AIOrganizeActionBar
            onAccept={handleAcceptAIPreview}
            onDiscard={handleDiscardAIPreview}
          />
        )}
      </div>
      <div className="board-status" style={{ padding: '8px 16px', fontSize: '12px', color: 'var(--text-secondary)', borderTop: '1px solid var(--border-color)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
        <div style={{ display: 'flex', gap: '16px', alignItems: 'center', flexWrap: 'wrap' }}>
          <span>Objects: {objects.length}</span>
          <span>Zoom: {Math.round(transform.scale * 100)}%</span>
          <span>Tool: {activeTool}</span>
          {selectedId && <span>Selected: {selectedId.slice(0, 8)}...</span>}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          {/* Unified Connection + Offline Status */}
          {!offlineState.isOnline ? (
            <span style={{ color: 'var(--danger)', fontWeight: 500, display: 'flex', alignItems: 'center', gap: '4px' }}>
              <span>●</span> Offline
            </span>
          ) : connectionStatus === 'connecting' ? (
            <span style={{ color: 'var(--warning)', fontWeight: 500, display: 'flex', alignItems: 'center', gap: '4px' }}>
              <span>◐</span> Connecting...
            </span>
          ) : connectionStatus === 'connected' && offlineState.isSyncing ? (
            <span style={{ color: 'var(--warning)', fontWeight: 500, display: 'flex', alignItems: 'center', gap: '4px' }}>
              <span>◐</span> Syncing...
            </span>
          ) : connectionStatus === 'connected' && !offlineState.isSyncing ? (
            <>
              <span style={{ color: 'var(--accent)', fontWeight: 500, display: 'flex', alignItems: 'center', gap: '4px' }}>
                <span>●</span> Connected
              </span>
              {offlineState.lastSynced && (
                <span style={{ color: 'var(--accent)', fontSize: '11px' }}>
                  Last synced: {new Date(offlineState.lastSynced).toLocaleTimeString()}
                </span>
              )}
            </>
          ) : (
            <span style={{ color: 'var(--accent)', fontWeight: 500, display: 'flex', alignItems: 'center', gap: '4px' }}>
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
                background: 'var(--accent-bg)',
                color: 'var(--accent-on-bg)',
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