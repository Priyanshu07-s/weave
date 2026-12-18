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

/**
 * Strip <think>...</think> blocks emitted by reasoning models before JSON extraction
 */
export function stripThinkBlocks(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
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

  // Find the first balanced JSON object
  let braceCount = 0;
  let startIndex = -1;

  for (let i = 0; i < cleaned.length; i++) {
    const char = cleaned[i];

    if (char === "{") {
      if (braceCount === 0) {
        startIndex = i;
      }
      braceCount++;
    } else if (char === "}") {
      if (braceCount > 0) {
        braceCount--;
        if (braceCount === 0 && startIndex !== -1) {
          return cleaned.slice(startIndex, i + 1);
        }
      }
    }
  }

  return null;
}

/**
 * Call the LLM API with the organize prompt
 */
export async function callLLM(
  notes: OrganizeRequest["notes"],
): Promise<string | null> {
  const noteList = notes
    .map((n) => JSON.stringify({ id: n.id, text: n.text, x: n.x, y: n.y }))
    .join("\n");

  const prompt = `Organize these sticky notes into thematic columns for a roadmap.

Notes:
${noteList}

Output ONLY valid JSON in this exact format:
{
  "columns": [
    { "title": "Column Title", "noteIds": ["note-id-1", "note-id-2"] }
  ]
}

Rules:
- Every note must appear in exactly one column
- Use 2-5 columns
- Column titles should be concise (1-3 words)
- Do not think out loud or include reasoning
- Output ONLY the raw JSON object, no explanation, no markdown`;

  const timeoutMs = getLlmTimeoutMs();
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(`${LLM_BASE_URL}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${LLM_API_KEY}`,
      },
      body: JSON.stringify({
        model: LLM_MODEL,
        messages: [
          {
            role: "system",
            content:
              "Output ONLY a valid JSON object. Do not include thinking, reasoning, explanations, or markdown.",
          },
          { role: "user", content: prompt },
        ],
        max_tokens: LLM_MAX_TOKENS,
        temperature: 0.1,
      }),
      signal: controller.signal,
    });

    clearTimeout(timeoutId);

    if (!response.ok) {
      throw new LLMUpstreamStatusError(response.status);
    }

    const data = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = data.choices?.[0]?.message?.content || "";

    return content;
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
 * Validate and clean the LLM response
 */
export function validateAndCleanResponse(
  rawResponse: string,
  validNoteIds: Set<string>,
): OrganizeResponse | null {
  // Extract JSON from response
  const jsonStr = extractFirstJsonObject(rawResponse);
  if (!jsonStr) {
    return null;
  }

  // Parse JSON
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonStr);
  } catch {
    return null;
  }

  // Validate with zod
  const result = OrganizeResponseSchema.safeParse(parsed);
  if (!result.success) {
    return null;
  }

  // Clean: drop unknown and duplicate noteIds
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

  // If all columns were filtered out, return null
  if (cleanedColumns.length === 0) {
    return null;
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

  return { columns: cleanedColumns };
}

/**
 * Organize notes with AI (retries once ONLY on invalid model output, never on timeout/network/HTTP error)
 */
export async function organizeWithAI(
  notes: OrganizeRequest["notes"],
  ip: string,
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

  // Call LLM (retry once only when model output is empty or invalid JSON/schema)
  let lastError = "AI returned an invalid response. Please try again.";

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const rawResponse = await callLLM(notes);
      if (!rawResponse) {
        lastError = "AI returned an empty response. Please try again.";
        continue;
      }

      const validated = validateAndCleanResponse(rawResponse, validNoteIds);
      if (validated) {
        return { success: true, data: validated };
      }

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
