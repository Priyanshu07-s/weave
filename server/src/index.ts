/**
 * Hocuspocus WebSocket Server
 * Provides real-time collaboration using Yjs
 */

import { Server } from '@hocuspocus/server';
import { Logger } from '@hocuspocus/extension-logger';
import * as Y from 'yjs';

// In-memory document storage: boardId -> Uint8Array (encoded Yjs update)
const documentUpdates = new Map<string, Uint8Array>();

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

    // Apply stored update if exists
    const storedUpdate = documentUpdates.get(documentName);
    if (storedUpdate) {
      Y.applyUpdate(doc, storedUpdate);
      console.log(`Applied stored update for: ${documentName}`);
    } else {
      console.log(`Created new document: ${documentName}`);
    }

    return doc;
  },
  // Handle document save (persistence)
  async onStoreDocument(data) {
    const { documentName, document } = data;
    console.log(`Storing document: ${documentName}`);

    // Encode the full document state as an update
    const update = Y.encodeStateAsUpdate(document);
    documentUpdates.set(documentName, update);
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

console.log('Starting Hocuspocus server on port 1234...');
server.listen();

console.log('Hocuspocus server is running on ws://localhost:1234');