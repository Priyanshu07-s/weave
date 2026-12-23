/**
 * Server health polling & connection diagnostics for the cold-start banner.
 * - Immediately and every 5s polls GET {VITE_API_URL}/health with a 5s timeout.
 * - If /health returns 403 or a CORS/network error response, immediately shows:
 *   "The server rejected this website address (origin not allowed)."
 * - During the first 60s (when server is sleeping/booting), shows:
 *   "Waking up the server (can take up to a minute)"
 * - If /health succeeds (200 OK) but WebSocket does not sync after grace period, shows:
 *   "Connected to the server, but the live connection failed"
 * - If still timing out / unavailable past 60s, shows "Cannot reach the server".
 * - Exposes VITE_API_URL, VITE_WS_URL, and page origin (no secrets) for collapsible Details.
 */

import { useEffect, useState } from 'react';

export const COLD_START_BANNER_DELAY_MS = 3000;
export const COLD_START_DIAGNOSTIC_MS = 60_000;
export const COLD_START_POLL_INTERVAL_MS = 5000;
export const COLD_START_HEALTH_TIMEOUT_MS = 5000;
export const COLD_START_WS_GRACE_MS = 5000;

export const COLD_START_WAKING_TEXT =
  'Waking up the server (can take up to a minute)';
export const COLD_START_ORIGIN_REJECTED_TEXT =
  'The server rejected this website address (origin not allowed).';
export const COLD_START_WS_FAILED_TEXT =
  'Connected to the server, but the live connection failed';
export const COLD_START_UNREACHABLE_TEXT = 'Cannot reach the server';

export type ColdStartStatus =
  | 'hidden'
  | 'waking'
  | 'origin_rejected'
  | 'ws_failed'
  | 'unreachable';

export type HealthPollOutcome =
  | 'pending'
  | 'ok'
  | 'rejected'
  | 'cors_or_network_error'
  | 'unavailable'
  | 'timeout';

export interface ColdStartState {
  status: ColdStartStatus;
  message: string | null;
  apiUrl: string;
  wsUrl: string;
  pageOrigin: string;
  healthOutcome: HealthPollOutcome;
}

function sanitizeUrlForDisplay(raw: string): string {
  try {
    const parsed = new URL(raw);
    parsed.username = '';
    parsed.password = '';
    return parsed.toString().replace(/\/+$/, '');
  } catch {
    return raw.replace(/\/+$/, '');
  }
}

export function getApiBaseUrl(overrideUrl?: string): string {
  const raw =
    overrideUrl ??
    import.meta.env?.VITE_API_URL ??
    'http://localhost:1234';
  return sanitizeUrlForDisplay(raw);
}

export function getWsUrl(overrideUrl?: string): string {
  const raw =
    overrideUrl ??
    import.meta.env?.VITE_WS_URL ??
    'ws://localhost:1234';
  return sanitizeUrlForDisplay(raw);
}

export interface LastWsCloseSummary {
  code: number;
  reason: string;
}

export function formatLastWsClose(
  lastClose: LastWsCloseSummary | null | undefined
): string | null {
  if (!lastClose) return null;
  const reason = lastClose.reason?.trim() || '(none)';
  return `Last close: code ${lastClose.code}, reason ${reason}`;
}

export function getPageOrigin(overrideOrigin?: string): string {
  if (overrideOrigin !== undefined) return overrideOrigin;
  if (typeof window !== 'undefined' && window.location?.origin) {
    return window.location.origin;
  }
  return '';
}

export async function checkServerHealth(
  apiUrl?: string,
  fetchFn: typeof fetch = fetch,
  timeoutMs: number = COLD_START_HEALTH_TIMEOUT_MS
): Promise<HealthPollOutcome> {
  const url = `${getApiBaseUrl(apiUrl)}/health`;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchFn(url, {
      method: 'GET',
      signal: controller.signal,
    });
    if (res.ok) return 'ok';
    if (res.status === 403 || res.type === 'opaque') return 'rejected';
    return 'unavailable';
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      return 'timeout';
    }
    if (error instanceof Error && error.name === 'AbortError') {
      return 'timeout';
    }
    return 'cors_or_network_error';
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function pingServerHealth(
  apiUrl?: string,
  fetchFn: typeof fetch = fetch,
  timeoutMs: number = COLD_START_HEALTH_TIMEOUT_MS
): Promise<boolean> {
  return (await checkServerHealth(apiUrl, fetchFn, timeoutMs)) === 'ok';
}

export interface ColdStartMonitorOptions {
  apiUrl?: string;
  wsUrl?: string;
  pageOrigin?: string;
  bannerDelayMs?: number;
  diagnosticDelayMs?: number;
  pollIntervalMs?: number;
  healthTimeoutMs?: number;
  wsGraceMs?: number;
  fetchFn?: typeof fetch;
  onRetryConnect?: () => void;
  onStateChange: (state: ColdStartState) => void;
}

export interface ColdStartMonitorHandle {
  markSynced: (synced: boolean) => void;
  stop: () => void;
}

/**
 * Starts /health polling (every 5s, 5s timeout) and connection diagnostics.
 */
