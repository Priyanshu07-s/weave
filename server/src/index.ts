/**
 * Hocuspocus WebSocket Server
 * Provides real-time collaboration using Yjs
 * MongoDB persistence for document storage
 */

import { Server } from '@hocuspocus/server';
import { Logger } from '@hocuspocus/extension-logger';
import * as Y from 'yjs';
import { MongoClient, Db } from 'mongodb';

// MongoDB connection
const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost:27017';
const MONGODB_DB = process.env.MONGODB_DB || 'weave';
const COLLECTION_NAME = 'documents';

let mongoClient: MongoClient | null = null;
let db: Db | null = null;

/**
 * Connect to MongoDB
 */
async function connectMongo(): Promise<void> {
  try {
    mongoClient = new MongoClient(MONGODB_URI);
    await mongoClient.connect();
    db = mongoClient.db(MONGODB_DB);

    // Create index for faster lookups
    await db.collection(COLLECTION_NAME).createIndex({ documentName: 1 }, { unique: true });

    console.log(`Connected to MongoDB: ${MONGODB_URI}/${MONGODB_DB}`);
  } catch (error) {
    console.error('Failed to connect to MongoDB:', error);
    throw error;
  }
}

/**
 * Close MongoDB connection
 */
async function closeMongo(): Promise<void> {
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

  const doc = await db.collection(COLLECTION_NAME).findOne({ documentName });
  if (doc && doc.update) {
    return doc.update;
  }
  return null;
}

/**
 * Store document to MongoDB
 */
async function storeDocumentToMongo(documentName: string, update: Uint8Array): Promise<void> {
  if (!db) return;

  await db.collection(COLLECTION_NAME).updateOne(
    { documentName },
    {
      $set: {
        documentName,
        update,
        updatedAt: new Date()
      }
    },
    { upsert: true }
  );
}

// Create server instance
const server = new Server({
  port: 1234,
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
  // Handle document save (persistence)
  async onStoreDocument(data) {
    const { documentName, document } = data;
    console.log(`Storing document to MongoDB: ${documentName}`);

    // Encode the full document state as an update
    const update = Y.encodeStateAsUpdate(document);
    await storeDocumentToMongo(documentName, update);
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