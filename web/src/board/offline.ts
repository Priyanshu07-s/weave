/**
 * Offline Persistence for Weave
 * Uses y-indexeddb for local-first persistence with sync on reconnect
 * PRD O1-O4: IndexedDB persistence, offline detection, sync on reconnect, conflict resolution
 */

// @ts-ignore - y-indexeddb has no type declarations but works at runtime
import { IndexeddbPersistence } from 'y-indexeddb';
import { getBoard } from './doc';
import { getProvider, onConnectionStatusChange } from './provider';

interface OfflineState {
  isOnline: boolean;
  isSyncing: boolean;
  lastSynced: number | null;
  pendingChanges: number;
}

let indexedDbProvider: IndexeddbPersistence | null = null;
let currentBoardId: string | null = null;
let offlineState: OfflineState = {
  isOnline: true,
  isSyncing: false,
  lastSynced: null,
  pendingChanges: 0,
};

const offlineCallbacks: Set<(state: OfflineState) => void> = new Set();

/**
 * Initialize IndexedDB persistence for a board
 * PRD O1: IndexedDB local persistence
 */
export function initOfflinePersistence(boardId: string): IndexeddbPersistence | null {
  // If already initialized for this board, return existing
  if (indexedDbProvider && currentBoardId === boardId) {
    return indexedDbProvider;
  }

  // Clean up previous if different board
  if (indexedDbProvider) {
    indexedDbProvider.destroy();
    indexedDbProvider = null;
  }

  currentBoardId = boardId;
  const board = getBoard(boardId);
  const doc = board.doc;

  try {
    // Create IndexedDB persistence
    // The name includes the boardId to separate data per board
    indexedDbProvider = new IndexeddbPersistence(`weave-${boardId}`, doc);

    // Track sync status
    indexedDbProvider.on('synced', () => {
      console.log('[Offline] IndexedDB synced');
      updateOfflineState({
        isSyncing: false,
        lastSynced: Date.now(),
        pendingChanges: 0,
      });
    });

    // Track when data is loaded from IndexedDB
    indexedDbProvider.on('sync', (isSynced: boolean) => {
      if (isSynced) {
        console.log('[Offline] Initial load from IndexedDB complete');
      }
    });

    // Track pending changes
    let changeCount = 0;
    doc.on('update', () => {
      changeCount++;
      updateOfflineState({ pendingChanges: changeCount });
    });

    console.log(`[Offline] IndexedDB persistence initialized for board: ${boardId}`);
    return indexedDbProvider;
  } catch (error) {
    console.error('[Offline] Failed to initialize IndexedDB persistence:', error);
    return null;
  }
}

/**
 * Get current offline state
 */
export function getOfflineState(): OfflineState {
  return { ...offlineState };
}

/**
 * Subscribe to offline state changes
 */
export function onOfflineStateChange(callback: (state: OfflineState) => void): () => void {
  offlineCallbacks.add(callback);
  // Call immediately with current state
  callback(getOfflineState());
  return () => offlineCallbacks.delete(callback);
}

/**
 * Update offline state and notify subscribers
 */
function updateOfflineState(partial: Partial<OfflineState>): void {
  offlineState = { ...offlineState, ...partial };
  offlineCallbacks.forEach(cb => cb(offlineState));
}

/**
 * Initialize online/offline detection
 * PRD O2: Offline detection and indicator
 */
export function initOnlineDetection(): void {
  // Set initial state
  updateOfflineState({ isOnline: navigator.onLine });

  // Listen for online/offline events
  window.addEventListener('online', handleOnline);
  window.addEventListener('offline', handleOffline);

  // Also monitor WebSocket connection status
  onConnectionStatusChange((status) => {
    const isOnline = status.status === 'connected';
    if (isOnline !== offlineState.isOnline) {
      updateOfflineState({ isOnline });

      if (isOnline) {
        handleOnline();
      }
    }
  });
}

/**
 * Handle coming online
 * PRD O3: Sync on reconnect
 */
async function handleOnline(): Promise<void> {
  console.log('[Offline] Browser online - syncing...');
  updateOfflineState({ isOnline: true, isSyncing: true });

  if (!indexedDbProvider || !currentBoardId) {
    updateOfflineState({ isSyncing: false });
    return;
  }

  const provider = getProvider();
  if (!provider) {
    updateOfflineState({ isSyncing: false });
    return;
  }

  try {
    // Wait for provider to connect and sync
    await waitForProviderSync(provider, 10000);

    // IndexedDB provider will automatically sync pending changes
    // when the WebSocket provider connects and receives updates

    updateOfflineState({
      isSyncing: false,
      lastSynced: Date.now(),
      pendingChanges: 0,
    });
    console.log('[Offline] Sync complete');
  } catch (error) {
    console.error('[Offline] Sync failed:', error);
    updateOfflineState({ isSyncing: false });
  }
}

/**
 * Handle going offline
 */
function handleOffline(): void {
  console.log('[Offline] Browser offline');
  updateOfflineState({ isOnline: false, isSyncing: false });
}

/**
 * Wait for provider to sync
 */
function waitForProviderSync(provider: any, timeout: number): Promise<void> {
  return new Promise((resolve, reject) => {
    if (provider.synced === true) {
      resolve();
      return;
    }

    const handler = (data: { state: boolean }) => {
      if (data.state === true) {
        provider.off('synced', handler);
        resolve();
      }
    };

    provider.on('synced', handler);

    setTimeout(() => {
      provider.off('synced', handler);
      reject(new Error('Sync timeout'));
    }, timeout);
  });
}

/**
 * Force sync - useful for manual sync button
 * PRD O4: Conflict resolution (Yjs handles automatically via CRDT)
 */
export async function forceSync(): Promise<void> {
  if (!indexedDbProvider || !currentBoardId) {
    console.log('[Offline] No IndexedDB provider to sync');
    return;
  }

  const provider = getProvider();
  if (!provider) {
    console.log('[Offline] No WebSocket provider');
    return;
  }

  if (provider.synced) {
    console.log('[Offline] Already synced');
    return;
  }

  updateOfflineState({ isSyncing: true });

  try {
    await waitForProviderSync(provider, 10000);
    updateOfflineState({
      isSyncing: false,
      lastSynced: Date.now(),
      pendingChanges: 0,
    });
    console.log('[Offline] Force sync complete');
  } catch (error) {
    console.error('[Offline] Force sync failed:', error);
    updateOfflineState({ isSyncing: false });
    throw error;
  }
}

/**
 * Clear offline data for a board (for testing/logout)
 */
export async function clearOfflineData(boardId: string): Promise<void> {
  try {
    const dbName = `weave-${boardId}`;
    // Note: IndexedDB doesn't have a simple delete API in y-indexeddb
    // We can only clear by opening and clearing stores, or use indexedDB.deleteDatabase
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase(dbName);
      request.onsuccess = () => {
        console.log(`[Offline] Cleared IndexedDB for ${boardId}`);
        resolve();
      };
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error('Database blocked'));
    });
  } catch (error) {
    console.error('[Offline] Failed to clear offline data:', error);
  }
}

/**
 * Cleanup offline persistence
 */
export function cleanupOffline(): void {
  if (indexedDbProvider) {
    indexedDbProvider.destroy();
    indexedDbProvider = null;
    currentBoardId = null;
  }
  window.removeEventListener('online', handleOnline);
  window.removeEventListener('offline', handleOffline);
  updateOfflineState({
    isOnline: true,
    isSyncing: false,
    lastSynced: null,
    pendingChanges: 0,
  });
  offlineCallbacks.clear();
}