export function startColdStartMonitor(
  isInitiallySynced: boolean,
  options: ColdStartMonitorOptions
): ColdStartMonitorHandle {
  const apiUrl = getApiBaseUrl(options.apiUrl);
  const wsUrl = getWsUrl(options.wsUrl);
  const pageOrigin = getPageOrigin(options.pageOrigin);
  const bannerDelayMs = options.bannerDelayMs ?? COLD_START_BANNER_DELAY_MS;
  const diagnosticDelayMs = options.diagnosticDelayMs ?? COLD_START_DIAGNOSTIC_MS;
  const pollIntervalMs = options.pollIntervalMs ?? COLD_START_POLL_INTERVAL_MS;
  const healthTimeoutMs = options.healthTimeoutMs ?? COLD_START_HEALTH_TIMEOUT_MS;
  const wsGraceMs = options.wsGraceMs ?? COLD_START_WS_GRACE_MS;
  const fetchFn = options.fetchFn ?? fetch;

  const startedAt = Date.now();
  let stopped = false;
  let synced = isInitiallySynced;
  let healthOutcome: HealthPollOutcome = 'pending';
  let firstHealthOkAt: number | null = null;
  let lastKey = '';

  let bannerTimer: ReturnType<typeof setTimeout> | null = null;
  let diagnosticTimer: ReturnType<typeof setTimeout> | null = null;
  let wsGraceTimer: ReturnType<typeof setTimeout> | null = null;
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
    if (wsGraceTimer !== null) {
      clearTimeout(wsGraceTimer);
      wsGraceTimer = null;
    }
    if (pollInterval !== null) {
      clearInterval(pollInterval);
      pollInterval = null;
    }
  };

  const computeState = (): ColdStartState => {
    if (synced) {
      return {
        status: 'hidden',
        message: null,
        apiUrl,
        wsUrl,
        pageOrigin,
        healthOutcome,
      };
    }

    // Never claim "Waking up the server" when the server is refusing our origin
    if (healthOutcome === 'rejected' || healthOutcome === 'cors_or_network_error') {
      return {
        status: 'origin_rejected',
        message: COLD_START_ORIGIN_REJECTED_TEXT,
        apiUrl,
        wsUrl,
        pageOrigin,
        healthOutcome,
      };
    }

    const elapsed = Date.now() - startedAt;

    // /health responded 200 OK, but WebSocket failed to connect past grace or 60s
    if (healthOutcome === 'ok') {
      const okElapsed = firstHealthOkAt !== null ? Date.now() - firstHealthOkAt : 0;
      if (okElapsed >= wsGraceMs || elapsed >= diagnosticDelayMs) {
        return {
          status: 'ws_failed',
          message: COLD_START_WS_FAILED_TEXT,
          apiUrl,
          wsUrl,
          pageOrigin,
          healthOutcome,
        };
      }
    }

    if (elapsed < bannerDelayMs) {
      return {
        status: 'hidden',
        message: null,
        apiUrl,
        wsUrl,
        pageOrigin,
        healthOutcome,
      };
    }

    if (elapsed < diagnosticDelayMs) {
      return {
        status: 'waking',
        message: COLD_START_WAKING_TEXT,
        apiUrl,
        wsUrl,
        pageOrigin,
        healthOutcome,
      };
    }

    return {
      status: 'unreachable',
      message: COLD_START_UNREACHABLE_TEXT,
      apiUrl,
      wsUrl,
      pageOrigin,
      healthOutcome,
    };
  };

  const emitIfChanged = () => {
    if (stopped) return;
    const next = computeState();
    const key = `${next.status}|${next.message ?? ''}|${next.healthOutcome}`;
    if (key !== lastKey) {
      lastKey = key;
      options.onStateChange(next);
    }
  };

  const runHealthPoll = () => {
    if (stopped || synced) return;
    void checkServerHealth(apiUrl, fetchFn, healthTimeoutMs).then((outcome) => {
      if (stopped || synced) return;
      healthOutcome = outcome;
      if (outcome === 'ok') {
        if (firstHealthOkAt === null) {
          firstHealthOkAt = Date.now();
          if (wsGraceTimer === null) {
            wsGraceTimer = setTimeout(() => {
              wsGraceTimer = null;
              emitIfChanged();
            }, wsGraceMs);
          }
        }
      } else {
        firstHealthOkAt = null;
        if (wsGraceTimer !== null) {
          clearTimeout(wsGraceTimer);
          wsGraceTimer = null;
        }
      }
      emitIfChanged();
    });
  };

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
  const pageOrigin = getPageOrigin(options.pageOrigin);
  const [state, setState] = useState<ColdStartState>({
    status: 'hidden',
    message: null,
    apiUrl,
    wsUrl,
    pageOrigin,
    healthOutcome: 'pending',
  });

  useEffect(() => {
    if (isSynced) {
      setState((prev) =>
        prev.status === 'hidden'
          ? prev
          : {
              status: 'hidden',
              message: null,
              apiUrl,
              wsUrl,
              pageOrigin,
              healthOutcome: prev.healthOutcome,
            }
      );
      return;
    }

    const handle = startColdStartMonitor(false, {
      apiUrl,
      wsUrl,
      pageOrigin,
      bannerDelayMs: options.bannerDelayMs,
      diagnosticDelayMs: options.diagnosticDelayMs,
      pollIntervalMs: options.pollIntervalMs,
      healthTimeoutMs: options.healthTimeoutMs,
      wsGraceMs: options.wsGraceMs,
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
    pageOrigin,
    options.bannerDelayMs,
    options.diagnosticDelayMs,
    options.pollIntervalMs,
    options.healthTimeoutMs,
    options.wsGraceMs,
  ]);

  return state;
}
