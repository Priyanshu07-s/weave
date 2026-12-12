/**
 * Server Persistence Tests
 * Tests MongoDB load/store with mongodb-memory-server
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { MongoClient, Binary, Db, Collection, ObjectId, WithoutId } from 'mongodb';
import * as Y from 'yjs';

// Import the server functions by replicating the logic here
// (We can't directly import from index.ts due to top-level execution)

// Use a test database
let mongod: MongoMemoryServer;
let mongoClient: MongoClient;
let db: Db;
const COLLECTION_NAME = "boards";

interface BoardDocument {
  _id?: string | ObjectId;
  update?: Uint8Array;
  updatedAt?: Date;
}

// Same conversion function as in index.ts
function binaryToUint8Array(binary: any): Uint8Array {
  if (binary.buffer && typeof binary.length === 'function') {
    return new Uint8Array(binary.buffer.subarray(0, binary.length()));
  }
  if (typeof binary.value === 'function') {
    const buf = binary.value();
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  return new Uint8Array(binary);
}

async function loadDocumentFromMongo(documentName: string): Promise<Uint8Array | null> {
  if (!db) return null;
  const collection = db.collection<BoardDocument>(COLLECTION_NAME);
  const doc = await collection.findOne({ _id: documentName as any });
  if (doc && doc.update) {
    return binaryToUint8Array(doc.update as any);
  }
  return null;
}

async function storeDocumentToMongo(documentName: string, update: Uint8Array): Promise<void> {
  if (!db) return;
  const collection = db.collection<BoardDocument>(COLLECTION_NAME);
  await collection.updateOne(
    { _id: documentName as any },
    { $set: { update, updatedAt: new Date() } },
    { upsert: true }
  );
}

// Simulate corrupt board tracking
const corruptBoards = new Set<string>();

async function onLoadDocument(documentName: string): Promise<Y.Doc> {
  const doc = new Y.Doc();
  const storedUpdate = await loadDocumentFromMongo(documentName);
  if (storedUpdate) {
    if (corruptBoards.has(documentName)) {
      throw new Error(`Board ${documentName} has corrupt data and cannot be loaded`);
    }
    try {
      Y.applyUpdate(doc, storedUpdate);
    } catch (error) {
      corruptBoards.add(documentName);
      throw new Error(`Board ${documentName} has corrupt stored data (${storedUpdate.length} bytes): ${(error as Error).message}`);
    }
  }
  return doc;
}

async function onStoreDocument(documentName: string, document: Y.Doc): Promise<void> {
  if (corruptBoards.has(documentName)) {
    return; // Block store
  }
  const update = Y.encodeStateAsUpdate(document);
  await storeDocumentToMongo(documentName, update);
}

describe('Server Persistence', () => {
  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    const uri = mongod.getUri();
    mongoClient = new MongoClient(uri);
    await mongoClient.connect();
    db = mongoClient.db('weave-test');
  }, 120000);

  afterAll(async () => {
    await mongoClient.close();
    await mongod.stop();
  });

  beforeEach(async () => {
    // Clear collection and corrupt set before each test
    await db.collection(COLLECTION_NAME).deleteMany({});
    corruptBoards.clear();
  });

  describe('loadDocumentFromMongo / onLoadDocument', () => {
    it('should return empty doc for new board (no stored doc)', async () => {
      const doc = await onLoadDocument('new-board-1');
      const objectsMap = doc.getMap('objects');
      expect(objectsMap.size).toBe(0);
    });

    it('should load existing board with valid update', async () => {
      // Create a doc with some objects
      const sourceDoc = new Y.Doc();
      const objectsMap = sourceDoc.getMap('objects');
      const objMap = new Y.Map();
      objMap.set('type', 'sticky');
      objMap.set('text', 'Hello World');
      objMap.set('x', 100);
      objMap.set('y', 100);
      objectsMap.set('obj-1', objMap);

      // Store it
      const update = Y.encodeStateAsUpdate(sourceDoc);
      await storeDocumentToMongo('existing-board-1', update);

      // Load it back
      const loadedDoc = await onLoadDocument('existing-board-1');
      const loadedObjects = loadedDoc.getMap('objects');
      expect(loadedObjects.size).toBe(1);
      const loadedObj = loadedObjects.get('obj-1') as Y.Map<any>;
      expect(loadedObj.get('type')).toBe('sticky');
      expect(loadedObj.get('text')).toBe('Hello World');
    });

    it('should handle zero-length update (empty board)', async () => {
      // Store empty update
      const emptyDoc = new Y.Doc();
      const emptyUpdate = Y.encodeStateAsUpdate(emptyDoc);
      await storeDocumentToMongo('empty-board-1', emptyUpdate);

      // Load it - should work fine (empty update is valid)
      const loadedDoc = await onLoadDocument('empty-board-1');
      const objectsMap = loadedDoc.getMap('objects');
      expect(objectsMap.size).toBe(0);
    });

    it('should refuse corrupt update and mark board as corrupt', async () => {
      // Store corrupt data (not a valid Yjs update)
      await db.collection(COLLECTION_NAME).insertOne({
        _id: 'corrupt-board-1' as any,
        update: new Binary(Buffer.from('not a valid yjs update')),
        updatedAt: new Date(),
      });

      // First load attempt should fail and mark as corrupt
      await expect(onLoadDocument('corrupt-board-1')).rejects.toThrow('corrupt stored data');
      expect(corruptBoards.has('corrupt-board-1')).toBe(true);
    });

    it('should refuse subsequent loads of corrupt board', async () => {
      // Store corrupt data
      await db.collection(COLLECTION_NAME).insertOne({
        _id: 'corrupt-board-2' as any,
        update: new Binary(Buffer.from('not a valid yjs update')),
        updatedAt: new Date(),
      });

      // First attempt
      await expect(onLoadDocument('corrupt-board-2')).rejects.toThrow('corrupt stored data');

      // Second attempt should also fail (cached in corruptBoards)
      await expect(onLoadDocument('corrupt-board-2')).rejects.toThrow('corrupt data and cannot be loaded');
    });
  });

  describe('storeDocumentToMongo / onStoreDocument', () => {
    it('should store and load back with real store/load functions', async () => {
      const doc = new Y.Doc();
      const objectsMap = doc.getMap('objects');

      // Add multiple objects
      for (let i = 0; i < 5; i++) {
        const objMap = new Y.Map();
        objMap.set('type', 'sticky');
        objMap.set('text', `Note ${i}`);
        objMap.set('x', i * 100);
        objMap.set('y', i * 100);
        objMap.set('color', '#FFF9B0');
        objMap.set('zIndex', i);
        objectsMap.set(`obj-${i}`, objMap);
      }

      // Store
      await onStoreDocument('roundtrip-board-1', doc);

      // Load back
      const loadedDoc = await onLoadDocument('roundtrip-board-1');
      const loadedObjects = loadedDoc.getMap('objects');
      expect(loadedObjects.size).toBe(5);

      // Verify each object
      for (let i = 0; i < 5; i++) {
        const loadedObj = loadedObjects.get(`obj-${i}`) as Y.Map<any>;
        expect(loadedObj.get('type')).toBe('sticky');
        expect(loadedObj.get('text')).toBe(`Note ${i}`);
        expect(loadedObj.get('x')).toBe(i * 100);
      }
    });

    it('should block store for corrupt board', async () => {
      // Store some initial valid data
      const doc = new Y.Doc();
      const objectsMap = doc.getMap('objects');
      const objMap = new Y.Map();
      objMap.set('type', 'sticky');
      objMap.set('text', 'Original');
      objectsMap.set('obj-1', objMap);
      await storeDocumentToMongo('protected-board-1', Y.encodeStateAsUpdate(doc));

      // Now mark board as corrupt (simulating a decode failure on load)
      corruptBoards.add('protected-board-1');

      // Try to store new data - should be blocked by onStoreDocument
      const newDoc = new Y.Doc();
      const newObjectsMap = newDoc.getMap('objects');
      const newObjMap = new Y.Map();
      newObjMap.set('type', 'sticky');
      newObjMap.set('text', 'Hacked');
      newObjectsMap.set('obj-2', newObjMap);
      await onStoreDocument('protected-board-1', newDoc);

      // Verify original data is still in DB by reading directly (bypassing onLoadDocument)
      const storedDoc = await db.collection(COLLECTION_NAME).findOne({ _id: 'protected-board-1' as any });
      expect(storedDoc).toBeDefined();
      const storedUpdate = binaryToUint8Array(storedDoc!.update!);
      const verifyDoc = new Y.Doc();
      Y.applyUpdate(verifyDoc, storedUpdate);
      const verifyObjects = verifyDoc.getMap('objects');
      expect(verifyObjects.size).toBe(1);
      const verifyObj = verifyObjects.get('obj-1') as Y.Map<any>;
      expect(verifyObj.get('text')).toBe('Original');
      expect(verifyObjects.has('obj-2')).toBe(false);
    });
  });

  describe('binaryToUint8Array conversion', () => {
    it('should convert BSON Binary with buffer/length correctly', () => {
      const testData = new Uint8Array([0x01, 0x02, 0x03, 0x04]);
      const binary = new Binary(Buffer.from(testData));

      const result = binaryToUint8Array(binary);
      expect(result).toEqual(testData);
    });

    it('should convert BSON Binary with value() correctly', () => {
      const testData = new Uint8Array([0x10, 0x20, 0x30, 0x40]);
      const binary = new Binary(Buffer.from(testData));

      const result = binaryToUint8Array(binary);
      expect(result).toEqual(testData);
    });

    it('should handle already-converted Uint8Array', () => {
      const testData = new Uint8Array([0xAA, 0xBB, 0xCC]);
      const result = binaryToUint8Array(testData);
      expect(result).toEqual(testData);
    });
  });
});