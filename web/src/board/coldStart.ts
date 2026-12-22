/**
 * Server cold-start health wake and delayed waiting banner logic.
 * Fires GET {VITE_API_URL}/health immediately on load, shows a non-blocking
 * banner after 3s if the WebSocket has not synced yet, and keeps retrying
 * with capped exponential backoff (max 5s) until synced.
 */

import { useEffect, useState } from 'react';

export const COLD_START_BANNER_DELAY_MS = 3000;
export const COLD_START_INITIAL_BACKOFF_MS = 1000;
export const COLD_START_MAX_BACKOFF_MS = 5000;
export const COLD_START_BANNER_TEXT =
  'Waking up the server, this can take up to a minute on the free plan...';

export function getApiBaseUrl(overrideUrl?: string): string {
  const raw =
    overrideUrl ??
    import.meta.env?.VITE_API_URL ??
    'http://localhost:1234';
  return raw.replace(/\/+$/, '');
}

export function computeColdStartBackoffMs(
  attempt: number,
  initialMs = COLD_START_INITIAL_BACKOFF_MS,
  maxMs = COLD_START_MAX_BACKOFF_MS
): number {
  if (attempt <= 0) return Math.min(maxMs, initialMs);
  return Math.min(maxMs, Math.round(initialMs * Math.pow(1.5, attempt)));
}

export async function pingServerHealth(
  apiUrl?: string,
  fetchFn: typeof fetch = fetch
): Promise<boolean> {
  const url = `${getApiBaseUrl(apiUrl)}/health`;
  try {
    const res = await fetchFn(url, { method: 'GET' });
    return res.ok;
  } catch {
    return false;
  }
}

export interface ColdStartMonitorOptions {
  apiUrl?: string;
  bannerDelayMs?: number;
  initialBackoffMs?: number;
  maxBackoffMs?: number;
  fetchFn?: typeof fetch;
  onRetryConnect?: () => void;
  onBannerChange: (visible: boolean) => void;
}

export interface ColdStartMonitorHandle {
  markSynced: (synced: boolean) => void;
  stop: () => void;
}

/**
 * Starts a cold-start monitor for a board session:
 * - Immediately fires GET {VITE_API_URL}/health.
 * - Shows banner after 3s if not synced yet.
 * - Retries health ping + optional reconnect callback using capped backoff (<= 5s).
 * - Hides banner and stops timers as soon as synced becomes true.
 */
export function startColdStartMonitor(
  isInitiallySynced: boolean,
  options: ColdStartMonitorOptions
): ColdStartMonitorHandle {
  const bannerDelayMs = options.bannerDelayMs ?? COLD_START_BANNER_DELAY_MS;
  const initialBackoffMs = options.initialBackoffMs ?? COLD_START_INITIAL_BACKOFF_MS;
  const maxBackoffMs = options.maxBackoffMs ?? COLD_START_MAX_BACKOFF_MS;
  const fetchFn = options.fetchFn ?? fetch;

  let stopped = false;
  let synced = isInitiallySynced;
  let attempt = 0;
  let bannerTimer: ReturnType<typeof setTimeout> | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;

  const clearTimers = () => {
    if (bannerTimer !== null) {
      clearTimeout(bannerTimer);
      bannerTimer = null;
    }
    if (retryTimer !== null) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
  };

  const scheduleNextRetry = () => {
    if (stopped || synced) return;
    const delayMs = computeColdStartBackoffMs(attempt, initialBackoffMs, maxBackoffMs);
    attempt += 1;
    retryTimer = setTimeout(() => {
      if (stopped || synced) return;
      void pingServerHealth(options.apiUrl, fetchFn).finally(() => {
        if (stopped || synced) return;
        options.onRetryConnect?.();
        scheduleNextRetry();
      });
    }, delayMs);
  };

  // Always fire initial health wake check on load
  void pingServerHealth(options.apiUrl, fetchFn);

  if (synced) {
    options.onBannerChange(false);
  } else {
    bannerTimer = setTimeout(() => {
      if (!stopped && !synced) {
        options.onBannerChange(true);
      }
    }, bannerDelayMs);
    scheduleNextRetry();
  }

  return {
    markSynced(nextSynced: boolean) {
      synced = nextSynced;
      if (nextSynced) {
        clearTimers();
        options.onBannerChange(false);
      }
    },
    stop() {
      stopped = true;
      clearTimers();
    },
  };
}

/**
 * React hook wrapping startColdStartMonitor for UI components.
 */
export function useColdStartBanner(
  isSynced: boolean,
  options: Omit<ColdStartMonitorOptions, 'onBannerChange'> = {}
): boolean {
  const [showBanner, setShowBanner] = useState(false);

  useEffect(() => {
    if (isSynced) {
      setShowBanner(false);
      return;
    }

    const handle = startColdStartMonitor(false, {
      apiUrl: options.apiUrl,
      bannerDelayMs: options.bannerDelayMs,
      initialBackoffMs: options.initialBackoffMs,
      maxBackoffMs: options.maxBackoffMs,
      fetchFn: options.fetchFn,
      onRetryConnect: options.onRetryConnect,
      onBannerChange: setShowBanner,
    });

    return () => {
      handle.stop();
    };
  }, [isSynced, options.apiUrl, options.bannerDelayMs, options.initialBackoffMs, options.maxBackoffMs]);

  return showBanner;
}
