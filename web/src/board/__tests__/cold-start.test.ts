/**
 * Tests for server cold-start health wake, delayed banner, capped retry backoff,
 * and instant offline '/' route redirect.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import {
  COLD_START_BANNER_DELAY_MS,
  COLD_START_BANNER_TEXT,
  COLD_START_MAX_BACKOFF_MS,
  computeColdStartBackoffMs,
  startColdStartMonitor,
  useColdStartBanner,
} from '../coldStart';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../provider', () => ({
  connectToServer: vi.fn(),
  getConnectionStatus: vi.fn(() => ({ status: 'connecting' })),
  getProvider: vi.fn(() => ({ isSynced: false, connect: vi.fn() })),
  onConnectionStatusChange: vi.fn(() => () => {}),
  updateCursorPosition: vi.fn(),
  updateSelection: vi.fn(),
  getRemotePresence: vi.fn(() => []),
  onAwarenessChange: vi.fn(() => () => {}),
}));

vi.mock('../offline', () => ({
  initOfflinePersistence: vi.fn(),
  initOnlineDetection: vi.fn(),
  getOfflineState: vi.fn(() => ({ isOnline: true, isSyncing: false, lastSynced: null, pendingChanges: 0 })),
  onOfflineStateChange: vi.fn(() => () => {}),
  forceSync: vi.fn(),
}));

import App from '../../App';

describe('Cold-start handling', () => {
  let container: HTMLDivElement;
  let root: Root | null = null;

  beforeEach(() => {
    vi.useFakeTimers();
    container = document.createElement('div');
    document.body.appendChild(container);
    localStorage.setItem('weave-display-name', 'Tester');
  });

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root!.unmount();
      });
      root = null;
    }
    container.remove();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('caps exponential retry backoff at 5 seconds', () => {
    expect(computeColdStartBackoffMs(0)).toBe(1000);
    expect(computeColdStartBackoffMs(1)).toBe(1500);
    expect(computeColdStartBackoffMs(2)).toBe(2250);
    expect(computeColdStartBackoffMs(3)).toBe(3375);
    expect(computeColdStartBackoffMs(4)).toBe(5000);
    expect(computeColdStartBackoffMs(10)).toBe(COLD_START_MAX_BACKOFF_MS);
  });

  it('fires GET /health immediately, shows banner only after 3s if unsynced, and hides on sync', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    const onRetryConnect = vi.fn();
    const bannerStates: boolean[] = [];

    const handle = startColdStartMonitor(false, {
      apiUrl: 'https://weave-api.example.com/',
      fetchFn: fetchMock as unknown as typeof fetch,
      onRetryConnect,
      onBannerChange: (visible) => bannerStates.push(visible),
    });

    // Immediate health ping at t=0
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('https://weave-api.example.com/health', { method: 'GET' });
    expect(bannerStates).toEqual([]);

    // Before 3s: banner not visible yet
    await vi.advanceTimersByTimeAsync(COLD_START_BANNER_DELAY_MS - 100);
    expect(bannerStates).not.toContain(true);
    expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(onRetryConnect).toHaveBeenCalled();

    // At 3s: banner appears
    await vi.advanceTimersByTimeAsync(100);
    expect(bannerStates[bannerStates.length - 1]).toBe(true);

    // Keeps retrying up to 5s cap
    const callsAt3s = fetchMock.mock.calls.length;
    await vi.advanceTimersByTimeAsync(6000);
    expect(fetchMock.mock.calls.length).toBeGreaterThan(callsAt3s);

    // When synced completes, banner clears and no further retries fire
    handle.markSynced(true);
    expect(bannerStates[bannerStates.length - 1]).toBe(false);

    const callsAtSync = fetchMock.mock.calls.length;
    await vi.advanceTimersByTimeAsync(10000);
    expect(fetchMock.mock.calls.length).toBe(callsAtSync);

    handle.stop();
  });

  it('renders cold-start banner UI after 3s and removes it when synced', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 503 });
    let setSyncedExternal: ((synced: boolean) => void) | null = null;

    function BannerHarness() {
      const [isSynced, setIsSynced] = React.useState(false);
      setSyncedExternal = setIsSynced;
      const showBanner = useColdStartBanner(isSynced, {
        apiUrl: 'https://weave-api.example.com',
        fetchFn: fetchMock as unknown as typeof fetch,
      });

      return React.createElement(
        'div',
        null,
        showBanner
          ? React.createElement(
              'div',
              { 'data-testid': 'cold-start-banner', role: 'status' },
              React.createElement('span', { className: 'cold-start-spinner' }),
              React.createElement('span', null, COLD_START_BANNER_TEXT)
            )
          : null
      );
    }

    root = createRoot(container);
    await act(async () => {
      root!.render(React.createElement(BannerHarness));
    });

    expect(fetchMock).toHaveBeenCalledWith('https://weave-api.example.com/health', { method: 'GET' });
    expect(container.querySelector('[data-testid="cold-start-banner"]')).toBeNull();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2900);
    });
    expect(container.querySelector('[data-testid="cold-start-banner"]')).toBeNull();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    const banner = container.querySelector('[data-testid="cold-start-banner"]');
    expect(banner).not.toBeNull();
    expect(banner!.textContent).toContain(COLD_START_BANNER_TEXT);
    expect(banner!.querySelector('.cold-start-spinner')).not.toBeNull();

    await act(async () => {
      setSyncedExternal?.(true);
    });
    expect(container.querySelector('[data-testid="cold-start-banner"]')).toBeNull();
  });

  it('redirects / immediately to a new board without waiting for network and renders board offline', async () => {
    // Pending health fetch that never resolves during initial load
    const neverResolvingFetch = vi.fn(() => new Promise<Response>(() => {}));
    global.fetch = neverResolvingFetch as unknown as typeof fetch;

    let currentPath = '';
    function LocationObserver() {
      const loc = useLocation();
      currentPath = loc.pathname;
      return null;
    }

    root = createRoot(container);
    await act(async () => {
      root!.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/'] },
          React.createElement(App),
          React.createElement(LocationObserver)
        )
      );
    });

    // Should redirect synchronously to /board/<nanoid(21)>
    expect(currentPath).toMatch(/^\/board\/[A-Za-z0-9_-]{21}$/);
    // Board renders immediately (never blank screen)
    expect(container.querySelector('.toolbar')).not.toBeNull();
    expect(container.querySelector('svg.canvas')).not.toBeNull();
  });
});
