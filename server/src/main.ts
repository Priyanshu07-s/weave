/**
 * Server entry point: loads dotenv, validates env vars, connects MongoDB storage,
 * starts the server, and handles SIGINT/SIGTERM graceful shutdown.
 */

import "dotenv/config";
import { MongoClient } from "mongodb";
import { startServer, type BoardStorage } from "./server.js";
import type { ReasoningEffort } from "./ai.js";

interface BoardDocument {
  _id: string;
  update?: Uint8Array;
  updatedAt?: Date;
}

const COLLECTION_NAME = "boards";

/**
 * Convert MongoDB BSON Binary to Uint8Array.
 * `new Uint8Array(binary)` on a BSON Binary produces an empty array, so we
 * slice `binary.buffer` with `binary.length()` (with Buffer fallback).
 */
export function binaryToUint8Array(binary: unknown): Uint8Array {
  const b = binary as {
    buffer?: Uint8Array;
    length?: () => number;
    value?: () => Buffer;
  };
  if (b && b.buffer && typeof b.length === "function") {
    return new Uint8Array(b.buffer.subarray(0, b.length()));
  }
  if (b && typeof b.value === "function") {
    const buf = b.value();
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  return new Uint8Array(binary as ArrayLike<number>);
}

async function main(): Promise<void> {
  const mongodbUri = process.env.MONGODB_URI;
  if (!mongodbUri) {
    console.error(
      "ERROR: MONGODB_URI environment variable is required but not set",
    );
    console.error("Please create server/.env with MONGODB_URI=mongodb://...");
    process.exit(1);
  }

  const llmBaseUrl = process.env.LLM_BASE_URL;
  const llmApiKey = process.env.LLM_API_KEY;
  if (!llmBaseUrl || !llmApiKey) {
    console.error(
      "ERROR: LLM_BASE_URL and LLM_API_KEY environment variables are required",
    );
    process.exit(1);
  }

  const rawTimeout = process.env.LLM_TIMEOUT_MS;
  const parsedTimeout = rawTimeout ? Number(rawTimeout) : 60_000;
  if (!Number.isFinite(parsedTimeout) || parsedTimeout <= 0) {
    console.error(
      `ERROR: LLM_TIMEOUT_MS must be a positive number, got: ${rawTimeout}`,
    );
    process.exit(1);
  }

  const llmModel = process.env.LLM_MODEL || "auto:smart";
  const llmJsonMode = process.env.LLM_JSON_MODE === "true";

  const rawMaxTokens = process.env.LLM_MAX_TOKENS;
  const parsedMaxTokens = rawMaxTokens ? Number(rawMaxTokens) : 4000;
  if (!Number.isFinite(parsedMaxTokens) || parsedMaxTokens <= 0) {
    console.error(
      `ERROR: LLM_MAX_TOKENS must be a positive number, got: ${rawMaxTokens}`,
    );
    process.exit(1);
  }

  const rawReasoning = process.env.LLM_REASONING_EFFORT?.trim().toLowerCase();
  let reasoningEffort: ReasoningEffort | undefined;
  if (rawReasoning) {
    if (
      rawReasoning === "low" ||
      rawReasoning === "medium" ||
      rawReasoning === "high"
    ) {
      reasoningEffort = rawReasoning;
    } else {
      console.error(
        `ERROR: LLM_REASONING_EFFORT must be low, medium, or high, got: ${rawReasoning}`,
      );
      process.exit(1);
    }
  }

  const mongodbDb = process.env.MONGODB_DB || "weave";
  const port = parseInt(process.env.PORT || "1234", 10);
  const allowedOrigins = (
    process.env.ALLOWED_ORIGINS || "http://localhost:5173,http://localhost:3000"
  )
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);

  const mongoClient = new MongoClient(mongodbUri);
  await mongoClient.connect();
  const db = mongoClient.db(mongodbDb);
  console.log(`Connected to MongoDB database: ${mongodbDb}`);

  const storage: BoardStorage = {
    async load(boardId: string): Promise<Uint8Array | null> {
      const doc = await db
        .collection<BoardDocument>(COLLECTION_NAME)
        .findOne({ _id: boardId });
      if (doc && doc.update) {
        return binaryToUint8Array(doc.update);
      }
      return null;
    },
    async store(boardId: string, bytes: Uint8Array): Promise<void> {
      await db.collection<BoardDocument>(COLLECTION_NAME).updateOne(
        { _id: boardId },
        {
          $set: {
            update: bytes,
            updatedAt: new Date(),
          },
        },
        { upsert: true },
      );
    },
  };

  const server = await startServer({
    port,
    storage,
    llm: {
      baseUrl: llmBaseUrl,
      apiKey: llmApiKey,
      model: llmModel,
      timeoutMs: parsedTimeout,
      maxTokens: Math.floor(parsedMaxTokens),
      reasoningEffort,
      jsonMode: llmJsonMode,
    },
    allowedOrigins,
  });

  console.log(`Server is running on http://localhost:${server.port}`);
  console.log(
    `WebSocket endpoints: ws://localhost:${server.port}/ and ws://localhost:${server.port}/websocket`,
  );
  console.log(`AI endpoint: POST http://localhost:${server.port}/api/ai/organize`);
  console.log(`Health check: GET http://localhost:${server.port}/health`);

  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log("\nShutting down server...");
    await server.close();
    await mongoClient.close();
    console.log("MongoDB connection closed");
    process.exit(0);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((error) => {
  console.error("Failed to start server:", error);
  process.exit(1);
});
