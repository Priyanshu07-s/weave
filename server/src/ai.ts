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
 * Extract the first balanced JSON object from a string
 * Handles models that "think out loud" or wrap JSON in code fences
 */
export function extractFirstJsonObject(text: string): string | null {
  // Try to find JSON in code fences first
  const codeFenceMatch = text.match(/```(?:json)?\s*(\{[\s\S]*?\})\s*```/);
  if (codeFenceMatch) {
    return codeFenceMatch[1];
  }

  // Find the first balanced JSON object
  let braceCount = 0;
  let startIndex = -1;

  for (let i = 0; i < text.length; i++) {
    const char = text[i];

    if (char === "{") {
      if (braceCount === 0) {
        startIndex = i;
      }
      braceCount++;
    } else if (char === "}") {
      if (braceCount > 0) {
        braceCount--;
        if (braceCount === 0 && startIndex !== -1) {
          return text.slice(startIndex, i + 1);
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
- Output ONLY the JSON object, no explanation, no markdown`;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 30_000);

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
              "You are a helpful assistant that outputs only valid JSON.",
          },
          { role: "user", content: prompt },
        ],
        max_tokens: 2000,
        temperature: 0.1,
      }),
      signal: controller.signal,
    });

    clearTimeout(timeoutId);

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`LLM API error: ${response.status} ${errorText}`);
    }

    const data = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = data.choices?.[0]?.message?.content || "";

    return content;
  } catch (error) {
    clearTimeout(timeoutId);
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error("LLM request timed out after 30 seconds");
    }
    throw error;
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
 * Organize notes with AI (with one retry on invalid output)
 */
export async function organizeWithAI(
  notes: OrganizeRequest["notes"],
  ip: string,
): Promise<
  { success: true; data: OrganizeResponse } | { success: false; error: string }
> {
  // Rate limiting
  if (!checkRateLimit(ip)) {
    return {
      success: false,
      error: "Rate limit exceeded. Please try again in a minute.",
    };
  }

  // Validate input
  const validation = OrganizeRequestSchema.safeParse({ notes });
  if (!validation.success) {
    return {
      success: false,
      error: "Invalid request: " + validation.error.message,
    };
  }

  const validNoteIds = new Set(notes.map((n) => n.id));

  // Check for duplicate IDs in input
  if (validNoteIds.size !== notes.length) {
    return { success: false, error: "Duplicate note IDs in request" };
  }

  // Call LLM (with one retry on invalid output)
  let lastError: string | null = null;

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const rawResponse = await callLLM(notes);
      if (!rawResponse) {
        lastError = "Empty response from LLM";
        continue;
      }

      const validated = validateAndCleanResponse(rawResponse, validNoteIds);
      if (validated) {
        return { success: true, data: validated };
      }

      lastError = "Invalid JSON structure from LLM";
    } catch (error) {
      lastError = error instanceof Error ? error.message : "Unknown error";
      // Don't retry on rate limit or auth errors
      if (
        lastError.includes("401") ||
        lastError.includes("403") ||
        lastError.includes("429")
      ) {
        break;
      }
    }
  }

  return {
    success: false,
    error: lastError || "Failed to organize notes. Please try again.",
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
