/**
 * Server cold-start health polling and 60s diagnostic banner logic.
 * - Immediately and every 5s polls GET {VITE_API_URL}/health with a 5s timeout.
 * - Shows "Waking up the server (can take up to a minute)" during the first 60s.
 * - After 60s without WebSocket sync, diagnoses the reason:
 *   - "Cannot reach the server" if /health fails
 *   - "The server rejected this website (origin not allowed)" if /health succeeds
 *   along with VITE_API_URL and VITE_WS_URL in a collapsible Details view.
 */

import { useEffect, useState } from 'react';

export const COLD_START_BANNER_DELAY_MS = 3000;
export const COLD_START_DIAGNOSTIC_MS = 60_000;
export const COLD_START_POLL_INTERVAL_MS = 5000;
export const COLD_START_HEALTH_TIMEOUT_MS = 5000;

export const COLD_START_WAKING_TEXT =
  'Waking up the server (can take up to a minute)';
export const COLD_START_UNREACHABLE_TEXT = 'Cannot reach the server';
export const COLD_START_ORIGIN_REJECTED_TEXT =
  'The server rejected this website (origin not allowed)';

export type ColdStartStatus = 'hidden' | 'waking' | 'unreachable' | 'origin_rejected';

export interface ColdStartState {
  status: ColdStartStatus;
  message: string | null;
  apiUrl: string;
  wsUrl: string;
  healthOk: boolean | null;
}

export function getApiBaseUrl(overrideUrl?: string): string {
  const raw =
    overrideUrl ??
    import.meta.env?.VITE_API_URL ??
    'http://localhost:1234';
  return raw.replace(/\/+$/, '');
}

export function getWsUrl(overrideUrl?: string): string {
  return (
    overrideUrl ??
    import.meta.env?.VITE_WS_URL ??
    'ws://localhost:1234'
  );
}

export async function pingServerHealth(
  apiUrl?: string,
  fetchFn: typeof fetch = fetch,
  timeoutMs: number = COLD_START_HEALTH_TIMEOUT_MS
): Promise<boolean> {
  const url = `${getApiBaseUrl(apiUrl)}/health`;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchFn(url, {
      method: 'GET',
      signal: controller.signal,
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timeoutId);
  }
}

export interface ColdStartMonitorOptions {
  apiUrl?: string;
  wsUrl?: string;
  bannerDelayMs?: number;
  diagnosticDelayMs?: number;
  pollIntervalMs?: number;
  healthTimeoutMs?: number;
  fetchFn?: typeof fetch;
  onRetryConnect?: () => void;
  onStateChange: (state: ColdStartState) => void;
}

export interface ColdStartMonitorHandle {
  markSynced: (synced: boolean) => void;
  stop: () => void;
}

/**
 * Starts health polling and timed cold-start / origin-rejection diagnostics.
 */
