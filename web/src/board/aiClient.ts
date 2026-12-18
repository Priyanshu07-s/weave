/**
 * Client helper for POST /api/ai/organize
 * Keeps timeout, slow-wait notification, and error formatting in one shared place.
 */

import * as Y from 'yjs';
import type { AIColumn } from './AIOrganizePreview';
import type { OrganizeLayoutResult } from './organizeLayout';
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

  const onlyStickyNotes = stickyNotes.filter((n) => n.type === 'sticky');

  try {
    console.log('[AI Organize] POST', url);

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        notes: onlyStickyNotes.map((n) => ({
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

export interface OrganizeBoardLike {
  transactLocal: (fn: () => void) => void;
  getObjectsMap: () => Y.Map<Y.Map<any>>;
  stopCapturing?: () => void;
}

/**
 * Apply an AI organize layout in a single local Yjs transaction:
 * removes any prior aiGenerated objects, moves sticky notes, and inserts new column titles.
 */
export function applyOrganizeLayout(
  board: OrganizeBoardLike,
  layout: OrganizeLayoutResult
): void {
  if (layout.columns.length === 0) return;

  board.stopCapturing?.();

  board.transactLocal(() => {
    const objectsMap = board.getObjectsMap();

    // Remove previous AI-generated titles so re-running Organize replaces them cleanly
    const previousAiIds: string[] = [];
    objectsMap.forEach((objMap, id) => {
      if (objMap.get('aiGenerated') === true) {
        previousAiIds.push(id);
      }
    });
    previousAiIds.forEach((id) => objectsMap.delete(id));

    const now = Date.now();
    layout.columns.forEach((col, colIndex) => {
      const titleId = `title-${now}-${colIndex}-${Math.random().toString(36).slice(2, 9)}`;
      const titleObjMap = new Y.Map<any>();
      titleObjMap.set('id', titleId);
      titleObjMap.set('type', 'text');
      titleObjMap.set('x', col.titleBox.x);
      titleObjMap.set('y', col.titleBox.y);
      titleObjMap.set('w', col.titleBox.w);
      titleObjMap.set('h', col.titleBox.h);
      titleObjMap.set('color', '#1F9A83');
      titleObjMap.set('zIndex', now + colIndex * 1000);
      titleObjMap.set('createdBy', 'local-user');
      titleObjMap.set('createdAt', now);
      titleObjMap.set('aiGenerated', true);
      titleObjMap.set('text', col.title);
      titleObjMap.set('fontSize', 18);
      titleObjMap.set('fontFamily', 'system-ui, -apple-system, sans-serif');
      objectsMap.set(titleId, titleObjMap);

      col.notes.forEach((note) => {
        const objMap = objectsMap.get(note.id);
        if (objMap) {
          objMap.set('x', note.x);
          objMap.set('y', note.y);
        }
      });
    });
  });

  board.stopCapturing?.();
}
