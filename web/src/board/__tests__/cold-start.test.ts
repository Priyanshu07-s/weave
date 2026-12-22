/**
 * Tests for cold-start health polling (5s timeout every 5s),
 * 60s diagnostic transition ("Cannot reach the server" vs origin rejected),
 * collapsible Details with VITE_API_URL and VITE_WS_URL, and offline usability.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import {
  COLD_START_BANNER_DELAY_MS,
  COLD_START_DIAGNOSTIC_MS,
  COLD_START_HEALTH_TIMEOUT_MS,
  COLD_START_ORIGIN_REJECTED_TEXT,
  COLD_START_POLL_INTERVAL_MS,
  COLD_START_UNREACHABLE_TEXT,
  COLD_START_WAKING_TEXT,
  pingServerHealth,
  startColdStartMonitor,
  useColdStartBanner,
  type ColdStartState,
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

describe('Cold-start health polling & diagnostic banner', () => {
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

  it('aborts /health request after 5s timeout if server hangs', async () => {
    const signals: AbortSignal[] = [];
    const hangingFetch = vi.fn((_url: string, init?: RequestInit) => {
      if (init?.signal) signals.push(init.signal);
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('Aborted', 'AbortError'));
        });
      });
    });

    const promise = pingServerHealth(
      'https://weave-api.example.com/',
      hangingFetch as unknown as typeof fetch
    );

    expect(signals).toHaveLength(1);
    expect(signals[0].aborted).toBe(false);

    await vi.advanceTimersByTimeAsync(COLD_START_HEALTH_TIMEOUT_MS);
    expect(signals[0].aborted).toBe(true);
    expect(await promise).toBe(false);
  });

  it('polls GET /health every 5s, shows waking up for 60s, and stops on sync', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    const onRetryConnect = vi.fn();
    const states: ColdStartState[] = [];

    const handle = startColdStartMonitor(false, {
      apiUrl: 'https://weave-api.example.com/',
      wsUrl: 'wss://weave-api.example.com/websocket',
      fetchFn: fetchMock as unknown as typeof fetch,
      onRetryConnect,
      onStateChange: (s) => states.push(s),
    });

    // Immediate health poll at t=0
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenLastCalledWith(
      'https://weave-api.example.com/health',
      expect.objectContaining({ method: 'GET', signal: expect.any(AbortSignal) })
    );

    // At 3s: waking banner appears
    await vi.advanceTimersByTimeAsync(COLD_START_BANNER_DELAY_MS);
    expect(states[states.length - 1].status).toBe('waking');
    expect(states[states.length - 1].message).toBe(COLD_START_WAKING_TEXT);

    // At 5s & 10s: polls every 5s
    await vi.advanceTimersByTimeAsync(COLD_START_POLL_INTERVAL_MS * 2);
    expect(fetchMock).toHaveBeenCalledTimes(3); // t=0, t=5s, t=10s
    expect(onRetryConnect).toHaveBeenCalled();

    // Syncing clears banner and stops polling
    handle.markSynced(true);
    expect(states[states.length - 1].status).toBe('hidden');

    const countAfterSync = fetchMock.mock.calls.length;
    await vi.advanceTimersByTimeAsync(15_000);
    expect(fetchMock).toHaveBeenCalledTimes(countAfterSync);

    handle.stop();
  });

  it('after 60s shows "Cannot reach the server" with Details URLs when /health fails', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));

    function Harness() {
      const state = useColdStartBanner(false, {
        apiUrl: 'https://weave-api.example.com/',
        wsUrl: 'wss://weave-api.example.com/websocket',
        fetchFn: fetchMock as unknown as typeof fetch,
      });

      if (state.status === 'hidden') return null;
      return React.createElement(
        'div',
        { 'data-testid': 'cold-start-banner', role: 'status' },
        React.createElement('span', null, state.message),
        state.status === 'unreachable' || state.status === 'origin_rejected'
          ? React.createElement(
              'details',
              { className: 'cold-start-details' },
              React.createElement('summary', null, 'Details'),
              React.createElement('div', null, `VITE_API_URL: ${state.apiUrl}`),
              React.createElement('div', null, `VITE_WS_URL: ${state.wsUrl}`)
            )
          : null
      );
    }

    root = createRoot(container);
    await act(async () => {
      root!.render(React.createElement(Harness));
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(COLD_START_BANNER_DELAY_MS);
    });
    expect(container.textContent).toContain(COLD_START_WAKING_TEXT);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(COLD_START_DIAGNOSTIC_MS - COLD_START_BANNER_DELAY_MS);
    });

    const banner = container.querySelector('[data-testid="cold-start-banner"]');
    expect(banner).not.toBeNull();
    expect(banner!.textContent).toContain(COLD_START_UNREACHABLE_TEXT);
    const details = banner!.querySelector('details');
    expect(details).not.toBeNull();
    expect(details!.querySelector('summary')?.textContent).toBe('Details');
    expect(details!.textContent).toContain('https://weave-api.example.com');
    expect(details!.textContent).toContain('wss://weave-api.example.com/websocket');
  });

  it('after 60s shows "The server rejected this website (origin not allowed)" when /health succeeds but WebSocket fails', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });

    function Harness() {
      const state = useColdStartBanner(false, {
        apiUrl: 'https://weave-api.example.com',
        wsUrl: 'wss://weave-api.example.com',
        fetchFn: fetchMock as unknown as typeof fetch,
      });

      if (state.status === 'hidden') return null;
      return React.createElement(
        'div',
        { 'data-testid': 'cold-start-banner', role: 'status' },
        React.createElement('span', null, state.message),
        state.status === 'unreachable' || state.status === 'origin_rejected'
          ? React.createElement(
              'details',
              { className: 'cold-start-details' },
              React.createElement('summary', null, 'Details'),
              React.createElement('div', null, `VITE_API_URL: ${state.apiUrl}`),
              React.createElement('div', null, `VITE_WS_URL: ${state.wsUrl}`)
            )
          : null
      );
    }

    root = createRoot(container);
    await act(async () => {
      root!.render(React.createElement(Harness));
    });

    // Advance past 60s without WebSocket sync while /health returns 200 OK
    await act(async () => {
      await vi.advanceTimersByTimeAsync(COLD_START_DIAGNOSTIC_MS);
    });

    const banner = container.querySelector('[data-testid="cold-start-banner"]');
    expect(banner).not.toBeNull();
    expect(banner!.textContent).toContain(COLD_START_ORIGIN_REJECTED_TEXT);
    const details = banner!.querySelector('details');
    expect(details).not.toBeNull();
    expect(details!.textContent).toContain('https://weave-api.example.com');
    expect(details!.textContent).toContain('wss://weave-api.example.com');
  });

  it('redirects / immediately to a new board and keeps board usable offline while waiting', async () => {
    const failingFetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    global.fetch = failingFetch as unknown as typeof fetch;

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

    expect(currentPath).toMatch(/^\/board\/[A-Za-z0-9_-]{21}$/);
    expect(container.querySelector('.toolbar')).not.toBeNull();
    expect(container.querySelector('svg.canvas')).not.toBeNull();

    // Advance past 60s: diagnostic banner renders, board UI stays mounted and usable
    await act(async () => {
      await vi.advanceTimersByTimeAsync(COLD_START_DIAGNOSTIC_MS);
    });
    expect(container.querySelector('[data-testid="cold-start-banner"]')?.textContent).toContain(
      COLD_START_UNREACHABLE_TEXT
    );
    expect(container.querySelector('.toolbar')).not.toBeNull();
    expect(container.querySelector('svg.canvas')).not.toBeNull();
  });
});