export function startColdStartMonitor(
  isInitiallySynced: boolean,
  options: ColdStartMonitorOptions
): ColdStartMonitorHandle {
  const apiUrl = getApiBaseUrl(options.apiUrl);
  const wsUrl = getWsUrl(options.wsUrl);
  const bannerDelayMs = options.bannerDelayMs ?? COLD_START_BANNER_DELAY_MS;
  const diagnosticDelayMs = options.diagnosticDelayMs ?? COLD_START_DIAGNOSTIC_MS;
  const pollIntervalMs = options.pollIntervalMs ?? COLD_START_POLL_INTERVAL_MS;
  const healthTimeoutMs = options.healthTimeoutMs ?? COLD_START_HEALTH_TIMEOUT_MS;
  const fetchFn = options.fetchFn ?? fetch;

  const startedAt = Date.now();
  let stopped = false;
  let synced = isInitiallySynced;
  let healthOk: boolean | null = null;
  let lastKey = '';

  let bannerTimer: ReturnType<typeof setTimeout> | null = null;
  let diagnosticTimer: ReturnType<typeof setTimeout> | null = null;
  let pollInterval: ReturnType<typeof setInterval> | null = null;

  const clearTimers = () => {
    if (bannerTimer !== null) {
      clearTimeout(bannerTimer);
      bannerTimer = null;
    }
    if (diagnosticTimer !== null) {
      clearTimeout(diagnosticTimer);
      diagnosticTimer = null;
    }
    if (pollInterval !== null) {
      clearInterval(pollInterval);
      pollInterval = null;
    }
  };

  const computeState = (): ColdStartState => {
    if (synced) {
      return { status: 'hidden', message: null, apiUrl, wsUrl, healthOk };
    }
    const elapsed = Date.now() - startedAt;
    if (elapsed < bannerDelayMs) {
      return { status: 'hidden', message: null, apiUrl, wsUrl, healthOk };
    }
    if (elapsed < diagnosticDelayMs) {
      return {
        status: 'waking',
        message: COLD_START_WAKING_TEXT,
        apiUrl,
        wsUrl,
        healthOk,
      };
    }
    if (healthOk === true) {
      return {
        status: 'origin_rejected',
        message: COLD_START_ORIGIN_REJECTED_TEXT,
        apiUrl,
        wsUrl,
        healthOk,
      };
    }
    return {
      status: 'unreachable',
      message: COLD_START_UNREACHABLE_TEXT,
      apiUrl,
      wsUrl,
      healthOk,
    };
  };

  const emitIfChanged = () => {
    if (stopped) return;
    const next = computeState();
    const key = `${next.status}|${next.message ?? ''}|${String(next.healthOk)}`;
    if (key !== lastKey) {
      lastKey = key;
      options.onStateChange(next);
    }
  };

  const runHealthPoll = () => {
    if (stopped || synced) return;
    void pingServerHealth(apiUrl, fetchFn, healthTimeoutMs).then((ok) => {
      if (stopped || synced) return;
      healthOk = ok;
      emitIfChanged();
    });
  };

  // Emit initial hidden state so URLs are populated cleanly
  emitIfChanged();

  if (!synced) {
    runHealthPoll();

    bannerTimer = setTimeout(() => {
      emitIfChanged();
    }, bannerDelayMs);

    diagnosticTimer = setTimeout(() => {
      emitIfChanged();
    }, diagnosticDelayMs);

    pollInterval = setInterval(() => {
      if (stopped || synced) return;
      options.onRetryConnect?.();
      runHealthPoll();
    }, pollIntervalMs);
  }

  return {
    markSynced(nextSynced: boolean) {
      synced = nextSynced;
      if (nextSynced) {
        clearTimers();
      }
      emitIfChanged();
    },
    stop() {
      stopped = true;
      clearTimers();
    },
  };
}

/**
 * React hook wrapping startColdStartMonitor for Board.tsx.
 */
export function useColdStartBanner(
  isSynced: boolean,
  options: Omit<ColdStartMonitorOptions, 'onStateChange'> = {}
): ColdStartState {
  const apiUrl = getApiBaseUrl(options.apiUrl);
  const wsUrl = getWsUrl(options.wsUrl);
  const [state, setState] = useState<ColdStartState>({
    status: 'hidden',
    message: null,
    apiUrl,
    wsUrl,
    healthOk: null,
  });

  useEffect(() => {
    if (isSynced) {
      setState((prev) =>
        prev.status === 'hidden'
          ? prev
          : { status: 'hidden', message: null, apiUrl, wsUrl, healthOk: prev.healthOk }
      );
      return;
    }

    const handle = startColdStartMonitor(false, {
      apiUrl,
      wsUrl,
      bannerDelayMs: options.bannerDelayMs,
      diagnosticDelayMs: options.diagnosticDelayMs,
      pollIntervalMs: options.pollIntervalMs,
      healthTimeoutMs: options.healthTimeoutMs,
      fetchFn: options.fetchFn,
      onRetryConnect: options.onRetryConnect,
      onStateChange: setState,
    });

    return () => {
      handle.stop();
    };
  }, [
    isSynced,
    apiUrl,
    wsUrl,
    options.bannerDelayMs,
    options.diagnosticDelayMs,
    options.pollIntervalMs,
    options.healthTimeoutMs,
  ]);

  return state;
}
