/**
 * Hocuspocus WebSocket Server
 * Provides real-time collaboration using Yjs
 * MongoDB persistence for document storage
 */

import { Server } from "@hocuspocus/server";
import { Logger } from "@hocuspocus/extension-logger";
import * as Y from "yjs";
import { MongoClient, Db } from "mongodb";
import "dotenv/config";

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
  await closeMongo();
  process.exit(0);
});

process.on("SIGTERM", async () => {
  console.log("\nShutting down server...");
  server.destroy();
  await closeMongo();
  process.exit(0);
});

// Connect to MongoDB and start server
async function startServer() {
  try {
    await connectMongo();
    console.log("Starting Hocuspocus server on port 1234...");
    server.listen();
    console.log("Hocuspocus server is running on ws://localhost:1234");
  } catch (error) {
    console.error("Failed to start server:", error);
    process.exit(1);
  }
}

startServer();
