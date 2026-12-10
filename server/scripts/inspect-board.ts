/**
 * Inspect Board Document
 * Script to debug MongoDB BSON Binary conversion issues
 * Usage: npx tsx scripts/inspect-board.ts <board-id>
 */

import { MongoClient, Binary } from "mongodb";
import * as Y from "yjs";
import "dotenv/config";

const MONGODB_URI = process.env.MONGODB_URI;
const MONGODB_DB = process.env.MONGODB_DB || "weave";
const COLLECTION_NAME = "boards";

if (!MONGODB_URI) {
  console.error("ERROR: MONGODB_URI environment variable is required but not set");
  process.exit(1);
}

const boardId = process.argv[2];
if (!boardId) {
  console.error("Usage: npx tsx scripts/inspect-board.ts <board-id>");
  process.exit(1);
}

async function inspectBoard(boardId: string) {
  const client = new MongoClient(MONGODB_URI!);

  try {
    await client.connect();
    const db = client.db(MONGODB_DB);
    const collection = db.collection(COLLECTION_NAME);

    const doc = await collection.findOne({ _id: boardId });

    if (!doc) {
      console.log(`Board not found: ${boardId}`);
      return;
    }

    console.log(`\n=== Board: ${boardId} ===`);
    console.log(`Document keys: ${Object.keys(doc).join(', ')}`);
    console.log(`_id: ${doc._id}`);
    console.log(`updatedAt: ${doc.updatedAt}`);
    console.log(`update exists: ${!!doc.update}`);

    if (!doc.update) {
      console.log("No update field - empty board");
      return;
    }

    const update = doc.update;
    console.log(`\n--- update field ---`);
    console.log(`Constructor: ${update.constructor.name}`);
    console.log(`typeof: ${typeof update}`);

    // Check for Binary methods
    if (typeof update === 'object' && update !== null) {
      console.log(`Has 'buffer': ${'buffer' in update}`);
      console.log(`Has 'length': ${'length' in update}`);
      console.log(`Has 'subarray': ${typeof update.subarray === 'function'}`);
      console.log(`Has 'value': ${typeof (update as any).value === 'function'}`);

      if ('length' in update) {
        console.log(`length(): ${(update as any).length()}`);
      }
      if ('buffer' in update) {
        console.log(`buffer.byteLength: ${(update as any).buffer?.byteLength}`);
      }
    }

    // Try different conversion methods
    console.log(`\n--- Conversion Attempts ---`);

    const methods = [
      {
        name: "(a) new Uint8Array(update.buffer.subarray(0, update.length()))",
        fn: () => {
          const buf = (update as any).buffer;
          const len = (update as any).length();
          return new Uint8Array(buf.subarray(0, len));
        }
      },
      {
        name: "(b) new Uint8Array(update)",
        fn: () => new Uint8Array(update as any)
      },
      {
        name: "(c) update.value()",
        fn: () => (update as any).value()
      }
    ];

    for (const method of methods) {
      console.log(`\n--- ${method.name} ---`);
      let converted: Uint8Array;

      try {
        converted = method.fn();
        console.log(`Result constructor: ${converted.constructor.name}`);
        console.log(`Byte length: ${converted.length}`);
        console.log(`First 16 bytes: ${Array.from(converted.slice(0, 16)).map(b => b.toString(16).padStart(2, '0')).join(' ')}`);

        // Test Y.applyUpdate
        const testDoc = new Y.Doc();
        try {
          Y.applyUpdate(testDoc, converted);
          const objectsMap = testDoc.getMap('objects');
          console.log(`Y.applyUpdate: SUCCESS`);
          console.log(`Objects count: ${objectsMap.size}`);

          // Show some object types
          if (objectsMap.size > 0) {
            const firstKey = objectsMap.keys().next().value;
            const firstObj = objectsMap.get(firstKey);
            if (firstObj) {
              const type = firstObj.get('type');
              console.log(`First object type: ${type}, id: ${firstKey}`);
            }
          }
        } catch (e) {
          console.log(`Y.applyUpdate: FAILED - ${(e as Error).message}`);
        }
      } catch (e) {
        console.log(`Conversion FAILED: ${(e as Error).message}`);
      }
    }

  } catch (error) {
    console.error("Error:", error);
  } finally {
    await client.close();
  }
}

inspectBoard(boardId).catch(console.error);