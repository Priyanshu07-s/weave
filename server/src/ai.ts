/**
 * AI Feature: Organize with AI
 * Server-side endpoint for organizing sticky notes into columns
 */

import { z } from "zod";
import "dotenv/config";

declare const process: {
  env: Record<string, string | undefined>;
};

const LLM_BASE_URL = process.env.LLM_BASE_URL || "http://localhost:31415/v1";
const LLM_API_KEY = process.env.LLM_API_KEY || "";
const LLM_MODEL = process.env.LLM_MODEL || "auto:smart";
const DEFAULT_LLM_TIMEOUT_MS = 60_000;
const LLM_MAX_TOKENS = 1500;
const LLM_RETRY_LENGTH_MAX_TOKENS = 2500;

/**
 * Get per-attempt LLM timeout in milliseconds from LLM_TIMEOUT_MS (default 60000)
 */
export function getLlmTimeoutMs(): number {
  const raw = process.env.LLM_TIMEOUT_MS;
  if (!raw) return DEFAULT_LLM_TIMEOUT_MS;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_LLM_TIMEOUT_MS;
}

export class LLMTimeoutError extends Error {
  readonly statusCode = 504;
  constructor(timeoutMs: number) {
    super(
      `AI request timed out after ${Math.round(timeoutMs / 1000)}s. Please try again.`,
    );
    this.name = "LLMTimeoutError";
  }
}

export class LLMUpstreamStatusError extends Error {
  readonly statusCode = 502;
  readonly upstreamStatus: number;
  constructor(upstreamStatus: number) {
    super(`AI service returned HTTP ${upstreamStatus}. Please try again.`);
    this.name = "LLMUpstreamStatusError";
    this.upstreamStatus = upstreamStatus;
  }
}

export class LLMNetworkError extends Error {
  readonly statusCode = 502;
  constructor() {
    super("Unable to reach AI service. Please try again.");
    this.name = "LLMNetworkError";
  }
}

// Rate limiting: 5 requests per minute per IP
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 5;
export const rateLimitMap = new Map<string, number[]>();

// Request size limits
const MAX_NOTES = 40;
const MAX_TEXT_LENGTH = 8000; // ~8 KB

// Zod schemas
export const NoteSchema = z.object({
  id: z.string().min(1),
  type: z.string(),
  text: z.string().max(MAX_TEXT_LENGTH),
  x: z.number(),
  y: z.number(),
});

export const OrganizeRequestSchema = z.object({
  notes: z.array(NoteSchema).min(2).max(MAX_NOTES),
});

export const ColumnSchema = z.object({
  title: z.string().min(1).max(100),
  noteIds: z.array(z.string()).min(0),
});

export const OrganizeResponseSchema = z.object({
  columns: z.array(ColumnSchema).min(1),
});

export type OrganizeRequest = z.infer<typeof OrganizeRequestSchema>;
export type OrganizeResponse = z.infer<typeof OrganizeResponseSchema>;

/**
 * Check rate limit for an IP
 */
export function checkRateLimit(ip: string): boolean {
  const now = Date.now();
  const requests = rateLimitMap.get(ip) || [];

  // Filter out old requests outside the window
  const recentRequests = requests.filter((t) => now - t < RATE_LIMIT_WINDOW_MS);

  if (recentRequests.length >= RATE_LIMIT_MAX_REQUESTS) {
    return false;
  }

  recentRequests.push(now);
  rateLimitMap.set(ip, recentRequests);
  return true;
}

export type FailureBucket =
  | "timeout"
  | "upstream_error_status"
  | "network_error"
  | "empty_response"
  | "no_json_found"
  | "json_parse_error"
  | "schema_error"
  | "empty_columns";

export type DiagnoseResponseResult =
  | { ok: true; data: OrganizeResponse }
  | {
      ok: false;
      bucket: FailureBucket;
      reason: string;
      zodPath?: string;
    };

/**
 * Check if JSON response_format should be sent (LLM_JSON_MODE=true)
 */
export function isJsonModeEnabled(): boolean {
  return process.env.LLM_JSON_MODE === "true";
}

/**
 * Strip <think>...</think> blocks emitted by reasoning models before JSON extraction
 */
export function stripThinkBlocks(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
}

/**
 * Scan balanced JSON object {...} or array [...] starting at `startIndex`, respecting string literals.
 */
