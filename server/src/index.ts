/**
 * Hocuspocus WebSocket Server + HTTP API
 * Provides real-time collaboration using Yjs
 * MongoDB persistence for document storage
 * AI endpoint for organizing notes
 */

import { Server } from "@hocuspocus/server";
import { Logger } from "@hocuspocus/extension-logger";
import * as Y from "yjs";
import { MongoClient, Db } from "mongodb";
import { createServer, IncomingMessage, ServerResponse } from "http";
import { parse } from "url";
import "dotenv/config";

import { organizeWithAI, getAllowedOrigins } from "./ai.js";

declare const console: {
  log(...data: unknown[]): void;
  error(...data: unknown[]): void;
};

declare const process: {
  env: Record<string, string | undefined>;
  exit(code?: number): never;
  on(event: string, listener: () => void | Promise<void>): void;
};

declare function setTimeout(callback: () => void, milliseconds: number): number;
declare function clearTimeout(timeoutId: number): void;

// MongoDB connection
const MONGODB_URI = process.env.MONGODB_URI;
const MONGODB_DB = process.env.MONGODB_DB || "weave";
const COLLECTION_NAME = "boards";

interface BoardDocument {
  _id: string;
  update?: Uint8Array;
  updatedAt?: Date;
}

// Validate required environment variables
if (!MONGODB_URI) {
  console.error(
    "ERROR: MONGODB_URI environment variable is required but not set",
  );
  console.error("Please create server/.env with MONGODB_URI=mongodb://...");
  process.exit(1);
}

let mongoClient: MongoClient | null = null;
let db: Db | null = null;

// Debounced persistence
const pendingStores = new Map<
  string,
  { update: Uint8Array; timeout: ReturnType<typeof setTimeout> }
>();
const STORE_DEBOUNCE_MS = 2000;

/**
 * Connect to MongoDB
 */
async function connectMongo(): Promise<void> {
  try {
    mongoClient = new MongoClient(MONGODB_URI!);
    await mongoClient.connect();
    db = mongoClient.db(MONGODB_DB);

    // Create index for faster lookups

    console.log(`Connected to MongoDB database: ${MONGODB_DB}`);
  } catch (error) {
    console.error("Failed to connect to MongoDB:", error);
    throw error;
  }
}

/**
 * Close MongoDB connection - flushes pending stores first
 */
async function closeMongo(): Promise<void> {
  // Flush all pending debounced stores
  for (const [documentName, { update }] of pendingStores) {
    try {
      await storeDocumentToMongo(documentName, update);
      console.log(`Flushed pending store for: ${documentName}`);
    } catch (error) {
      console.error(`Failed to flush store for ${documentName}:`, error);
    }
  }
  pendingStores.clear();

  if (mongoClient) {
    await mongoClient.close();
    mongoClient = null;
    db = null;
    console.log("MongoDB connection closed");
  }
}

/**
 * Convert MongoDB BSON Binary to Uint8Array
 * Root cause: `new Uint8Array(binary)` on a BSON Binary produces empty array.
 * Use `binary.buffer` (ArrayBuffer) with subarray, or `binary.value()` (Buffer).
 */
