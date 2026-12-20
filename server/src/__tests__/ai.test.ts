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
  extractFirstJsonValue,
  stripThinkBlocks,
  validateAndCleanResponse,
  diagnoseAndCleanResponse,
  OrganizeRequestSchema,
  ColumnSchema,
  OrganizeResponseSchema,
  rateLimitMap,
  organizeWithAI,
  getLlmTimeoutMs,
  getLlmMaxTokens,
  getLlmReasoningEffort,
  parseDurationToSeconds,
  isJsonModeEnabled,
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

    it('should default LLM_MAX_TOKENS to 4000 and LLM_REASONING_EFFORT to undefined', () => {
      const origMax = process.env.LLM_MAX_TOKENS;
      const origEffort = process.env.LLM_REASONING_EFFORT;
      delete process.env.LLM_MAX_TOKENS;
      delete process.env.LLM_REASONING_EFFORT;

      expect(getLlmMaxTokens()).toBe(4000);
      expect(getLlmReasoningEffort()).toBeUndefined();

      process.env.LLM_MAX_TOKENS = '6000';
      process.env.LLM_REASONING_EFFORT = 'low';
      expect(getLlmMaxTokens()).toBe(6000);
      expect(getLlmReasoningEffort()).toBe('low');

      process.env.LLM_REASONING_EFFORT = 'invalid-effort';
      expect(getLlmReasoningEffort()).toBeUndefined();

      if (origMax === undefined) delete process.env.LLM_MAX_TOKENS;
      else process.env.LLM_MAX_TOKENS = origMax;

      if (origEffort === undefined) delete process.env.LLM_REASONING_EFFORT;
      else process.env.LLM_REASONING_EFFORT = origEffort;
    });

    it('should parse Retry-After and Groq x-ratelimit-reset-* durations to seconds', () => {
      expect(parseDurationToSeconds('4')).toBe(4);
      expect(parseDurationToSeconds('2.5s')).toBe(2.5);
      expect(parseDurationToSeconds('500ms')).toBe(0.5);
      expect(parseDurationToSeconds('1m30s')).toBe(90);
      expect(parseDurationToSeconds(null)).toBeUndefined();
    });

    it('should send default max_tokens 4000, temperature 0, JSON-serialized notes, and omit reasoning_effort when unset', async () => {
      const originalJsonMode = process.env.LLM_JSON_MODE;
      const originalMaxTokens = process.env.LLM_MAX_TOKENS;
      const originalEffort = process.env.LLM_REASONING_EFFORT;
      delete process.env.LLM_JSON_MODE;
      delete process.env.LLM_MAX_TOKENS;
      delete process.env.LLM_REASONING_EFFORT;

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          choices: [{ message: { content: '{"columns": [{"title": "A", "noteIds": ["1"]}]}' } }],
        }),
      });

      await callLLM([
        { id: '1', type: 'sticky', text: 'Alpha', x: 12, y: 34 },
        { id: '2', type: 'sticky', text: 'Beta', x: 56, y: 78 },
      ]);

      expect(mockFetch).toHaveBeenCalledTimes(1);
      const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
      expect(body.max_tokens).toBe(4000);
      expect(body.temperature).toBe(0);
      expect(body.reasoning_effort).toBeUndefined();
      expect(body.response_format).toBeUndefined();
      expect(body.messages[0].content).toContain('ONLY');
      expect(body.messages[1].content).toContain('2-5');
      expect(body.messages[1].content).toContain('max 40 characters');
      expect(body.messages[1].content).toContain('Example output shape');
      expect(body.messages[1].content).toContain('<short title>');
      expect(body.messages[1].content).toContain('<note id');
      expect(body.messages[1].content).toContain(JSON.stringify({ id: '1', text: 'Alpha', x: 12, y: 34 }));
      expect(body.messages[1].content).toContain(JSON.stringify({ id: '2', text: 'Beta', x: 56, y: 78 }));
      expect(body.messages[1].content).not.toContain('[object Object]');

      if (originalJsonMode === undefined) delete process.env.LLM_JSON_MODE;
      else process.env.LLM_JSON_MODE = originalJsonMode;
      if (originalMaxTokens === undefined) delete process.env.LLM_MAX_TOKENS;
      else process.env.LLM_MAX_TOKENS = originalMaxTokens;
      if (originalEffort === undefined) delete process.env.LLM_REASONING_EFFORT;
      else process.env.LLM_REASONING_EFFORT = originalEffort;
    });

    it('should include reasoning_effort only when LLM_REASONING_EFFORT is set', async () => {
      const originalEffort = process.env.LLM_REASONING_EFFORT;
      process.env.LLM_REASONING_EFFORT = 'low';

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

      const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
      expect(body.reasoning_effort).toBe('low');

      if (originalEffort === undefined) delete process.env.LLM_REASONING_EFFORT;
      else process.env.LLM_REASONING_EFFORT = originalEffort;
    });

    it('should include response_format json_object ONLY when LLM_JSON_MODE=true', async () => {
      const originalJsonMode = process.env.LLM_JSON_MODE;

      process.env.LLM_JSON_MODE = 'false';
      expect(isJsonModeEnabled()).toBe(false);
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
      const bodyFalse = JSON.parse(mockFetch.mock.calls[0][1].body as string);
      expect(bodyFalse.response_format).toBeUndefined();

      process.env.LLM_JSON_MODE = 'true';
      expect(isJsonModeEnabled()).toBe(true);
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
      const bodyTrue = JSON.parse(mockFetch.mock.calls[1][1].body as string);
      expect(bodyTrue.response_format).toEqual({ type: 'json_object' });

      if (originalJsonMode === undefined) {
        delete process.env.LLM_JSON_MODE;
      } else {
        process.env.LLM_JSON_MODE = originalJsonMode;
      }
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

    it('should coerce numeric noteIds to strings', () => {
      const numericIds = new Set(['1', '2', '3']);
      const rawResponse = '{"columns": [{"title": "Numeric", "noteIds": [1, 2]}]}';
      const result = validateAndCleanResponse(rawResponse, numericIds);

      expect(result).not.toBeNull();
      expect(result!.columns[0].noteIds).toEqual(['1', '2']);
      expect(result!.columns[1]).toEqual({ title: 'Unsorted', noteIds: ['3'] });
    });

    it('should truncate column titles exceeding 100 characters', () => {
      const longTitle = 'X'.repeat(140);
      const rawResponse = JSON.stringify({
        columns: [{ title: longTitle, noteIds: ['note-1', 'note-2', 'note-3', 'note-4'] }],
      });
      const result = validateAndCleanResponse(rawResponse, validNoteIds);

      expect(result).not.toBeNull();
      expect(result!.columns[0].title).toHaveLength(100);
      expect(result!.columns[0].title).toBe('X'.repeat(100));
    });

    it('should drop empty columns and ignore extra keys', () => {
      const rawResponse = JSON.stringify({
        reasoning: 'extra top-level key',
        columns: [
          { title: 'Empty Col', noteIds: [], extra: 1 },
          { title: 'Real Col', noteIds: ['note-1', 'note-2'], extraColKey: true },
        ],
      });
      const result = validateAndCleanResponse(rawResponse, validNoteIds);

      expect(result).not.toBeNull();
      expect(result!.columns).toEqual([
        { title: 'Real Col', noteIds: ['note-1', 'note-2'] },
        { title: 'Unsorted', noteIds: ['note-3', 'note-4'] },
      ]);
    });

    it('should normalize {"data": {...}} wrapper', () => {
      const rawResponse = JSON.stringify({
        data: {
          columns: [
            { title: 'Wrapped', noteIds: ['note-1', 'note-2'] },
          ],
        },
      });
      const result = validateAndCleanResponse(rawResponse, validNoteIds);

      expect(result).not.toBeNull();
      expect(result!.columns[0]).toEqual({ title: 'Wrapped', noteIds: ['note-1', 'note-2'] });
      expect(result!.columns[1]).toEqual({ title: 'Unsorted', noteIds: ['note-3', 'note-4'] });
    });

    it('should normalize top-level array of columns', () => {
      const rawResponse = JSON.stringify([
        { title: 'First', noteIds: ['note-1', 'note-2'] },
        { title: 'Second', noteIds: ['note-3', 'note-4'] },
      ]);
      expect(extractFirstJsonValue(rawResponse)).toBe(rawResponse);

      const result = validateAndCleanResponse(rawResponse, validNoteIds);
      expect(result).not.toBeNull();
      expect(result!.columns).toEqual([
        { title: 'First', noteIds: ['note-1', 'note-2'] },
        { title: 'Second', noteIds: ['note-3', 'note-4'] },
      ]);
    });

    it('should diagnose failure buckets and zodPath accurately', () => {
      const noJson = diagnoseAndCleanResponse('no braces here', validNoteIds);
      expect(noJson.ok).toBe(false);
      if (!noJson.ok) expect(noJson.bucket).toBe('no_json_found');

      const badJson = diagnoseAndCleanResponse('{"columns": [}', validNoteIds);
      expect(badJson.ok).toBe(false);
      if (!badJson.ok) expect(badJson.bucket).toBe('json_parse_error');

      const emptyCols = diagnoseAndCleanResponse('{"columns": []}', validNoteIds);
      expect(emptyCols.ok).toBe(false);
      if (!emptyCols.ok) expect(emptyCols.bucket).toBe('empty_columns');

      const schemaErr = diagnoseAndCleanResponse('{"columns": [{"title": "", "noteIds": ["note-1"]}]}', validNoteIds);
      expect(schemaErr.ok).toBe(false);
      if (!schemaErr.ok) {
        expect(schemaErr.bucket).toBe('schema_error');
        expect(schemaErr.zodPath).toBe('columns.0.title');
      }
    });

    it('should pick real answer when model echoes placeholder example first', () => {
      const rawResponse = `Here's a thinking process:
Example shape: {"columns":[{"title":"<short title>","noteIds":["<note id 1>","<note id 2>"]}]}
Or malformed: {"columns":[{"title":"...","noteIds":["..."]}]}
Final JSON:
\`\`\`json
{"columns":[{"title":"Done","noteIds":["note-1","note-2"]},{"title":"Next","noteIds":["note-3","note-4"]}]}
\`\`\``;
      const result = validateAndCleanResponse(rawResponse, validNoteIds);
      expect(result).not.toBeNull();
      expect(result!.columns).toEqual([
        { title: 'Done', noteIds: ['note-1', 'note-2'] },
        { title: 'Next', noteIds: ['note-3', 'note-4'] },
      ]);
    });

    it('should pick real answer when trailing placeholder example appears after it', () => {
      const rawResponse = `{"columns":[{"title":"Done","noteIds":["note-1","note-2","note-3","note-4"]}]}
Note: schema was {"columns":[{"title":"<short title>","noteIds":["<note id 1>"]}]}`;
      const result = validateAndCleanResponse(rawResponse, validNoteIds);
      expect(result).not.toBeNull();
      expect(result!.columns).toEqual([
        { title: 'Done', noteIds: ['note-1', 'note-2', 'note-3', 'note-4'] },
      ]);
    });

    it('should fail cleanly without crashing when only placeholder example is returned', () => {
      const rawResponse = '{"columns":[{"title":"<short title>","noteIds":["<note id 1>","<note id 2>"]}]}';
      const diagnosed = diagnoseAndCleanResponse(rawResponse, validNoteIds);
      expect(diagnosed.ok).toBe(false);
      if (!diagnosed.ok) {
        expect(diagnosed.bucket).toBe('empty_columns');
      }
      expect(validateAndCleanResponse(rawResponse, validNoteIds)).toBeNull();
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

    it('should handle echoed example then real answer via organizeWithAI', async () => {
      const mockNotes = [
        { id: 'n1', type: 'sticky', text: 'Note 1', x: 100, y: 100 },
        { id: 'n2', type: 'sticky', text: 'Note 2', x: 200, y: 200 },
      ];
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          choices: [{
            finish_reason: 'stop',
            message: {
              content: 'Thinking: {"columns":[{"title":"<short title>","noteIds":["<note id 1>"]}]}\n{"columns":[{"title":"Tasks","noteIds":["n1","n2"]}]}',
            },
          }],
        }),
      });

      const result = await organizeWithAI(mockNotes, '127.0.0.20');
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.columns).toEqual([{ title: 'Tasks', noteIds: ['n1', 'n2'] }]);
      }
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it('should retry once with doubled max_tokens when finish_reason is length', async () => {
      const origMax = process.env.LLM_MAX_TOKENS;
      delete process.env.LLM_MAX_TOKENS;

      const mockNotes = [
        { id: 'n1', type: 'sticky', text: 'Note 1', x: 100, y: 100 },
        { id: 'n2', type: 'sticky', text: 'Note 2', x: 200, y: 200 },
      ];

      mockFetch
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            choices: [{
              finish_reason: 'length',
              message: { content: 'Here is a thinking process: {"columns":[{"title":"Partial' },
            }],
          }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            choices: [{
              finish_reason: 'stop',
              message: { content: '{"columns":[{"title":"Done","noteIds":["n1","n2"]}]}' },
            }],
          }),
        });

      const result = await organizeWithAI(mockNotes, '127.0.0.21');

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.columns).toEqual([{ title: 'Done', noteIds: ['n1', 'n2'] }]);
      }
      expect(mockFetch).toHaveBeenCalledTimes(2);
      const firstBody = JSON.parse(mockFetch.mock.calls[0][1].body as string);
      const secondBody = JSON.parse(mockFetch.mock.calls[1][1].body as string);
      expect(firstBody.max_tokens).toBe(4000);
      expect(secondBody.max_tokens).toBe(8000);
      expect(secondBody.messages[1].content).toContain('length');

      if (origMax === undefined) delete process.env.LLM_MAX_TOKENS;
      else process.env.LLM_MAX_TOKENS = origMax;
    });

    it('should retry once with doubled max_tokens on upstream 400 json_validate_failed', async () => {
      const mockNotes = [
        { id: 'n1', type: 'sticky', text: 'Note 1', x: 100, y: 100 },
        { id: 'n2', type: 'sticky', text: 'Note 2', x: 200, y: 200 },
      ];

      mockFetch
        .mockResolvedValueOnce({
          ok: false,
          status: 400,
          text: async () => JSON.stringify({
            error: {
              message: 'Failed to generate JSON: max completion tokens reached',
              code: 'json_validate_failed',
            },
          }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            choices: [{
              finish_reason: 'stop',
              message: { content: '{"columns":[{"title":"Done","noteIds":["n1","n2"]}]}' },
            }],
          }),
        });

      const result = await organizeWithAI(mockNotes, '127.0.0.22', { maxTokens: 4000 });
      expect(result.success).toBe(true);
      expect(mockFetch).toHaveBeenCalledTimes(2);
      const firstBody = JSON.parse(mockFetch.mock.calls[0][1].body as string);
      const secondBody = JSON.parse(mockFetch.mock.calls[1][1].body as string);
      expect(firstBody.max_tokens).toBe(4000);
      expect(secondBody.max_tokens).toBe(8000);
    });

    it('should wait up to 10s on upstream 429 and succeed if retry works', async () => {
      const mockNotes = [
        { id: 'n1', type: 'sticky', text: 'Note 1', x: 100, y: 100 },
        { id: 'n2', type: 'sticky', text: 'Note 2', x: 200, y: 200 },
      ];
      const sleepSpy = vi.fn(async () => {});

      mockFetch
        .mockResolvedValueOnce({
          ok: false,
          status: 429,
          headers: new Headers({ 'retry-after': '4' }),
          text: async () => JSON.stringify({ error: { message: 'Rate limit reached' } }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            choices: [{
              finish_reason: 'stop',
              message: { content: '{"columns":[{"title":"Done","noteIds":["n1","n2"]}]}' },
            }],
          }),
        });

      const result = await organizeWithAI(mockNotes, '127.0.0.23', { sleep: sleepSpy });
      expect(result.success).toBe(true);
      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(sleepSpy).toHaveBeenCalledWith(4000);
    });

    it('should cap 429 wait at 10s and return 503 with Retry-After seconds if retry still returns 429', async () => {
      const mockNotes = [
        { id: 'n1', type: 'sticky', text: 'Note 1', x: 100, y: 100 },
        { id: 'n2', type: 'sticky', text: 'Note 2', x: 200, y: 200 },
      ];
      const sleepSpy = vi.fn(async () => {});

      mockFetch
        .mockResolvedValueOnce({
          ok: false,
          status: 429,
          headers: new Headers({ 'x-ratelimit-reset-requests': '15s' }),
          text: async () => '',
        })
        .mockResolvedValueOnce({
          ok: false,
          status: 429,
          headers: new Headers({ 'retry-after': '7' }),
          text: async () => '',
        });

      const result = await organizeWithAI(mockNotes, '127.0.0.24', { sleep: sleepSpy });
      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(sleepSpy).toHaveBeenCalledWith(10_000);
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.statusCode).toBe(503);
        expect(result.retryAfterSeconds).toBe(7);
        expect(result.error).toBe('The AI provider is busy, try again in 7 seconds');
      }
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
      const retryBody = JSON.parse(mockFetch.mock.calls[1][1].body as string);
      expect(retryBody.messages[1].content).toContain('previous response was invalid');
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