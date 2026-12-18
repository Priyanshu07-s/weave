/**
 * Client helper for POST /api/ai/organize
 * Keeps timeout, slow-wait notification, and error formatting in one shared place.
 */

import type { AIColumn } from './AIOrganizePreview';
import type { StickyNote } from './types';

export const AI_REQUEST_TIMEOUT_MS = 90_000;
export const AI_SLOW_NOTICE_MS = 15_000;
export const AI_SLOW_NOTICE_TEXT = 'AI is taking longer than usual...';

export interface OrganizeNotesOptions {
  apiUrl?: string;
  onSlowWait?: () => void;
  timeoutMs?: number;
  slowThresholdMs?: number;
}

interface OrganizeApiResponse {
  success?: boolean;
  error?: string;
  data?: {
    columns: AIColumn[];
  };
}

/**
 * Send sticky notes to the server AI organize endpoint and return proposed columns.
 */
export async function organizeNotesWithAI(
  stickyNotes: StickyNote[],
  options: OrganizeNotesOptions = {}
): Promise<AIColumn[]> {
  const timeoutMs = options.timeoutMs ?? AI_REQUEST_TIMEOUT_MS;
  const slowThresholdMs = options.slowThresholdMs ?? AI_SLOW_NOTICE_MS;
  const baseUrl = (options.apiUrl ?? import.meta.env.VITE_API_URL ?? 'http://localhost:1234').replace(/\/+$/, '');
  const url = `${baseUrl}/api/ai/organize`;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  const slowTimerId = options.onSlowWait
    ? setTimeout(() => options.onSlowWait?.(), slowThresholdMs)
    : null;

  try {
    console.log('[AI Organize] POST', url);

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        notes: stickyNotes.map((n) => ({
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

    let data: OrganizeApiResponse;
    try {
      data = (await response.json()) as OrganizeApiResponse;
    } catch {
      data = { success: false, error: 'Invalid JSON response from server' };
    }

    if (!response.ok) {
      const errorMsg = data?.error || `HTTP ${response.status}: ${response.statusText}`;
      console.error('[AI Organize] Error:', errorMsg, 'Status:', response.status);
      throw new Error(errorMsg);
    }

    if (!data?.success || !data.data) {
      const errorMsg = data?.error || 'Server returned success: false';
      console.error('[AI Organize] Error:', errorMsg);
      throw new Error(errorMsg);
    }

    return data.data.columns;
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      const timeoutSec = Math.round(timeoutMs / 1000);
      console.error(`[AI Organize] Timeout after ${timeoutSec}s`);
      throw new Error(`Request timed out (${timeoutSec}s). Server may be busy.`);
    }
    if (error instanceof TypeError && error.message.includes('fetch')) {
      console.error('[AI Organize] Network error:', error);
      throw new Error('Server unreachable. Check your connection.');
    }
    const msg = error instanceof Error ? error.message : String(error);
    console.error('[AI Organize] Failed:', msg);
    throw error instanceof Error ? error : new Error(msg);
  } finally {
    clearTimeout(timeoutId);
    if (slowTimerId !== null) {
      clearTimeout(slowTimerId);
    }
  }
}