function binaryToUint8Array(binary: any): Uint8Array {
  // Method (a): use buffer (ArrayBuffer) with length
  if (binary.buffer && typeof binary.length === 'function') {
    return new Uint8Array(binary.buffer.subarray(0, binary.length()));
  }
  // Method (c): fallback to value() which returns Buffer
  if (typeof binary.value === 'function') {
    const buf = binary.value();
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  // Fallback: try direct conversion (might work for already-converted data)
  return new Uint8Array(binary);
}

/**
 * Load document from MongoDB
 */
async function loadDocumentFromMongo(
  documentName: string,
): Promise<Uint8Array | null> {
  if (!db) return null;

  const doc = await db
    .collection<BoardDocument>(COLLECTION_NAME)
    .findOne({ _id: documentName });
  if (doc && doc.update) {
    return binaryToUint8Array(doc.update);
  }
  return null;
}

/**
 * Store document to MongoDB (debounced)
 */
async function storeDocumentToMongo(
  documentName: string,
  update: Uint8Array,
): Promise<void> {
  if (!db) return;

  await db.collection<BoardDocument>(COLLECTION_NAME).updateOne(
    { _id: documentName },
    {
      $set: {
        update,
        updatedAt: new Date(),
      },
    },
    { upsert: true },
  );
}

/**
 * Debounced store - queues writes to avoid hitting MongoDB on every keystroke
 */
function debouncedStore(documentName: string, update: Uint8Array): void {
  // Clear existing timeout for this document
  const existing = pendingStores.get(documentName);
  if (existing) {
    clearTimeout(existing.timeout);
  }

  // Set new timeout
  const timeout = setTimeout(async () => {
    try {
      await storeDocumentToMongo(documentName, update);
      console.log(`Stored document to MongoDB: ${documentName}`);
    } catch (error) {
      console.error(`Failed to store document ${documentName}:`, error);
    } finally {
      pendingStores.delete(documentName);
    }
  }, STORE_DEBOUNCE_MS);

  pendingStores.set(documentName, { update, timeout });
}

// Track boards with corrupt updates to prevent overwriting
const corruptBoards = new Set<string>();

// Create server instance
const server = new Server({
  port: parseInt(process.env.PORT || "1234", 10),
  // Extensions
  extensions: [new Logger()],
  // Handle document creation/retrieval
  async onLoadDocument(data) {
    const { documentName } = data;
    console.log(`Loading document: ${documentName}`);

    const doc = new Y.Doc();

    // Apply stored update from MongoDB if exists
    const storedUpdate = await loadDocumentFromMongo(documentName);
    if (storedUpdate) {
      // Check if this board is known to be corrupt
      if (corruptBoards.has(documentName)) {
        console.error(`REFUSING connection: Board ${documentName} has a corrupt stored update (${storedUpdate.length} bytes). Connection refused to prevent data loss.`);
        throw new Error(`Board ${documentName} has corrupt data and cannot be loaded`);
      }

      try {
        Y.applyUpdate(doc, storedUpdate);
        console.log(`Applied stored update from MongoDB for: ${documentName}`);
      } catch (error) {
        // Update failed to decode - mark as corrupt and refuse connection
        console.error(`CORRUPT UPDATE: Board ${documentName} (${storedUpdate.length} bytes) failed to decode: ${(error as Error).message}`);
        corruptBoards.add(documentName);
        throw new Error(`Board ${documentName} has corrupt stored data (${storedUpdate.length} bytes): ${(error as Error).message}`);
      }
    } else {
      console.log(`Created new document: ${documentName}`);
    }

    return doc;
  },
  // Handle document save (persistence) - debounced
  async onStoreDocument(data) {
    const { documentName, document } = data;

    // Never overwrite a board marked as corrupt
    if (corruptBoards.has(documentName)) {
      console.error(`BLOCKED STORE: Refusing to overwrite corrupt board ${documentName}`);
      return;
    }

    console.log(`Queueing document store to MongoDB: ${documentName}`);

    // Encode the full document state as an update
    const update = Y.encodeStateAsUpdate(document);
    debouncedStore(documentName, update);
  },
  // Handle connection stats
  async onChange(data) {
    const { documentName } = data;
    console.log(`Document changed: ${documentName}`);
  },
  // Handle connection stats
  async onConnect(data) {
    const { documentName } = data;
    console.log(`Client connected to: ${documentName}`);
  },
  async onDisconnect(data) {
    const { documentName } = data;
    console.log(`Client disconnected from: ${documentName}`);
  },
});

// Handle graceful shutdown
process.on("SIGINT", async () => {
  console.log("\nShutting down server...");
  server.destroy();
  httpServer.close();
  await closeMongo();
  process.exit(0);
});

process.on("SIGTERM", async () => {
  console.log("\nShutting down server...");
  server.destroy();
  httpServer.close();
  await closeMongo();
  process.exit(0);
});

/**
 * HTTP Server for AI API endpoint
 */
const httpServer = createServer(async (req: IncomingMessage, res: ServerResponse) => {
  const parsedUrl = parse(req.url || '', true);
  const pathname = parsedUrl.pathname || '';

  // CORS headers
  const allowedOrigins = getAllowedOrigins();
  const origin = req.headers.origin || '';
  const isAllowedOrigin = allowedOrigins.includes(origin) || allowedOrigins.includes('*');

  res.setHeader('Access-Control-Allow-Origin', isAllowedOrigin ? origin : allowedOrigins[0]);
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Allow-Credentials', 'true');

  // Handle preflight
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  // AI Organize endpoint
  if (pathname === '/api/ai/organize' && req.method === 'POST') {
    try {
      // Get client IP
      const ip = req.headers['x-forwarded-for'] as string ||
                 req.socket.remoteAddress ||
                 'unknown';

      // Read request body
      let body = '';
      for await (const chunk of req) {
        body += chunk;
        // Limit body size
        if (body.length > 100_000) { // ~100 KB max
          res.writeHead(413, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: false, error: 'Request body too large' }));
          return;
        }
      }

      if (!body) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, error: 'Empty request body' }));
        return;
      }

      let requestData: unknown;
      try {
        requestData = JSON.parse(body);
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, error: 'Invalid JSON' }));
        return;
      }

      const result = await organizeWithAI((requestData as { notes: Array<{ id: string; type: string; text: string; x: number; y: number }> }).notes, ip);

      res.writeHead(result.success ? 200 : 400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(result));
    } catch (error) {
      console.error('AI organize error:', error);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        success: false,
        error: 'Internal server error. Please try again.'
      }));
    }
    return;
  }

  // Health check
  if (pathname === '/health' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok' }));
    return;
  }

  // Not found
  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: 'Not found' }));
});

// Connect to MongoDB and start servers
async function startServer() {
  try {
    await connectMongo();
    console.log("Starting Hocuspocus server on port 1234...");
    server.listen();
    console.log("Hocuspocus server is running on ws://localhost:1234");

    // Start HTTP server on same port (Hocuspocus handles upgrade)
    const PORT = parseInt(process.env.PORT || "1234", 10);
    httpServer.listen(PORT, () => {
      console.log(`HTTP API server is running on http://localhost:${PORT}`);
      console.log(`AI endpoint: POST http://localhost:${PORT}/api/ai/organize`);
    });
  } catch (error) {
    console.error("Failed to start server:", error);
    process.exit(1);
  }
}

startServer();
