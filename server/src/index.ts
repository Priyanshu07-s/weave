/**
 * Hocuspocus WebSocket Server
 * Provides real-time collaboration using Yjs
 * MongoDB persistence for document storage
 */

import { Server } from '@hocuspocus/server';
import { Logger } from '@hocuspocus/extension-logger';
import * as Y from 'yjs';
import { MongoClient, Db } from 'mongodb';
import 'dotenv/config';

// MongoDB connection
const MONGODB_URI = process.env.MONGODB_URI;
const MONGODB_DB = process.env.MONGODB_DB || 'weave';
const COLLECTION_NAME = 'boards';

// Validate required environment variables
if (!MONGODB_URI) {
  console.error('ERROR: MONGODB_URI environment variable is required but not set');
  console.error('Please create server/.env with MONGODB_URI=mongodb://...');
  process.exit(1);
}

let mongoClient: MongoClient | null = null;
let db: Db | null = null;

// Debounced persistence
const pendingStores = new Map<string, { update: Uint8Array; timeout: ReturnType<typeof setTimeout> }>();
const STORE_DEBOUNCE_MS = 2000;

/**
 * Connect to MongoDB
 */
async function connectMongo(): Promise<void> {
  try {
    mongoClient = new MongoClient(MONGODB_URI);
    await mongoClient.connect();
    db = mongoClient.db(MONGODB_DB);

    // Create index for faster lookups
    await db.collection(COLLECTION_NAME).createIndex({ _id: 1 }, { unique: true });

    console.log(`Connected to MongoDB: ${MONGODB_URI.replace(/\/\/[^:]+:[^@]+@/, '//****:****@')}/${MONGODB_DB}`);
  } catch (error) {
    console.error('Failed to connect to MongoDB:', error);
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
    console.log('MongoDB connection closed');
  }
}

/**
 * Load document from MongoDB
 */
async function loadDocumentFromMongo(documentName: string): Promise<Uint8Array | null> {
  if (!db) return null;

  const doc = await db.collection(COLLECTION_NAME).findOne({ _id: documentName });
  if (doc && doc.update) {
    return doc.update;
  }
  return null;
}

/**
 * Store document to MongoDB (debounced)
 */
async function storeDocumentToMongo(documentName: string, update: Uint8Array): Promise<void> {
  if (!db) return;

  await db.collection(COLLECTION_NAME).updateOne(
    { _id: documentName },
    {
      $set: {
        update,
        updatedAt: new Date()
      }
    },
    { upsert: true }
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

// Create server instance
const server = new Server({
  port: parseInt(process.env.PORT || '1234', 10),
  // Extensions
  extensions: [
    new Logger(),
  ],
  // Handle document creation/retrieval
  async onLoadDocument(data) {
    const { documentName } = data;
    console.log(`Loading document: ${documentName}`);

    const doc = new Y.Doc();

    // Apply stored update from MongoDB if exists
    const storedUpdate = await loadDocumentFromMongo(documentName);
    if (storedUpdate) {
      Y.applyUpdate(doc, storedUpdate);
      console.log(`Applied stored update from MongoDB for: ${documentName}`);
    } else {
      console.log(`Created new document: ${documentName}`);
    }

    return doc;
  },
  // Handle document save (persistence) - debounced
  async onStoreDocument(data) {
    const { documentName, document } = data;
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
process.on('SIGINT', async () => {
  console.log('\nShutting down server...');
  server.destroy();
  await closeMongo();
  process.exit(0);
});

process.on('SIGTERM', async () => {
  console.log('\nShutting down server...');
  server.destroy();
  await closeMongo();
  process.exit(0);
});

// Connect to MongoDB and start server
async function startServer() {
  try {
    await connectMongo();
    console.log('Starting Hocuspocus server on port 1234...');
    server.listen();
    console.log('Hocuspocus server is running on ws://localhost:1234');
  } catch (error) {
    console.error('Failed to start server:', error);
    process.exit(1);
  }
}

startServer();