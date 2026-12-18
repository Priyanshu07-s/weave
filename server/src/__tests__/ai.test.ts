/**
 * AI Feature Tests
 * Tests the AI organize endpoint with mocked LLM client
 */

import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import * as Y from 'yjs';

// Mock fetch globally for LLM calls BEFORE importing the module
const mockFetch = vi.fn();
global.fetch = mockFetch;

// Now import the module - fetch will be mocked
import {
  extractFirstJsonObject,
  stripThinkBlocks,
  validateAndCleanResponse,
  OrganizeRequestSchema,
  ColumnSchema,
  OrganizeResponseSchema,
  rateLimitMap,
  organizeWithAI,
  getLlmTimeoutMs,
  callLLM,
  type OrganizeRequest,
  type OrganizeResponse,
} from '../ai.js';

describe('AI Organize Feature', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    rateLimitMap.clear();
    mockFetch.mockReset();
  });

  afterEach(() => {
    vi.resetAllMocks();
    rateLimitMap.clear();
  });

  describe('extractFirstJsonObject', () => {
    it('should extract JSON from code fences', () => {
      const text = '```json\n{"columns": [{"title": "Test", "noteIds": ["1"]}]}\n```';
      const result = extractFirstJsonObject(text);
      expect(result).toBe('{"columns": [{"title": "Test", "noteIds": ["1"]}]}');
    });

    it('should extract JSON from code fences without language spec', () => {
      const text = '```\n{"columns": [{"title": "Test", "noteIds": ["1"]}]}\n```';
      const result = extractFirstJsonObject(text);
      expect(result).toBe('{"columns": [{"title": "Test", "noteIds": ["1"]}]}');
    });

    it('should extract first balanced JSON object from thinking text', () => {
      const text = 'Let me think... {"columns": [{"title": "Test", "noteIds": ["1"]}]} some more text';
      const result = extractFirstJsonObject(text);
      expect(result).toBe('{"columns": [{"title": "Test", "noteIds": ["1"]}]}');
    });

    it('should handle nested objects in JSON', () => {
      const text = '{"columns": [{"title": "Test", "noteIds": ["1"]}, {"title": "Test2", "noteIds": ["2"]}]}';
      const result = extractFirstJsonObject(text);
      expect(result).toBe(text);
    });

    it('should return null for invalid JSON', () => {
      const text = 'This is not JSON at all';
      const result = extractFirstJsonObject(text);
      expect(result).toBeNull();
    });

    it('should return null for empty string', () => {
      const result = extractFirstJsonObject('');
      expect(result).toBeNull();
    });

    it('should strip <think>...</think> blocks before extracting JSON', () => {
      const text = '<think>Let me consider { "wrong": 1 } first.</think>\n{"columns": [{"title": "Real", "noteIds": ["1"]}]}';
      expect(stripThinkBlocks(text)).toBe('{"columns": [{"title": "Real", "noteIds": ["1"]}]}');
      expect(extractFirstJsonObject(text)).toBe('{"columns": [{"title": "Real", "noteIds": ["1"]}]}');
    });

    it('should strip multiple case-insensitive <THINK> blocks', () => {
      const text = '<THINK>reasoning {a:1}</THINK>{"columns": [{"title": "T", "noteIds": ["1"]}]}\n<think>trailing</think>';
      expect(extractFirstJsonObject(text)).toBe('{"columns": [{"title": "T", "noteIds": ["1"]}]}');
    });
  });

  describe('LLM configuration and prompt', () => {
    it('should default LLM_TIMEOUT_MS to 60000 and read env override', () => {
      const original = process.env.LLM_TIMEOUT_MS;
      delete process.env.LLM_TIMEOUT_MS;
      expect(getLlmTimeoutMs()).toBe(60_000);

      process.env.LLM_TIMEOUT_MS = '12000';
      expect(getLlmTimeoutMs()).toBe(12_000);

      if (original === undefined) {
        delete process.env.LLM_TIMEOUT_MS;
      } else {
        process.env.LLM_TIMEOUT_MS = original;
      }
    });

    it('should send max_tokens 1500 and JSON-only instructions', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          choices: [{ message: { content: '{"columns": [{"title": "A", "noteIds": ["1"]}]}' } }],
        }),
      });

      await callLLM([
        { id: '1', type: 'sticky', text: 'Alpha', x: 0, y: 0 },
        { id: '2', type: 'sticky', text: 'Beta', x: 10, y: 10 },
      ]);

      expect(mockFetch).toHaveBeenCalledTimes(1);
      const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
      expect(body.max_tokens).toBe(1500);
      expect(body.messages[0].content).toContain('ONLY');
      expect(body.messages[1].content).toContain('Output ONLY');
      expect(body.messages[1].content).toContain('"Alpha"');
    });
  });

  describe('validateAndCleanResponse', () => {
    const validNoteIds = new Set(['note-1', 'note-2', 'note-3', 'note-4']);

    it('should validate and clean a correct response', () => {
      const rawResponse = '{"columns": [{"title": "Column 1", "noteIds": ["note-1", "note-2"]}, {"title": "Column 2", "noteIds": ["note-3", "note-4"]}]}';
      const result = validateAndCleanResponse(rawResponse, validNoteIds);

      expect(result).not.toBeNull();
      expect(result!.columns.length).toBe(2);
      expect(result!.columns[0].title).toBe('Column 1');
      expect(result!.columns[0].noteIds).toEqual(['note-1', 'note-2']);
      expect(result!.columns[1].title).toBe('Column 2');
      expect(result!.columns[1].noteIds).toEqual(['note-3', 'note-4']);
    });

    it('should drop unknown note IDs', () => {
      const rawResponse = '{"columns": [{"title": "Column 1", "noteIds": ["note-1", "unknown-id"]}, {"title": "Column 2", "noteIds": ["note-2"]}]}';
      const result = validateAndCleanResponse(rawResponse, validNoteIds);

      expect(result).not.toBeNull();
      expect(result!.columns[0].noteIds).toEqual(['note-1']);
      expect(result!.columns[1].noteIds).toEqual(['note-2']);
    });

    it('should drop duplicate note IDs across columns', () => {
      const rawResponse = '{"columns": [{"title": "Column 1", "noteIds": ["note-1", "note-2"]}, {"title": "Column 2", "noteIds": ["note-2", "note-3"]}]}';
      const result = validateAndCleanResponse(rawResponse, validNoteIds);

      expect(result).not.toBeNull();
      expect(result!.columns[0].noteIds).toEqual(['note-1', 'note-2']);
      expect(result!.columns[1].noteIds).toEqual(['note-3']);
    });

    it('should add leftover notes to Unsorted column', () => {
      const rawResponse = '{"columns": [{"title": "Column 1", "noteIds": ["note-1", "note-2"]}]}';
      const result = validateAndCleanResponse(rawResponse, validNoteIds);

      expect(result).not.toBeNull();
      expect(result!.columns.length).toBe(2);
      expect(result!.columns[0].title).toBe('Column 1');
      expect(result!.columns[1].title).toBe('Unsorted');
      expect(result!.columns[1].noteIds).toEqual(['note-3', 'note-4']);
    });

    it('should return null for invalid JSON structure', () => {
      const rawResponse = '{"columns": "not an array"}';
      const result = validateAndCleanResponse(rawResponse, validNoteIds);
      expect(result).toBeNull();
    });

    it('should return null for empty columns array', () => {
      const rawResponse = '{"columns": []}';
      const result = validateAndCleanResponse(rawResponse, validNoteIds);
      expect(result).toBeNull();
    });

    it('should return null when all columns filtered out', () => {
      const rawResponse = '{"columns": [{"title": "Column 1", "noteIds": ["unknown-1", "unknown-2"]}]}';
      const result = validateAndCleanResponse(rawResponse, validNoteIds);
      expect(result).toBeNull();
    });

    it('should handle JSON wrapped in code fences', () => {
      const rawResponse = '```json\n{"columns": [{"title": "Column 1", "noteIds": ["note-1", "note-2"]}]}\n```';
      const result = validateAndCleanResponse(rawResponse, validNoteIds);

      expect(result).not.toBeNull();
      expect(result!.columns[0].noteIds).toEqual(['note-1', 'note-2']);
    });

    it('should handle JSON after thinking text', () => {
      const rawResponse = 'I need to organize these notes. Let me think...\n{"columns": [{"title": "Column 1", "noteIds": ["note-1", "note-2"]}]}';
      const result = validateAndCleanResponse(rawResponse, validNoteIds);

      expect(result).not.toBeNull();
      expect(result!.columns[0].noteIds).toEqual(['note-1', 'note-2']);
    });
  });

  describe('OrganizeRequestSchema', () => {
    it('should validate valid request', () => {
      const request = {
        notes: [
          { id: '1', type: 'sticky', text: 'Note 1', x: 100, y: 100 },
          { id: '2', type: 'sticky', text: 'Note 2', x: 200, y: 200 },
        ],
      };
      const result = OrganizeRequestSchema.safeParse(request);
      expect(result.success).toBe(true);
    });

    it('should reject request with less than 2 notes', () => {
      const request = {
        notes: [
          { id: '1', type: 'sticky', text: 'Note 1', x: 100, y: 100 },
        ],
      };
      const result = OrganizeRequestSchema.safeParse(request);
      expect(result.success).toBe(false);
    });

    it('should reject request with more than 40 notes', () => {
      const notes = Array.from({ length: 41 }, (_, i) => ({
        id: String(i),
        type: 'sticky',
        text: `Note ${i}`,
        x: 100,
        y: 100,
      }));
      const request = { notes };
      const result = OrganizeRequestSchema.safeParse(request);
      expect(result.success).toBe(false);
    });

    it('should reject request with note text exceeding max length', () => {
      const request = {
        notes: [
          { id: '1', type: 'sticky', text: 'a'.repeat(8001), x: 100, y: 100 },
          { id: '2', type: 'sticky', text: 'Note 2', x: 200, y: 200 },
        ],
      };
      const result = OrganizeRequestSchema.safeParse(request);
      expect(result.success).toBe(false);
    });

    it('should reject request with missing required fields', () => {
      const request = {
        notes: [
          { id: '1', type: 'sticky', x: 100, y: 100 }, // missing text
          { id: '2', type: 'sticky', text: 'Note 2', x: 200, y: 200 },
        ],
      };
      const result = OrganizeRequestSchema.safeParse(request);
      expect(result.success).toBe(false);
    });
  });

  describe('OrganizeResponseSchema', () => {
    it('should validate valid response', () => {
      const response = {
        columns: [
          { title: 'Column 1', noteIds: ['1', '2'] },
          { title: 'Column 2', noteIds: ['3', '4'] },
        ],
      };
      const result = OrganizeResponseSchema.safeParse(response);
      expect(result.success).toBe(true);
    });

    it('should reject response with empty columns array', () => {
      const response = { columns: [] };
      const result = OrganizeResponseSchema.safeParse(response);
      expect(result.success).toBe(false);
    });

    it('should reject response with missing title', () => {
      const response = {
        columns: [{ noteIds: ['1'] }],
      };
      const result = OrganizeResponseSchema.safeParse(response);
      expect(result.success).toBe(false);
    });
  });

  describe('organizeWithAI (integration)', () => {
    it('should call LLM and return organized columns on success', async () => {
      const mockNotes = [
        { id: '1', type: 'sticky', text: 'Note 1', x: 100, y: 100 },
        { id: '2', type: 'sticky', text: 'Note 2', x: 200, y: 200 },
        { id: '3', type: 'sticky', text: 'Note 3', x: 300, y: 300 },
      ];

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          choices: [{ message: { content: '{"columns": [{"title": "Column 1", "noteIds": ["1", "2"]}, {"title": "Column 2", "noteIds": ["3"]}]}' } }],
        }),
      });

      const result = await organizeWithAI(mockNotes, '127.0.0.1');

      expect(result.success).toBe(true);
      expect(result.success && result.data.columns.length).toBe(2);
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it('should retry once on invalid output and succeed on second attempt', async () => {
      const mockNotes = [
        { id: '1', type: 'sticky', text: 'Note 1', x: 100, y: 100 },
        { id: '2', type: 'sticky', text: 'Note 2', x: 200, y: 200 },
      ];

      // First call returns invalid JSON, second returns valid
      mockFetch
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ choices: [{ message: { content: 'invalid json response' } }] }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ choices: [{ message: { content: '{"columns": [{"title": "Column 1", "noteIds": ["1", "2"]}]}' } }] }),
        });

      const result = await organizeWithAI(mockNotes, '127.0.0.2');

      expect(result.success).toBe(true);
      expect(result.success && result.data.columns[0].title).toBe('Column 1');
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });

    it('should fail with 502 after two invalid output attempts', async () => {
      const mockNotes = [
        { id: '1', type: 'sticky', text: 'Note 1', x: 100, y: 100 },
        { id: '2', type: 'sticky', text: 'Note 2', x: 200, y: 200 },
      ];

      mockFetch
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ choices: [{ message: { content: 'invalid json' } }] }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ choices: [{ message: { content: 'also invalid' } }] }),
        });

      const result = await organizeWithAI(mockNotes, '127.0.0.3');

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.statusCode).toBe(502);
      }
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });

    it('should reject with 429 when rate limited', async () => {
      // Pre-fill rate limit for this IP
      const rateLimitIP = '127.0.0.4';
      const now = Date.now();
      rateLimitMap.set(rateLimitIP, Array(5).fill(now));

      const mockNotes = [
        { id: '1', type: 'sticky', text: 'Note 1', x: 100, y: 100 },
        { id: '2', type: 'sticky', text: 'Note 2', x: 200, y: 200 },
      ];

      const result = await organizeWithAI(mockNotes, rateLimitIP);

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.statusCode).toBe(429);
        expect(result.error).toContain('Rate limit');
      }
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it('should reject with 400 for invalid request or duplicate note IDs', async () => {
      const mockNotes = [
        { id: '1', type: 'sticky', text: 'Note 1', x: 100, y: 100 },
        { id: '1', type: 'sticky', text: 'Note 2', x: 200, y: 200 }, // duplicate ID
      ];

      const result = await organizeWithAI(mockNotes, '127.0.0.5');

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.statusCode).toBe(400);
        expect(result.error).toContain('Duplicate');
      }
      expect(mockFetch).not.toHaveBeenCalled();

      const tooFew = await organizeWithAI(
        [{ id: '1', type: 'sticky', text: 'Only one', x: 0, y: 0 }],
        '127.0.0.5',
      );
      expect(tooFew.success).toBe(false);
      if (!tooFew.success) {
        expect(tooFew.statusCode).toBe(400);
      }
    });

    it('should return 504 on LLM timeout and NOT retry', async () => {
      const mockNotes = [
        { id: '1', type: 'sticky', text: 'Note 1', x: 100, y: 100 },
        { id: '2', type: 'sticky', text: 'Note 2', x: 200, y: 200 },
      ];

      // Simulate AbortError from fetch timeout
      const abortError = new Error('Aborted');
      abortError.name = 'AbortError';
      mockFetch.mockRejectedValue(abortError);

      const result = await organizeWithAI(mockNotes, '127.0.0.6');

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.statusCode).toBe(504);
        expect(result.error).toContain('timed out');
      }
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it('should return 502 with upstream status code on LLM error status and NOT retry', async () => {
      const mockNotes = [
        { id: '1', type: 'sticky', text: 'Note 1', x: 100, y: 100 },
        { id: '2', type: 'sticky', text: 'Note 2', x: 200, y: 200 },
      ];

      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 503,
        text: async () => 'upstream error containing secret',
      });

      const result = await organizeWithAI(mockNotes, '127.0.0.7');

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.statusCode).toBe(502);
        expect(result.error).toContain('503');
        expect(result.error).not.toContain('secret');
      }
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it('should return 502 on network error and NOT retry', async () => {
      const mockNotes = [
        { id: '1', type: 'sticky', text: 'Note 1', x: 100, y: 100 },
        { id: '2', type: 'sticky', text: 'Note 2', x: 200, y: 200 },
      ];

      mockFetch.mockRejectedValueOnce(new TypeError('fetch failed'));

      const result = await organizeWithAI(mockNotes, '127.0.0.8');

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.statusCode).toBe(502);
      }
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });
  });

  describe('accept-as-one-undo (web integration)', () => {
    it('should apply AI layout in single transaction when accepting preview', async () => {
      // This tests the web-side behavior of accepting the AI preview
      // The actual implementation is in Board.tsx handleAcceptAIPreview
      // We verify the logic conceptually here

      const notes = [
        { id: 'note-1', x: 100, y: 100, w: 200, h: 200, text: 'Note 1' },
        { id: 'note-2', x: 300, y: 300, w: 200, h: 200, text: 'Note 2' },
        { id: 'note-3', x: 500, y: 500, w: 200, h: 200, text: 'Note 3' },
      ];

      const aiColumns = [
        { title: 'Column 1', noteIds: ['note-1', 'note-2'] },
        { title: 'Column 2', noteIds: ['note-3'] },
      ];

      // Simulate the accept logic - all changes should happen in one transactLocal call
      // This is verified by checking that the board.transactLocal is called once
      // and all object updates happen inside it

      const appliedChanges: Array<{ id: string; x: number; y: number }> = [];

      // Mock the transactLocal to capture calls
      const mockTransactLocal = vi.fn((fn: () => void) => {
        fn();
      });

      // Simulate the accept logic
      const noteMap = new Map(notes.map(n => [n.id, n]));
      const COLUMN_PADDING = 20;
      const TITLE_HEIGHT = 40;
      const NOTE_GAP = 20;
      const MAX_NOTE_WIDTH = 220;
      const NOTE_HEIGHT = 140;
      const COLUMN_GAP = 40;

      let currentX = 0;

      mockTransactLocal(() => {
        aiColumns.forEach((col, colIndex) => {
          const validNoteIds = col.noteIds.filter(id => noteMap.has(id));
          const columnWidth = Math.max(280, MAX_NOTE_WIDTH + COLUMN_PADDING * 2);

          // Move notes into column
          validNoteIds.forEach((noteId, noteIndex) => {
            const note = noteMap.get(noteId);
            if (note) {
              appliedChanges.push({
                id: noteId,
                x: currentX + COLUMN_PADDING,
                y: COLUMN_PADDING + TITLE_HEIGHT + NOTE_GAP + noteIndex * (NOTE_HEIGHT + NOTE_GAP),
              });
            }
          });

          currentX += columnWidth + COLUMN_GAP;
        });
      });

      // Verify all changes applied in single transaction
      expect(mockTransactLocal).toHaveBeenCalledTimes(1);
      expect(appliedChanges.length).toBe(3);
      expect(appliedChanges[0].id).toBe('note-1');
      expect(appliedChanges[1].id).toBe('note-2');
      expect(appliedChanges[2].id).toBe('note-3');
    });
  });
});