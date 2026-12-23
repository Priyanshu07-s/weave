/**
 * Hocuspocus Provider for Yjs
 * Connects the local Y.Doc to the Hocuspocus WebSocket server
 * Includes Yjs Awareness for presence (cursors, selections, user info)
 */

import { HocuspocusProvider, HocuspocusProviderWebsocket } from '@hocuspocus/provider';
import * as awarenessProtocol from 'y-protocols/awareness.js';
import { getBoard } from './doc';
import { getLocalPresence } from './user';

// WebSocket URL from environment variable with fallback
const WS_URL = import.meta.env?.VITE_WS_URL || 'ws://localhost:1234';

export const WS_RETRY_DELAY_MS = 2000;
export const WS_MAX_RETRY_DELAY_MS = 5000;

interface ProviderStatus {
  status: 'connecting' | 'connected' | 'offline';
}

export interface LastWsCloseInfo {
  code: number;
  reason: string;
}

let websocketInstance: HocuspocusProviderWebsocket | null = null;
let providerInstance: HocuspocusProvider | null = null;
let currentBoardId: string | null = null;
let awarenessInstance: awarenessProtocol.Awareness | null = null;
let lastWsClose: LastWsCloseInfo | null = null;
const lastWsCloseListeners = new Set<(info: LastWsCloseInfo | null) => void>();

function notifyLastWsCloseListeners(): void {
  for (const listener of lastWsCloseListeners) {
    listener(lastWsClose);
  }
}

export function getLastWsClose(): LastWsCloseInfo | null {
  return lastWsClose;
}

export function onLastWsCloseChange(
  callback: (info: LastWsCloseInfo | null) => void
): () => void {
  lastWsCloseListeners.add(callback);
  return () => {
    lastWsCloseListeners.delete(callback);
  };
}

/**
 * Connect to the Hocuspocus server for a specific board
 * Attaches provider to the shared websocket before opening, enforces >= 2s backoff
 * (capped at 5s), records the last WebSocket close code/reason, and sets up Awareness.
 */
export function connectToServer(boardId: string, wsUrl: string = WS_URL): HocuspocusProvider {
  // If already connected to this board, return existing provider
  if (providerInstance && currentBoardId === boardId) {
    if (!providerInstance.isAttached) {
      providerInstance.attach();
    }
    // Ensure awareness is set up even on reconnect
    if (providerInstance.awareness && !awarenessInstance) {
      setupAwareness(providerInstance);
    }
    return providerInstance;
  }

  // Disconnect from previous board if any
  if (providerInstance || websocketInstance) {
    disconnect();
  }

  const doc = getBoard(boardId).doc;
  currentBoardId = boardId;
  lastWsClose = null;
  notifyLastWsCloseListeners();

  websocketInstance = new HocuspocusProviderWebsocket({
    url: wsUrl,
    autoConnect: false,
    delay: WS_RETRY_DELAY_MS,
    minDelay: WS_RETRY_DELAY_MS,
    initialDelay: 0,
    factor: 1.5,
    maxDelay: WS_MAX_RETRY_DELAY_MS,
    maxAttempts: 0,
  });

  websocketInstance.on('close', (payload: { event?: { code?: number; reason?: string } }) => {
    const code = typeof payload?.event?.code === 'number' ? payload.event.code : 1006;
    const rawReason = payload?.event?.reason;
    const reason =
      typeof rawReason === 'string' && rawReason.trim() ? rawReason.trim() : '(none)';
    lastWsClose = { code, reason };
    notifyLastWsCloseListeners();
  });

  providerInstance = new HocuspocusProvider({
    websocketProvider: websocketInstance,
    name: boardId,
    document: doc,
  });

  // Set up awareness immediately (provider.awareness is available right away)
  if (providerInstance.awareness) {
    setupAwareness(providerInstance);
  }

  // Also set up on sync in case it wasn't ready yet
  providerInstance.on('sync', (isSynced: boolean) => {
    if (isSynced) {
      if (lastWsClose !== null) {
        lastWsClose = null;
        notifyLastWsCloseListeners();
      }
      if (providerInstance && !awarenessInstance) {
        setupAwareness(providerInstance);
      }
    }
  });

  // Attach listeners to websocketProvider BEFORE initiating connection
  providerInstance.attach();
  void websocketInstance.connect();

  return providerInstance;
}

/**
 * Trigger a WebSocket reconnect only when currently disconnected and not already retrying.
 */
export function reconnectIfDisconnected(): void {
  if (!websocketInstance || !providerInstance || providerInstance.isSynced) return;
  if (
    websocketInstance.status === 'disconnected' &&
    !websocketInstance.cancelWebsocketRetry
  ) {
    void websocketInstance.connect();
  }
}

// Track known remote users to detect join/leave
const knownRemoteUsers = new Map<number, { id: string; name: string; color: string; lightColor: string }>();

/**
 * Set up Yjs Awareness for presence
 */
