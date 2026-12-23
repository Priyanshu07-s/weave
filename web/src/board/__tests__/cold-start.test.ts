/**
 * Fake-timer tests for cold-start health polling (every 5s, 5s timeout):
 * - Waking up banner for first 60s when /health times out or returns 503
 * - Immediate origin-rejection banner on 403 or CORS/network error (never claims "Waking up")
 * - Live connection failure banner when /health is OK but WebSocket fails to connect
 * - Collapsible Details showing VITE_API_URL, VITE_WS_URL, and page origin
 * - Board stays usable offline while waiting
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
  COLD_START_WS_FAILED_TEXT,
  COLD_START_WS_GRACE_MS,
  checkServerHealth,
  formatLastWsClose,
  startColdStartMonitor,
  useColdStartBanner,
  type ColdStartState,
  type LastWsCloseSummary,
} from '../coldStart';
import { generateBoardId } from '../boardId';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let mockLastWsClose: LastWsCloseSummary | null = null;
const mockLastCloseListeners = new Set<(info: LastWsCloseSummary | null) => void>();

vi.mock('../provider', () => ({
  WS_RETRY_DELAY_MS: 2000,
  connectToServer: vi.fn(),
  getConnectionStatus: vi.fn(() => ({ status: 'connecting' })),
  getLastWsClose: vi.fn(() => mockLastWsClose),
  getProvider: vi.fn(() => ({ isSynced: false, connect: vi.fn() })),
  onConnectionStatusChange: vi.fn(() => () => {}),
  onLastWsCloseChange: vi.fn((cb: (info: LastWsCloseSummary | null) => void) => {
    mockLastCloseListeners.add(cb);
    return () => {
      mockLastCloseListeners.delete(cb);
    };
  }),
  reconnectIfDisconnected: vi.fn(),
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

function renderDiagnosticHarness(
  fetchMock: ReturnType<typeof vi.fn>,
  apiUrl = 'https://weave-api.example.com/',
  wsUrl = 'wss://weave-api.example.com/websocket',
  pageOrigin = 'https://weave-git-main-myself-f31e.vercel.app'
) {
  function Harness() {
    const state = useColdStartBanner(false, {
      apiUrl,
      wsUrl,
      pageOrigin,
      fetchFn: fetchMock as unknown as typeof fetch,
    });

    if (state.status === 'hidden') return null;
    return React.createElement(
      'div',
      { 'data-testid': 'cold-start-banner', role: 'status' },
      React.createElement('span', null, state.message),
      React.createElement(
        'details',
        { className: 'cold-start-details' },
        React.createElement('summary', null, 'Details'),
        React.createElement('div', null, `VITE_API_URL: ${state.apiUrl}`),
        React.createElement('div', null, `VITE_WS_URL: ${state.wsUrl}`),
        React.createElement('div', null, `Origin: ${state.pageOrigin}`)
      )
    );
  }
  return Harness;
}

describe('Cold-start health polling & diagnostic banner', () => {
  let container: HTMLDivElement;
  let root: Root | null = null;

  beforeEach(() => {
    vi.useFakeTimers();
    mockLastWsClose = null;
    mockLastCloseListeners.clear();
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

  it('aborts /health after 5s timeout and classifies timeout vs 403 vs CORS/network error', async () => {
    const signals: AbortSignal[] = [];
    const hangingFetch = vi.fn((_url: string, init?: RequestInit) => {
      if (init?.signal) signals.push(init.signal);
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('Aborted', 'AbortError'));
        });
      });
    });

    const timeoutPromise = checkServerHealth(
      'https://weave-api.example.com/',
      hangingFetch as unknown as typeof fetch
    );
    await vi.advanceTimersByTimeAsync(COLD_START_HEALTH_TIMEOUT_MS);
    expect(signals[0].aborted).toBe(true);
    expect(await timeoutPromise).toBe('timeout');

    const forbiddenFetch = vi.fn().mockResolvedValue({ ok: false, status: 403, type: 'cors' });
    expect(await checkServerHealth('https://weave-api.example.com', forbiddenFetch as unknown as typeof fetch)).toBe(
      'rejected'
    );

    const corsErrorFetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    expect(await checkServerHealth('https://weave-api.example.com', corsErrorFetch as unknown as typeof fetch)).toBe(
      'cors_or_network_error'
    );
  });

  it('shows waking banner for 60s on sleeping server (503/timeout) and polls every 5s until sync', async () => {
    const sleepingFetch = vi.fn().mockResolvedValue({ ok: false, status: 503, type: 'cors' });
    const onRetryConnect = vi.fn();
    const states: ColdStartState[] = [];

    const handle = startColdStartMonitor(false, {
      apiUrl: 'https://weave-api.example.com/',
      wsUrl: 'wss://weave-api.example.com/websocket',
      pageOrigin: 'https://weave-abc-myself-f31e.vercel.app',
      fetchFn: sleepingFetch as unknown as typeof fetch,
      onRetryConnect,
      onStateChange: (s) => states.push(s),
    });

    expect(sleepingFetch).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(COLD_START_BANNER_DELAY_MS);
    expect(states[states.length - 1].status).toBe('waking');
    expect(states[states.length - 1].message).toBe(COLD_START_WAKING_TEXT);

    await vi.advanceTimersByTimeAsync(COLD_START_POLL_INTERVAL_MS * 2);
    expect(sleepingFetch).toHaveBeenCalledTimes(3); // t=0, t=5s, t=10s
    expect(onRetryConnect).toHaveBeenCalled();

    handle.markSynced(true);
    expect(states[states.length - 1].status).toBe('hidden');

    const pollsAtSync = sleepingFetch.mock.calls.length;
    await vi.advanceTimersByTimeAsync(15_000);
    expect(sleepingFetch).toHaveBeenCalledTimes(pollsAtSync);

    handle.stop();
  });

  it('shows origin-not-allowed message immediately on /health 403 or CORS/network error without waiting 60s', async () => {
    const corsErrorFetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    const Harness = renderDiagnosticHarness(corsErrorFetch);

    root = createRoot(container);
    await act(async () => {
      root!.render(React.createElement(Harness));
    });

    // Flush microtask from immediate fetch at t=0 (no timer advance!)
    await act(async () => {
      await Promise.resolve();
    });

    const banner = container.querySelector('[data-testid="cold-start-banner"]');
    expect(banner).not.toBeNull();
    expect(banner!.textContent).toContain(COLD_START_ORIGIN_REJECTED_TEXT);
    expect(banner!.textContent).not.toContain(COLD_START_WAKING_TEXT);

    const details = banner!.querySelector('details');
    expect(details).not.toBeNull();
    expect(details!.querySelector('summary')?.textContent).toBe('Details');
    expect(details!.textContent).toContain('https://weave-api.example.com');
    expect(details!.textContent).toContain('wss://weave-api.example.com/websocket');
    expect(details!.textContent).toContain('https://weave-git-main-myself-f31e.vercel.app');

    // Also test explicit HTTP 403 response
    await act(async () => {
      root!.unmount();
    });
    const forbiddenFetch = vi.fn().mockResolvedValue({ ok: false, status: 403, type: 'cors' });
    const ForbiddenHarness = renderDiagnosticHarness(forbiddenFetch);
    root = createRoot(container);
    await act(async () => {
      root!.render(React.createElement(ForbiddenHarness));
      await Promise.resolve();
    });
    expect(container.querySelector('[data-testid="cold-start-banner"]')?.textContent).toContain(
      COLD_START_ORIGIN_REJECTED_TEXT
    );
  });

  it('shows live connection failed with URLs + page origin in Details when /health is OK but WebSocket does not connect', async () => {
    const okFetch = vi.fn().mockResolvedValue({ ok: true, status: 200, type: 'cors' });
    const Harness = renderDiagnosticHarness(okFetch);

    root = createRoot(container);
    await act(async () => {
      root!.render(React.createElement(Harness));
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(COLD_START_WS_GRACE_MS);
    });

    const banner = container.querySelector('[data-testid="cold-start-banner"]');
    expect(banner).not.toBeNull();
    expect(banner!.textContent).toContain(COLD_START_WS_FAILED_TEXT);

    const details = banner!.querySelector('details');
    expect(details).not.toBeNull();
    expect(details!.textContent).toContain('https://weave-api.example.com');
    expect(details!.textContent).toContain('wss://weave-api.example.com/websocket');
    expect(details!.textContent).toContain('https://weave-git-main-myself-f31e.vercel.app');
  });

  it('redirects / immediately, stays usable offline while waiting, and shows unreachable past 60s on timeout', async () => {
    const timeoutFetch = vi.fn((_url: string, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('Aborted', 'AbortError'));
        });
      });
    });
    global.fetch = timeoutFetch as unknown as typeof fetch;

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

    expect(currentPath).toMatch(/^\/board\/[a-z0-9]{16}$/);
    expect(generateBoardId()).toMatch(/^[a-z0-9]{16}$/);
    expect(container.querySelector('.toolbar')).not.toBeNull();
    expect(container.querySelector('svg.canvas')).not.toBeNull();

    // Emit a WebSocket close event (1006) before advancing timers
    await act(async () => {
      mockLastWsClose = { code: 1006, reason: 'abnormal closure' };
      for (const listener of mockLastCloseListeners) {
        listener(mockLastWsClose);
      }
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(COLD_START_BANNER_DELAY_MS);
    });
    expect(container.querySelector('[data-testid="cold-start-banner"]')?.textContent).toContain(
      COLD_START_WAKING_TEXT
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(COLD_START_DIAGNOSTIC_MS - COLD_START_BANNER_DELAY_MS);
    });
    const banner = container.querySelector('[data-testid="cold-start-banner"]');
    expect(banner?.textContent).toContain(COLD_START_UNREACHABLE_TEXT);
    expect(banner?.querySelector('details')?.textContent).toContain('Origin');
    expect(banner?.querySelector('details')?.textContent).toContain(
      'Last close: code 1006, reason abnormal closure'
    );
    expect(formatLastWsClose({ code: 1006, reason: '' })).toBe('Last close: code 1006, reason (none)');
    expect(container.querySelector('.toolbar')).not.toBeNull();
    expect(container.querySelector('svg.canvas')).not.toBeNull();
  });

  it('keeps existing board URLs with "-" and "_" working directly', async () => {
    const okFetch = vi.fn().mockResolvedValue({ ok: true, status: 200, type: 'cors' });
    global.fetch = okFetch as unknown as typeof fetch;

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
          { initialEntries: ['/board/lzSsJflrcEsiHjD2UhAG_'] },
          React.createElement(App),
          React.createElement(LocationObserver)
        )
      );
    });

    expect(currentPath).toBe('/board/lzSsJflrcEsiHjD2UhAG_');
    expect(container.querySelector('.toolbar')).not.toBeNull();
    expect(container.querySelector('svg.canvas')).not.toBeNull();
  });
});