function scanBalancedJson(
  text: string,
  startIndex: number,
  openChar: "{" | "[",
  closeChar: "}" | "]",
): string | null {
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = startIndex; i < text.length; i++) {
    const char = text[i];

    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (char === '"') {
        inString = false;
      }
      continue;
    }

    if (char === '"') {
      inString = true;
      continue;
    }

    if (char === openChar) {
      depth++;
    } else if (char === closeChar) {
      if (depth > 0) {
        depth--;
        if (depth === 0) {
          return text.slice(startIndex, i + 1);
        }
      }
    }
  }

  return null;
}

/**
 * Extract the first balanced JSON object from a string
 * Handles models that "think out loud" or wrap JSON in code fences
 */
export function extractFirstJsonObject(text: string): string | null {
  const cleaned = stripThinkBlocks(text);

  // Try to find JSON in code fences first
  const codeFenceMatch = cleaned.match(/```(?:json)?\s*(\{[\s\S]*?\})\s*```/);
  if (codeFenceMatch) {
    return codeFenceMatch[1];
  }

  const startIndex = cleaned.indexOf("{");
  if (startIndex === -1) return null;
  return scanBalancedJson(cleaned, startIndex, "{", "}");
}

/**
 * Extract all balanced JSON objects/arrays from a string (after stripping <think> blocks and code-fence markers)
 */