function setupAwareness(provider: HocuspocusProvider): void {
  if (awarenessInstance) {
    return; // Already set up
  }

  const awareness = provider.awareness;
  if (!awareness) return;
  awarenessInstance = awareness;

  // Set local user state
  const localPresence = getLocalPresence();
  awareness.setLocalStateField('user', {
    id: localPresence.userId,
    name: localPresence.name,
    color: localPresence.color,
    lightColor: localPresence.lightColor,
  });

  // Initialize cursor/selection state
  awareness.setLocalStateField('cursor', null);
  awareness.setLocalStateField('selection', null);

  // Track known remote user clientIDs and their info
  knownRemoteUsers.clear();
  awareness.getStates().forEach((state, clientId) => {
    if (clientId !== awareness.clientID && state.user) {
      knownRemoteUsers.set(clientId, state.user as { id: string; name: string; color: string; lightColor: string });
    }
  });

  // Listen for awareness changes to detect join/leave
  awareness.on('change', () => {
    const currentUsers = new Map<number, { id: string; name: string; color: string; lightColor: string }>();
    awareness.getStates().forEach((state, clientId) => {
      if (clientId !== awareness.clientID && state.user) {
        currentUsers.set(clientId, state.user as { id: string; name: string; color: string; lightColor: string });
      }
    });

    // Detect joins (new users)
    currentUsers.forEach((user, clientId) => {
      if (!knownRemoteUsers.has(clientId)) {
        emitUserEvent('join', user);
      }
    });

    // Detect leaves (users no longer present)
    knownRemoteUsers.forEach((user, clientId) => {
      if (!currentUsers.has(clientId)) {
        emitUserEvent('leave', user);
      }
    });

    knownRemoteUsers.clear();
    currentUsers.forEach((user, clientId) => {
      knownRemoteUsers.set(clientId, user);
    });
  });
}

/**
 * Get the awareness instance
 */
export function getAwareness(): awarenessProtocol.Awareness | null {
  return awarenessInstance;
}

/**
 * Update local cursor position (in CANVAS coordinates) or null to hide
 * Throttled to ~25 Hz by caller
 */
export function updateCursorPosition(x: number, y: number | null, active: boolean = true): void {
  if (!awarenessInstance) return;

  if (!active || y === null) {
    awarenessInstance.setLocalStateField('cursor', null);
  } else {
    awarenessInstance.setLocalStateField('cursor', { x, y });
  }
}

/**
 * Update local selection (array of selected object IDs)
 */
export function updateSelection(objectIds: string[]): void {
  if (!awarenessInstance) return;

  awarenessInstance.setLocalStateField('selection', objectIds);
}

/**
 * Get all remote users' presence states
 */
export function getRemotePresence(): Array<{
  clientId: number;
  user: { id: string; name: string; color: string; lightColor: string };
  cursor: { x: number; y: number } | null;
  selection: string[] | null;
}> {
  if (!awarenessInstance) return [];

  const states = awarenessInstance.getStates();
  const result: Array<{
    clientId: number;
    user: { id: string; name: string; color: string; lightColor: string };
    cursor: { x: number; y: number } | null;
    selection: string[] | null;
  }> = [];

  states.forEach((state, clientId) => {
    if (clientId === awarenessInstance?.clientID) return; // Skip self

    const user = state.user as { id: string; name: string; color: string; lightColor: string } | undefined;
    const cursor = state.cursor as { x: number; y: number } | null | undefined;
    const selection = state.selection as string[] | null | undefined;

    if (user) {
      result.push({
        clientId,
        user,
        cursor: cursor || null,
        selection: selection || null,
      });
    }
  });

  return result;
}

// Callback type for user join/leave events
type UserEventCallback = (event: { type: 'join' | 'leave'; user: { id: string; name: string; color: string; lightColor: string } }) => void;

const userEventCallbacks: Set<UserEventCallback> = new Set();

/**
 * Subscribe to user join/leave events
 */
export function onUserEvent(callback: UserEventCallback): () => void {
  userEventCallbacks.add(callback);
  return () => {
    userEventCallbacks.delete(callback);
  };
}

/**
 * Emit user join/leave event
 */
function emitUserEvent(type: 'join' | 'leave', user: { id: string; name: string; color: string; lightColor: string }): void {
  userEventCallbacks.forEach(cb => cb({ type, user }));
}

/**
 * Subscribe to awareness changes
 */
export function onAwarenessChange(callback: () => void): () => void {
  if (!awarenessInstance) {
    return () => {};
  }

  awarenessInstance.on('change', callback);

  return () => {
    awarenessInstance?.off('change', callback);
  };
}

/**
 * Get the current provider instance
 */
export function getProvider(): HocuspocusProvider | null {
  return providerInstance;
}

/**
 * Get the connection status
 * "Connected" only after provider has synced (providerInstance.isSynced === true)
 * Otherwise "Connecting..." while connecting or waiting for sync
 */
export function getConnectionStatus(): ProviderStatus {
  if (!providerInstance) {
    return { status: 'offline' };
  }

  // Connected means WebSocket is open AND document is synced
  if (providerInstance.isSynced) {
    return { status: 'connected' };
  }

  const wsReadyState = websocketInstance?.webSocket?.readyState;
  if (
    wsReadyState === WebSocket.OPEN ||
    wsReadyState === WebSocket.CONNECTING ||
    websocketInstance?.status === 'connecting' ||
    websocketInstance?.status === 'connected'
  ) {
    return { status: 'connecting' };
  }

  return { status: 'offline' };
}

/**
 * Subscribe to connection status changes
 * Listens to 'status', 'synced', 'sync' events to update when sync completes
 */
export function onConnectionStatusChange(
  callback: (status: ProviderStatus) => void
): () => void {
  if (!providerInstance) {
    return () => {};
  }

  const handler = () => {
    callback(getConnectionStatus());
  };

  providerInstance.on('status', handler);
  // Listen for sync completion events
  providerInstance.on('synced', handler);
  providerInstance.on('sync', handler);

  return () => {
    providerInstance?.off('status', handler);
    providerInstance?.off('synced', handler);
    providerInstance?.off('sync', handler);
  };
}

/**
 * Disconnect from the server
 */
export function disconnect(): void {
  if (providerInstance) {
    providerInstance.destroy();
    providerInstance = null;
  }
  if (websocketInstance) {
    websocketInstance.destroy();
    websocketInstance = null;
  }
  currentBoardId = null;
  awarenessInstance = null;
  if (lastWsClose !== null) {
    lastWsClose = null;
    notifyLastWsCloseListeners();
  }
}