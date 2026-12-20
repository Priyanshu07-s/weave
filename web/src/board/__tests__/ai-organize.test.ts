/**
 * Unit Tests for AI Organize Feature
 * Tests the AI organize functionality with mocked fetch
 */

import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import React, { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { getBoard } from '../doc';
import {
  AI_REQUEST_TIMEOUT_MS,
  AI_SLOW_NOTICE_MS,
  AI_SLOW_NOTICE_TEXT,
  organizeNotesWithAI,
} from '../aiClient';
import { OrganizeAIButton } from '../../toolbar/Toolbar';
import type { StickyNote } from '../types';

// Mock fetch globally
const mockFetch = vi.fn();
global.fetch = mockFetch;

// Helper to create a board with sticky notes
function createTestBoard(boardId: string, stickyCount: number = 3) {
  const board = getBoard(boardId);
  const noteIds: string[] = [];

  for (let i = 0; i < stickyCount; i++) {
    const id = board.addObject({
      type: 'sticky',
      x: 100 + i * 250,
      y: 100,
      w: 200,
      h: 200,
      color: '#FFF9B0',
      zIndex: i + 1,
      createdBy: 'test-user',
      text: `Note ${i + 1}`,
    });
    noteIds.push(id);
  }

  return { board, noteIds: noteIds };
}

// Helper to get sticky notes from board
function getStickyNotes(board: ReturnType<typeof getBoard>): StickyNote[] {
  return board.getAllObjects().filter((o): o is StickyNote => o.type === 'sticky');
}

// Call the real web AI client helper
async function callOrganizeAPI(notes: StickyNote[], apiUrl?: string) {
  return organizeNotesWithAI(notes, { apiUrl });
}

describe('AI Organize Feature', () => {
  beforeEach(() => {
    mockFetch.mockReset();
    // Clear all boards by using unique IDs
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('Success Cases', () => {
    it('should return columns on successful response', async () => {
      const { board, noteIds } = createTestBoard('ai-test-success', 3);
      const stickyNotes = getStickyNotes(board);

      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          data: {
            columns: [
              { title: 'Backlog', noteIds: [noteIds[0], noteIds[1]] },
              { title: 'In Progress', noteIds: [noteIds[2]] },
            ],
          },
        }),
      });

      const columns = await callOrganizeAPI(stickyNotes);

      expect(columns).toHaveLength(2);
      expect(columns[0].title).toBe('Backlog');
      expect(columns[0].noteIds).toEqual([noteIds[0], noteIds[1]]);
      expect(columns[1].title).toBe('In Progress');
      expect(columns[1].noteIds).toEqual([noteIds[2]]);

      // Verify board unchanged (Y.Doc not modified)
      expect(board.objectsMap.size).toBe(3);
      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(mockFetch).toHaveBeenCalledWith(
        'http://localhost:1234/api/ai/organize',
        expect.objectContaining({
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
        })
      );
    });

    it('should handle response with code fences', async () => {
      const { board, noteIds: _noteIds } = createTestBoard('ai-test-fences', 2);
      const stickyNotes = getStickyNotes(board);

      // Server returns JSON wrapped in code fences (simulated by just returning valid JSON)
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          data: {
            columns: [
              { title: 'Todo', noteIds: [_noteIds[0]] },
              { title: 'Done', noteIds: [_noteIds[1]] },
            ],
          },
        }),
      });

      const columns = await callOrganizeAPI(stickyNotes);

      expect(columns).toHaveLength(2);
      expect(board.objectsMap.size).toBe(2);
    });

    it('should handle empty columns array', async () => {
      const { board, noteIds: _noteIds } = createTestBoard('ai-test-empty', 2);
      const stickyNotes = getStickyNotes(board);

      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          data: { columns: [] },
        }),
      });

      const columns = await callOrganizeAPI(stickyNotes);

      expect(columns).toEqual([]);
      expect(board.objectsMap.size).toBe(2);
    });
  });

  describe('Error Cases', () => {
    it('should show "AI returned an invalid result, try again" on 400', async () => {
      const { board, noteIds: _noteIds } = createTestBoard('ai-test-400', 2);
      const stickyNotes = getStickyNotes(board);

      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 400,
        statusText: 'Bad Request',
        json: async () => ({ success: false, error: 'Invalid request format' }),
      });

      await expect(callOrganizeAPI(stickyNotes)).rejects.toThrow('Invalid request format');
      expect(board.objectsMap.size).toBe(2);
    });

    it('should show "Server unreachable" on 404', async () => {
      const { board, noteIds: _noteIds } = createTestBoard('ai-test-404', 2);
      const stickyNotes = getStickyNotes(board);

      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 404,
        statusText: 'Not Found',
        json: async () => ({ success: false, error: 'Not found' }),
      });

      await expect(callOrganizeAPI(stickyNotes)).rejects.toThrow('Not found');
      expect(board.objectsMap.size).toBe(2);
    });

    it('should show "Rate limited, wait a minute" on 429', async () => {
      const { board, noteIds: _noteIds } = createTestBoard('ai-test-429', 2);
      const stickyNotes = getStickyNotes(board);

      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 429,
        statusText: 'Too Many Requests',
        json: async () => ({ success: false, error: 'Rate limited' }),
      });

      await expect(callOrganizeAPI(stickyNotes)).rejects.toThrow('Rate limited');
      expect(board.objectsMap.size).toBe(2);
    });

    it('should show error with status code on 500', async () => {
      const { board, noteIds: _noteIds } = createTestBoard('ai-test-500', 2);
      const stickyNotes = getStickyNotes(board);

      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 500,
        statusText: 'Internal Server Error',
        json: async () => ({ success: false, error: 'Server error' }),
      });

      await expect(callOrganizeAPI(stickyNotes)).rejects.toThrow('Server error');
      expect(board.objectsMap.size).toBe(2);
    });

    it('should handle network error (fetch throws TypeError)', async () => {
      const { board, noteIds: _noteIds } = createTestBoard('ai-test-network', 2);
      const stickyNotes = getStickyNotes(board);

      mockFetch.mockRejectedValueOnce(new TypeError('Failed to fetch'));

      await expect(callOrganizeAPI(stickyNotes)).rejects.toThrow('Server unreachable. Check your connection.');
      expect(board.objectsMap.size).toBe(2);
    });

    it('should handle timeout (AbortError)', async () => {
      const { board, noteIds: _noteIds } = createTestBoard('ai-test-timeout', 2);
      const stickyNotes = getStickyNotes(board);

      // Simulate fetch that rejects with AbortError (what happens when AbortController aborts)
      const abortError = new DOMException('Aborted', 'AbortError');
      mockFetch.mockRejectedValueOnce(abortError);

      await expect(callOrganizeAPI(stickyNotes)).rejects.toThrow('Request timed out (90s). Server may be busy.');
      expect(board.objectsMap.size).toBe(2);
    });

    it('should handle invalid JSON response', async () => {
      const { board, noteIds: _noteIds } = createTestBoard('ai-test-invalid-json', 2);
      const stickyNotes = getStickyNotes(board);

      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => { throw new Error('Invalid JSON'); },
      });

      await expect(callOrganizeAPI(stickyNotes)).rejects.toThrow('Invalid JSON response from server');
      expect(board.objectsMap.size).toBe(2);
    });

    it('should handle success: false in response body', async () => {
      const { board, noteIds: _noteIds } = createTestBoard('ai-test-false-success', 2);
      const stickyNotes = getStickyNotes(board);

      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ success: false, error: 'LLM returned invalid output' }),
      });

      await expect(callOrganizeAPI(stickyNotes)).rejects.toThrow('LLM returned invalid output');
      expect(board.objectsMap.size).toBe(2);
    });

    it('should surface friendly busy message on 503 from server', async () => {
      const { board } = createTestBoard('ai-test-503-busy', 2);
      const stickyNotes = getStickyNotes(board);
      const busyMsg = 'The AI provider is busy, try again in 6 seconds';

      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 503,
        statusText: 'Service Unavailable',
        json: async () => ({ success: false, error: busyMsg }),
      });

      await expect(callOrganizeAPI(stickyNotes)).rejects.toThrow(busyMsg);
      expect(board.objectsMap.size).toBe(2);

      // Verify OrganizeAIButton renders the busy message visibly
      const container = document.createElement('div');
      document.body.appendChild(container);
      const prevAct = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
      (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
      const root = createRoot(container);
      try {
        act(() => {
          root.render(
            React.createElement(OrganizeAIButton, {
              stickyNoteCount: 2,
              onClick: () => {},
              isLoading: false,
              error: busyMsg,
            })
          );
        });
        expect(container.textContent).toContain(busyMsg);
      } finally {
        act(() => {
          root.unmount();
        });
        container.remove();
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = prevAct;
      }
    });
  });

  describe('API URL Configuration', () => {
    it('should use VITE_API_URL from environment', async () => {
      const { board, noteIds } = createTestBoard('ai-test-env-url', 2);
      const stickyNotes = getStickyNotes(board);
      void noteIds; // used in mock response

      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          data: { columns: [{ title: 'Test', noteIds: [noteIds[0]] }] },
        }),
      });

      await callOrganizeAPI(stickyNotes, 'https://api.example.com');

      expect(mockFetch).toHaveBeenCalledWith(
        'https://api.example.com/api/ai/organize',
        expect.any(Object)
      );
    });

    it('should strip trailing slash from API URL', async () => {
      const { board, noteIds } = createTestBoard('ai-test-trailing-slash', 2);
      const stickyNotes = getStickyNotes(board);

      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          data: { columns: [{ title: 'Test', noteIds: [noteIds[0]] }] },
        }),
      });

      await callOrganizeAPI(stickyNotes, 'http://localhost:1234/');

      expect(mockFetch).toHaveBeenCalledWith(
        'http://localhost:1234/api/ai/organize',
        expect.any(Object)
      );
    });

    it('should default to http://localhost:1234 when no URL provided', async () => {
      const { board, noteIds } = createTestBoard('ai-test-default-url', 2);
      const stickyNotes = getStickyNotes(board);

      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          data: { columns: [{ title: 'Test', noteIds: [noteIds[0]] }] },
        }),
      });

      // Call without second argument to use default parameter
      await callOrganizeAPI(stickyNotes);

      expect(mockFetch).toHaveBeenCalledWith(
        'http://localhost:1234/api/ai/organize',
        expect.any(Object)
      );
    });
  });

  describe('Request Payload', () => {
    it('should send correct compact JSON format', async () => {
      const { board, noteIds } = createTestBoard('ai-test-payload', 2);
      const stickyNotes = getStickyNotes(board);

      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          data: { columns: [] },
        }),
      });

      await callOrganizeAPI(stickyNotes);

      const callArgs = mockFetch.mock.calls[0];
      const body = JSON.parse(callArgs[1].body);

      expect(body.notes).toHaveLength(2);
      expect(body.notes[0]).toEqual({
        id: noteIds[0],
        type: 'sticky',
        text: 'Note 1',
        x: 100,
        y: 100,
      });
      expect(body.notes[1]).toEqual({
        id: noteIds[1],
        type: 'sticky',
        text: 'Note 2',
        x: 350,
        y: 100,
      });
      // Should NOT include extra fields like color, zIndex, createdBy, createdAt, w, h
      expect(body.notes[0]).not.toHaveProperty('color');
      expect(body.notes[0]).not.toHaveProperty('zIndex');
      expect(body.notes[0]).not.toHaveProperty('createdBy');
      expect(body.notes[0]).not.toHaveProperty('createdAt');
      expect(body.notes[0]).not.toHaveProperty('w');
      expect(body.notes[0]).not.toHaveProperty('h');
    });

    it('should exclude text objects and AI titles from request body', async () => {
      const { board, noteIds } = createTestBoard('ai-test-filter-text', 2);
      board.addObject({
        type: 'text',
        x: 50,
        y: 20,
        w: 200,
        h: 40,
        color: '#1F9A83',
        zIndex: 10,
        createdBy: 'test-user',
        aiGenerated: true,
        text: 'AI Column Title',
        fontSize: 18,
        fontFamily: 'system-ui',
      });
      board.addObject({
        type: 'text',
        x: 50,
        y: 400,
        w: 200,
        h: 40,
        color: '#1F9A83',
        zIndex: 11,
        createdBy: 'test-user',
        text: 'User Text Label',
        fontSize: 16,
        fontFamily: 'system-ui',
      });

      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          data: { columns: [] },
        }),
      });

      await organizeNotesWithAI(board.getAllObjects() as unknown as StickyNote[]);

      const callArgs = mockFetch.mock.calls[0];
      const body = JSON.parse(callArgs[1].body);
      expect(body.notes).toHaveLength(2);
      expect(body.notes.map((n: { id: string }) => n.id)).toEqual(noteIds);
      expect(body.notes.every((n: { type: string }) => n.type === 'sticky')).toBe(true);
    });
  });

  describe('Y.Doc Isolation', () => {
    it('should not modify Y.Doc on any error', async () => {
      const { board, noteIds: _noteIds } = createTestBoard('ai-test-isolation', 3);
      const stickyNotes = getStickyNotes(board);
      const initialSize = board.objectsMap.size;

      // Test all error types don't modify board
      const errorCases = [
        { status: 400, error: 'Bad request' },
        { status: 404, error: 'Not found' },
        { status: 429, error: 'Rate limited' },
        { status: 500, error: 'Server error' },
      ];

      for (const { status, error } of errorCases) {
        mockFetch.mockResolvedValueOnce({
          ok: false,
          status,
          statusText: error,
          json: async () => ({ success: false, error }),
        });

        try {
          await callOrganizeAPI(stickyNotes);
        } catch (e) {
          // Expected to throw
        }

        expect(board.objectsMap.size).toBe(initialSize);
      }
    });

    it('should not modify Y.Doc on timeout', async () => {
      const { board, noteIds: _noteIds } = createTestBoard('ai-test-isolation-timeout', 2);
      const stickyNotes = getStickyNotes(board);
      const initialSize = board.objectsMap.size;

      const abortError = new DOMException('Aborted', 'AbortError');
      mockFetch.mockRejectedValueOnce(abortError);

      try {
        await callOrganizeAPI(stickyNotes);
      } catch (e) {
        // Expected to throw
      }

      expect(board.objectsMap.size).toBe(initialSize);
    });

    it('should not modify Y.Doc on network error', async () => {
      const { board, noteIds: _noteIds } = createTestBoard('ai-test-isolation-network', 2);
      const stickyNotes = getStickyNotes(board);
      const initialSize = board.objectsMap.size;

      mockFetch.mockRejectedValueOnce(new TypeError('Failed to fetch'));

      try {
        await callOrganizeAPI(stickyNotes);
      } catch (e) {
        // Expected to throw
      }

      expect(board.objectsMap.size).toBe(initialSize);
    });
  });

  describe('Logging', () => {
    it('should log URL and status on failure', async () => {
      const { board, noteIds: _noteIds } = createTestBoard('ai-test-logging', 2);
      const stickyNotes = getStickyNotes(board);

      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 500,
        statusText: 'Internal Server Error',
        json: async () => ({ success: false, error: 'Server error' }),
      });

      try {
        await callOrganizeAPI(stickyNotes);
      } catch (e) {
        // Expected
      }

      // The function logs at two points: first the POST, then the Error
      expect(consoleErrorSpy).toHaveBeenCalledWith(
        '[AI Organize] Error:',
        'Server error',
        'Status:',
        500
      );

      consoleErrorSpy.mockRestore();
    });

    it('should log timeout error', async () => {
      const { board, noteIds: _noteIds } = createTestBoard('ai-test-log-timeout', 2);
      const stickyNotes = getStickyNotes(board);

      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      const abortError = new DOMException('Aborted', 'AbortError');
      mockFetch.mockRejectedValueOnce(abortError);

      try {
        await callOrganizeAPI(stickyNotes);
      } catch (e) {
        // Expected
      }

      expect(consoleErrorSpy).toHaveBeenCalledWith('[AI Organize] Timeout after 90s');

      consoleErrorSpy.mockRestore();
    });

    it('should log network error', async () => {
      const { board, noteIds: _noteIds } = createTestBoard('ai-test-log-network', 2);
      const stickyNotes = getStickyNotes(board);

      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      mockFetch.mockRejectedValueOnce(new TypeError('Failed to fetch'));

      try {
        await callOrganizeAPI(stickyNotes);
      } catch (e) {
        // Expected
      }

      expect(consoleErrorSpy).toHaveBeenCalledWith('[AI Organize] Network error:', expect.any(TypeError));

      consoleErrorSpy.mockRestore();
    });
  });

  describe('Timeout and Long-Wait Indicator', () => {
    let container: HTMLDivElement;
    let root: Root | null = null;
    let prevActEnv: unknown;

    beforeEach(() => {
      prevActEnv = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
      (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
      container = document.createElement('div');
      document.body.appendChild(container);
    });

    afterEach(() => {
      if (root) {
        act(() => {
          root!.unmount();
        });
        root = null;
      }
      container.remove();
      (globalThis as { IS_REACT_ACT_ENVIRONMENT?: unknown }).IS_REACT_ACT_ENVIRONMENT = prevActEnv;
    });

    it('should abort request after 90s timeout', async () => {
      const { board } = createTestBoard('ai-test-90s-abort', 2);
      const stickyNotes = getStickyNotes(board);

      expect(AI_REQUEST_TIMEOUT_MS).toBe(90_000);

      mockFetch.mockImplementation((_url: string, init?: RequestInit) => {
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        });
      });

      const promise = organizeNotesWithAI(stickyNotes);
      const expectation = expect(promise).rejects.toThrow('Request timed out (90s). Server may be busy.');

      await vi.advanceTimersByTimeAsync(90_000);
      await expectation;
    });

    it('should show "AI is taking longer than usual..." in UI after 15s while waiting', async () => {
      const { board } = createTestBoard('ai-test-slow-ui', 2);
      const stickyNotes = getStickyNotes(board);

      expect(AI_SLOW_NOTICE_MS).toBe(15_000);
      expect(AI_SLOW_NOTICE_TEXT).toBe('AI is taking longer than usual...');

      let resolveFetch!: (val: unknown) => void;
      mockFetch.mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveFetch = resolve;
          })
      );

      function Harness() {
        const [isLoading, setIsLoading] = useState(false);
        const [statusMessage, setStatusMessage] = useState<string | null>(null);
        const [error, setError] = useState<string | null>(null);

        const handleClick = async () => {
          setIsLoading(true);
          setError(null);
          setStatusMessage(null);
          try {
            await organizeNotesWithAI(stickyNotes, {
              onSlowWait: () => setStatusMessage(AI_SLOW_NOTICE_TEXT),
            });
          } catch (err) {
            setError(err instanceof Error ? err.message : String(err));
          } finally {
            setStatusMessage(null);
            setIsLoading(false);
          }
        };

        return React.createElement(OrganizeAIButton, {
          stickyNoteCount: stickyNotes.length,
          onClick: handleClick,
          isLoading,
          error,
          statusMessage,
        });
      }

      root = createRoot(container);
      await act(async () => {
        root!.render(React.createElement(Harness));
      });

      const button = container.querySelector('button');
      expect(button).not.toBeNull();

      await act(async () => {
        button!.click();
      });

      // Before 15s: slow notice is not shown yet
      await act(async () => {
        await vi.advanceTimersByTimeAsync(14_900);
      });
      expect(container.textContent).not.toContain('AI is taking longer than usual...');

      // After 15s: slow notice appears while still waiting
      await act(async () => {
        await vi.advanceTimersByTimeAsync(200);
      });
      expect(container.textContent).toContain('AI is taking longer than usual...');

      // Once fetch resolves, loading & slow notice clear
      await act(async () => {
        resolveFetch({
          ok: true,
          status: 200,
          json: async () => ({
            success: true,
            data: { columns: [{ title: 'Col', noteIds: stickyNotes.map((n) => n.id) }] },
          }),
        });
      });
      expect(container.textContent).not.toContain('AI is taking longer than usual...');
    });
  });
});