export function extractAllJsonCandidates(text: string): string[] {
  const cleaned = stripThinkBlocks(text).replace(/```(?:json)?/gi, "");
  const candidates: string[] = [];

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (ch === "{" || ch === "[") {
      const closeChar = ch === "{" ? "}" : "]";
      const candidate = scanBalancedJson(cleaned, i, ch, closeChar);
      if (candidate) {
        candidates.push(candidate);
        i += candidate.length - 1;
      }
    }
  }

  return candidates;
}

/**
 * Extract the first balanced JSON value (object {...} or top-level array [...])
 */
export function extractFirstJsonValue(text: string): string | null {
  const candidates = extractAllJsonCandidates(text);
  return candidates[0] ?? null;
}

export interface CallLLMOptions {
  model?: string;
  retryError?: string;
  maxTokens?: number;
  baseUrl?: string;
  apiKey?: string;
  timeoutMs?: number;
  jsonMode?: boolean;
}

export interface CallLLMResult {
  content: string;
  finishReason: string | null;
}

/**
 * Call the LLM API with the organize prompt and return content + finish_reason
 */
export async function callLLMDetailed(
  notes: OrganizeRequest["notes"],
  options: CallLLMOptions = {},
): Promise<CallLLMResult> {
  const noteList = notes
    .map((n) => JSON.stringify({ id: n.id, text: n.text, x: n.x, y: n.y }))
    .join("\n");

  const retryHint = options.retryError
    ? `\n\nIMPORTANT: Your previous response was invalid (${options.retryError}). Fix that exact issue and output ONLY valid JSON.`
    : "";

  const prompt = `Organize these sticky notes into 2-5 thematic columns for a roadmap.

Notes:
${noteList}

Example output shape:
{"columns":[{"title":"<short title>","noteIds":["<note id 1>","<note id 2>"]},{"title":"<short title>","noteIds":["<note id 3>"]}]}

Rules:
- Use 2-5 columns
- Column titles: max 40 characters
- Include every note id from Notes above exactly once
- Copy each note id character-for-character (never invent or alter ids)
- Output ONLY the raw JSON object, no thinking, no explanation, no markdown${retryHint}`;

  const timeoutMs = options.timeoutMs ?? getLlmTimeoutMs();
  const baseUrl = options.baseUrl ?? LLM_BASE_URL;
  const apiKey = options.apiKey ?? LLM_API_KEY;
  const model = options.model ?? LLM_MODEL;
  const jsonMode = options.jsonMode ?? isJsonModeEnabled();
  const maxTokens = options.maxTokens ?? LLM_MAX_TOKENS;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  const requestBody: Record<string, unknown> = {
    model,
    messages: [
      {
        role: "system",
        content:
          "Output ONLY a valid JSON object matching the requested schema. Do not include thinking, reasoning, explanations, or markdown.",
      },
      { role: "user", content: prompt },
    ],
    max_tokens: maxTokens,
    temperature: 0,
  };

  if (jsonMode) {
    requestBody.response_format = { type: "json_object" };
  }

  try {
    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(requestBody),
      signal: controller.signal,
    });

    clearTimeout(timeoutId);

    if (!response.ok) {
      throw new LLMUpstreamStatusError(response.status);
    }

    const data = (await response.json()) as {
      choices?: Array<{
        finish_reason?: string | null;
        message?: { content?: string };
      }>;
    };
    const choice = data.choices?.[0];
    return {
      content: choice?.message?.content || "",
      finishReason: choice?.finish_reason ?? null,
    };
  } catch (error) {
    clearTimeout(timeoutId);
    if (error instanceof LLMUpstreamStatusError) {
      throw error;
    }
    if (error instanceof Error && error.name === "AbortError") {
      throw new LLMTimeoutError(timeoutMs);
    }
    throw new LLMNetworkError();
  }
}

/**
 * Call the LLM API with the organize prompt
 */
export async function callLLM(
  notes: OrganizeRequest["notes"],
  options: CallLLMOptions = {},
): Promise<string | null> {
  const result = await callLLMDetailed(notes, options);
  return result.content;
}

const TolerantColumnSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1)
    .transform((s) => s.slice(0, 100)),
  noteIds: z.array(
    z.union([z.string(), z.number()]).transform((v) => String(v)),
  ),
});

const TolerantResponseSchema = z.object({
  columns: z.array(TolerantColumnSchema).min(1),
});

/**
 * Diagnose and clean a single JSON candidate string.
 */
function diagnoseSingleJsonCandidate(
  jsonStr: string,
  validNoteIds: Set<string>,
): DiagnoseResponseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonStr);
  } catch (err) {
    return {
      ok: false,
      bucket: "json_parse_error",
      reason: `JSON parse error: ${err instanceof Error ? err.message : "invalid JSON"}`,
    };
  }

  // Normalize {"data": {...}} wrapper or top-level array of columns
  let normalized: unknown = parsed;
  if (
    normalized &&
    typeof normalized === "object" &&
    !Array.isArray(normalized) &&
    "data" in normalized &&
    (normalized as { data?: unknown }).data !== undefined
  ) {
    normalized = (normalized as { data: unknown }).data;
  }
  if (Array.isArray(normalized)) {
    normalized = { columns: normalized };
  }

  if (
    normalized &&
    typeof normalized === "object" &&
    !Array.isArray(normalized) &&
    "columns" in normalized &&
    Array.isArray((normalized as { columns: unknown }).columns) &&
    (normalized as { columns: unknown[] }).columns.length === 0
  ) {
    return {
      ok: false,
      bucket: "empty_columns",
      reason: "columns array is empty",
    };
  }

  const result = TolerantResponseSchema.safeParse(normalized);
  if (!result.success) {
    const issue = result.error.issues[0];
    const zodPath = issue?.path?.length ? issue.path.join(".") : "(root)";
    return {
      ok: false,
      bucket: "schema_error",
      zodPath,
      reason: `Schema error at ${zodPath}: ${issue?.message || result.error.message}`,
    };
  }

  // Clean: drop unknown, duplicate, and empty columns (ignoring extra keys via schema)
  const usedNoteIds = new Set<string>();
  const cleanedColumns = result.data.columns
    .map((col) => {
      const validNoteIdsInColumn = col.noteIds.filter(
        (id) => validNoteIds.has(id) && !usedNoteIds.has(id),
      );
      validNoteIdsInColumn.forEach((id) => usedNoteIds.add(id));
      return {
        title: col.title,
        noteIds: validNoteIdsInColumn,
      };
    })
    .filter((col) => col.noteIds.length > 0);

  if (cleanedColumns.length === 0) {
    return {
      ok: false,
      bucket: "empty_columns",
      reason: "All columns were empty after dropping unknown noteIds",
    };
  }

  // Add leftover notes to "Unsorted" column
  const leftoverNoteIds = Array.from(validNoteIds).filter(
    (id) => !usedNoteIds.has(id),
  );
  if (leftoverNoteIds.length > 0) {
    cleanedColumns.push({
      title: "Unsorted",
      noteIds: leftoverNoteIds,
    });
  }

  return { ok: true, data: { columns: cleanedColumns } };
}

/**
 * Diagnose, normalize, validate, and clean an LLM response with tolerant parsing.
 * Collects all balanced JSON candidates and picks the LAST valid candidate with >= 1 non-empty column.
 */
export function diagnoseAndCleanResponse(
  rawResponse: string,
  validNoteIds: Set<string>,
): DiagnoseResponseResult {
  if (!rawResponse || !rawResponse.trim()) {
    return {
      ok: false,
      bucket: "empty_response",
      reason: "Empty response from LLM",
    };
  }

  const candidates = extractAllJsonCandidates(rawResponse);
  if (candidates.length === 0) {
    return {
      ok: false,
      bucket: "no_json_found",
      reason: "No JSON object or array found in response",
    };
  }

  let lastValid: DiagnoseResponseResult | null = null;
  let lastFailure: DiagnoseResponseResult | null = null;

  for (const candidate of candidates) {
    const diagnosed = diagnoseSingleJsonCandidate(candidate, validNoteIds);
    if (diagnosed.ok) {
      lastValid = diagnosed;
    } else {
      lastFailure = diagnosed;
    }
  }

  if (lastValid) {
    return lastValid;
  }

  return (
    lastFailure ?? {
      ok: false,
      bucket: "no_json_found",
      reason: "No JSON object or array found in response",
    }
  );
}

/**
 * Validate and clean the LLM response
 */
export function validateAndCleanResponse(
  rawResponse: string,
  validNoteIds: Set<string>,
): OrganizeResponse | null {
  const diagnosed = diagnoseAndCleanResponse(rawResponse, validNoteIds);
  return diagnosed.ok ? diagnosed.data : null;
}

export interface OrganizeLLMConfig {
  baseUrl?: string;
  apiKey?: string;
  model?: string;
  timeoutMs?: number;
  jsonMode?: boolean;
}

/**
 * Organize notes with AI (retries once ONLY on invalid/truncated model output with error feedback,
 * never on timeout/network/HTTP error)
 */
export async function organizeWithAI(
  notes: OrganizeRequest["notes"],
  ip: string,
  llmConfig: OrganizeLLMConfig = {},
): Promise<
  | { success: true; data: OrganizeResponse }
  | { success: false; error: string; statusCode: number }
> {
  // Rate limiting
  if (!checkRateLimit(ip)) {
    return {
      success: false,
      statusCode: 429,
      error: "Rate limit exceeded. Please try again in a minute.",
    };
  }

  // Validate input
  const validation = OrganizeRequestSchema.safeParse({ notes });
  if (!validation.success) {
    return {
      success: false,
      statusCode: 400,
      error: "Invalid request: " + validation.error.message,
    };
  }

  const validNoteIds = new Set(notes.map((n) => n.id));

  // Check for duplicate IDs in input
  if (validNoteIds.size !== notes.length) {
    return {
      success: false,
      statusCode: 400,
      error: "Duplicate note IDs in request",
    };
  }

  // Call LLM (retry once only when model output is empty, cut off, or invalid JSON/schema)
  let lastError = "AI returned an invalid response. Please try again.";
  let retryFeedback: string | undefined;
  let nextMaxTokens = LLM_MAX_TOKENS;

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const { content, finishReason } = await callLLMDetailed(notes, {
        ...llmConfig,
        retryError: retryFeedback,
        maxTokens: nextMaxTokens,
      });

      if (finishReason === "length") {
        retryFeedback =
          "Response was cut off at max_tokens (finish_reason=length). Keep output concise and return complete valid JSON.";
        nextMaxTokens = LLM_RETRY_LENGTH_MAX_TOKENS;
        lastError = "AI response was truncated before completing JSON. Please try again.";
        continue;
      }

      const diagnosed = diagnoseAndCleanResponse(content, validNoteIds);
      if (diagnosed.ok) {
        return { success: true, data: diagnosed.data };
      }

      retryFeedback = diagnosed.reason;
      lastError = "AI returned an invalid response. Please try again.";
    } catch (error) {
      if (
        error instanceof LLMTimeoutError ||
        error instanceof LLMUpstreamStatusError ||
        error instanceof LLMNetworkError
      ) {
        return {
          success: false,
          statusCode: error.statusCode,
          error: error.message,
        };
      }
      return {
        success: false,
        statusCode: 502,
        error: "Unable to reach AI service. Please try again.",
      };
    }
  }

  return {
    success: false,
    statusCode: 502,
    error: lastError,
  };
}

/**
 * Get allowed origins from env
 */
export function getAllowedOrigins(): string[] {
  const origins =
    process.env.ALLOWED_ORIGINS ||
    "http://localhost:5173,http://localhost:3000";
  return origins
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);
}
