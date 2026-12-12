/**
 * Startup Smoke Test
 * Starts the REAL server (the same startServer function) on a random free port
 * with mocked MongoDB and LLM, then verifies:
 * (a) HocuspocusProvider connects and syncs a doc
 * (b) OPTIONS /api/ai/organize returns 204 with CORS header
 * (c) POST /api/ai/organize with invalid body returns 400 JSON
 * (d) GET /health returns 200
 * Server closes cleanly after test
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { MongoClient, Db } from 'mongodb';
import * as Y from 'yjs';
import { HocuspocusProvider } from '@hocuspocus/provider';
import { WebSocket } from 'ws';

// Set test env BEFORE importing server
process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = 'mongodb://localhost:27017'; // Will be overridden by MongoMemoryServer
process.env.LLM_BASE_URL = 'http://mock-llm:31415/v1';
process.env.LLM_API_KEY = 'test-key';
process.env.LLM_MODEL = 'test-model';
process.env.ALLOWED_ORIGINS = 'http://localhost:5173';
process.env.PORT = '0'; // Let OS assign random free port

// Import server AFTER setting env
import { startServer, httpServer, closeMongo, hocuspocus } from '../index.js';

let mongod: MongoMemoryServer;
let mongoClient: MongoClient;
let db: Db;
let baseUrl: string;
let wsUrl: string;

describe('Startup Smoke Test', () => {
  beforeAll(async () => {
    // Start in-memory MongoDB
    mongod = await MongoMemoryServer.create();
    const uri = mongod.getUri();
    process.env.MONGODB_URI = uri;

    mongoClient = new MongoClient(uri);
    await mongoClient.connect();
    db = mongoClient.db('weave-test');

    // Start the REAL server on random port
    await startServer();

    // Get the actual port from the listening server
    const address = httpServer.address();
    if (address && typeof address === 'object') {
      const port = address.port;
      baseUrl = `http://localhost:${port}`;
      wsUrl = `ws://localhost:${port}/websocket`;
    } else {
      throw new Error('Server not listening on a port');
    }

    console.log(`Server started on ${baseUrl}`);
  }, 120000);

  afterAll(async () => {
    // Clean shutdown
    hocuspocus.closeConnections();
    await hocuspocus.hooks("onDestroy", { instance: hocuspocus });
    httpServer.close();
    await closeMongo();

    if (mongoClient) await mongoClient.close();
    if (mongod) await mongod.stop();
  }, 10000);

  it('(a) HocuspocusProvider connects and syncs a doc', async () => {
    const docName = `smoke-test-${Date.now()}`;
    const clientDoc = new Y.Doc();

    // Add some data to the doc
    const objectsMap = clientDoc.getMap('objects');
    const objMap = new Y.Map();
    objMap.set('type', 'sticky');
    objMap.set('text', 'Smoke Test Note');
    objMap.set('x', 100);
    objMap.set('y', 100);
    objectsMap.set('obj-1', objMap);

    // Create provider - this tests WebSocket upgrade and Hocuspocus connection
    const provider = new HocuspocusProvider({
      url: wsUrl,
      name: docName,
      document: clientDoc,
    });

    // Add debug logging
    provider.on('status', (data: any) => {
      console.log(`[TEST] Provider status: ${data.status}`);
    });
    provider.on('connect', () => {
      console.log('[TEST] Provider connected');
    });
    provider.on('error', (err: Error) => {
      console.log(`[TEST] Provider error: ${err.message}`);
    });
    provider.on('synced', (data: any) => {
      console.log(`[TEST] Provider synced: ${data.state}`);
    });

    // Wait for connection and sync
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Connection timeout')), 10000);

      provider.on('synced', () => {
        clearTimeout(timeout);
        resolve();
      });

      provider.on('error', (err: Error) => {
        clearTimeout(timeout);
        reject(err);
      });
    });

    // Verify the document was synced (has the data we put in)
    expect(clientDoc.getMap('objects').size).toBe(1);
    const syncedObj = clientDoc.getMap('objects').get('obj-1') as Y.Map<any>;
    expect(syncedObj.get('text')).toBe('Smoke Test Note');

    // Clean up
    provider.destroy();
  });

  it('(b) OPTIONS /api/ai/organize returns 204 with CORS header', async () => {
    const response = await fetch(`${baseUrl}/api/ai/organize`, {
      method: 'OPTIONS',
      headers: {
        'Origin': 'http://localhost:5173',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'Content-Type',
      },
    });

    expect(response.status).toBe(204);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:5173');
    expect(response.headers.get('Access-Control-Allow-Methods')).toContain('POST');
    expect(response.headers.get('Access-Control-Allow-Headers')).toContain('Content-Type');
  });

  it('(c) POST /api/ai/organize with invalid body returns 400 JSON', async () => {
    // Test with empty body
    const response1 = await fetch(`${baseUrl}/api/ai/organize`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Origin': 'http://localhost:5173',
      },
      body: '',
    });

    expect(response1.status).toBe(400);
    const data1 = await response1.json() as { success: boolean; error?: string };
    expect(data1.success).toBe(false);
    expect(data1.error).toBeDefined();

    // Test with invalid JSON
    const response2 = await fetch(`${baseUrl}/api/ai/organize`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Origin': 'http://localhost:5173',
      },
      body: 'not valid json',
    });

    expect(response2.status).toBe(400);
    const data2 = await response2.json() as { success: boolean; error?: string };
    expect(data2.success).toBe(false);
    expect(data2.error).toBeDefined();

    // Test with invalid schema (only 1 note)
    const response3 = await fetch(`${baseUrl}/api/ai/organize`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Origin': 'http://localhost:5173',
      },
      body: JSON.stringify({
        notes: [
          { id: '1', type: 'sticky', text: 'Only one note', x: 100, y: 100 },
        ],
      }),
    });

    expect(response3.status).toBe(400);
    const data3 = await response3.json() as { success: boolean; error?: string };
    expect(data3.success).toBe(false);
    expect(data3.error).toBeDefined();
  });

  it('(d) GET /health returns 200', async () => {
    const response = await fetch(`${baseUrl}/health`, {
      method: 'GET',
    });

    expect(response.status).toBe(200);
    const data = await response.json() as { status: string };
    expect(data.status).toBe('ok');
  });
});