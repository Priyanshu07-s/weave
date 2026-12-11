/**
 * Connection check script for Weave server
 * Verifies MongoDB and LLM API connectivity
 */

import { MongoClient } from 'mongodb';
import 'dotenv/config';

const MONGODB_URI = process.env.MONGODB_URI;
const LLM_BASE_URL = process.env.LLM_BASE_URL;
const LLM_API_KEY = process.env.LLM_API_KEY;
const LLM_MODEL = process.env.LLM_MODEL || 'auto:smart';

async function checkMongoDB(): Promise<boolean> {
  console.log('\n=== MongoDB Connection Check ===');

  if (!MONGODB_URI) {
    console.error('❌ MONGODB_URI not set');
    return false;
  }

  const maskedUri = MONGODB_URI.replace(/\/\/[^:]+:[^@]+@/, '//****:****@');
  console.log(`Connecting to: ${maskedUri}`);

  const client = new MongoClient(MONGODB_URI);

  try {
    await client.connect();
    const db = client.db('weave');
    const collection = db.collection('healthcheck');

    // Write test document
    const testDoc = {
      test: true,
      timestamp: new Date(),
      message: 'Connection health check'
    };

    const insertResult = await collection.insertOne(testDoc);
    console.log(`✅ Write successful: inserted document with _id ${insertResult.insertedId}`);

    // Read back
    const found = await collection.findOne({ _id: insertResult.insertedId });
    if (found) {
      console.log('✅ Read successful: document retrieved');
    } else {
      console.error('❌ Read failed: document not found');
      return false;
    }

    // Delete test document
    await collection.deleteOne({ _id: insertResult.insertedId });
    console.log('✅ Delete successful: test document cleaned up');

    // Verify deletion
    const verifyDeleted = await collection.findOne({ _id: insertResult.insertedId });
    if (!verifyDeleted) {
      console.log('✅ Deletion verified: document no longer exists');
    } else {
      console.error('❌ Deletion verification failed');
      return false;
    }

    console.log('✅ MongoDB connection check PASSED');
    return true;
  } catch (error) {
    console.error('❌ MongoDB connection check FAILED:', error instanceof Error ? error.message : error);
    return false;
  } finally {
    await client.close();
  }
}

async function checkLLM(): Promise<boolean> {
  console.log('\n=== LLM API Connection Check ===');

  if (!LLM_BASE_URL) {
    console.error('❌ LLM_BASE_URL not set');
    return false;
  }

  if (!LLM_API_KEY) {
    console.error('❌ LLM_API_KEY not set');
    return false;
  }

  console.log(`Connecting to: ${LLM_BASE_URL}`);
  console.log(`Model: ${LLM_MODEL}`);

  try {
    const response = await fetch(`${LLM_BASE_URL}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${LLM_API_KEY}`,
      },
      body: JSON.stringify({
        model: LLM_MODEL,
        messages: [
          { role: 'user', content: 'Say OK' }
        ],
        max_tokens: 10,
        temperature: 0,
      }),
    });

    if (response.ok) {
      const data = await response.json();
      const content = data.choices?.[0]?.message?.content || '';
      console.log(`✅ LLM API check PASSED - Response: "${content.trim()}"`);
      return true;
    } else {
      const errorText = await response.text();
      console.error(`❌ LLM API check FAILED - Status: ${response.status}, Response: ${errorText}`);
      return false;
    }
  } catch (error) {
    console.error('❌ LLM API check FAILED:', error instanceof Error ? error.message : error);
    return false;
  }
}

async function main(): Promise<void> {
  console.log('Weave Server - Connection Checks');
  console.log('==================================');

  // Run both checks independently
  const [mongoOk, llmOk] = await Promise.all([
    checkMongoDB(),
    checkLLM(),
  ]);

  console.log('\n=== Summary ===');
  console.log(`MongoDB: ${mongoOk ? 'OK' : 'FAILED'}`);
  console.log(`LLM API: ${llmOk ? 'OK' : 'FAILED'}`);

  if (mongoOk && llmOk) {
    console.log('\n=== All Checks PASSED ===');
    process.exit(0);
  } else {
    console.log('\n=== Some Checks FAILED ===');
    process.exit(1);
  }
}

main().catch((error) => {
  console.error('Unexpected error:', error);
  process.exit(1);
});