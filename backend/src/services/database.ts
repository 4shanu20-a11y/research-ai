import dns from 'dns';
import mongoose from 'mongoose';
import { config, isMongoDBConfigured } from '../config';

let isConnected = false;
let isConnecting = false;

// In-memory fallback storage when MongoDB is not configured
// (preview mode only — clearly labelled, not used for research data)
export const inMemoryStore: {
  conversations: Map<string, any>;
  systemInstructions: Map<string, any>;
  experiments: Map<string, any>;
} = {
  conversations: new Map(),
  systemInstructions: new Map(),
  experiments: new Map(),
};

export type DbMode = 'mongodb' | 'memory';
let dbMode: DbMode = 'memory';

export const getDbMode = (): DbMode => dbMode;
export const getIsConnected = (): boolean => isConnected;

export async function connectDatabase(): Promise<{ success: boolean; mode: DbMode; message: string }> {
  if (!isMongoDBConfigured()) {
    console.warn(
      '⚠️  PREVIEW MODE: MongoDB is not configured. Data is stored in memory only and will be lost when the server restarts.\n' +
      '   Add MONGODB_URI to your .env file to enable persistent storage.'
    );
    dbMode = 'memory';
    return {
      success: true,
      mode: 'memory',
      message: 'Preview mode: MongoDB not configured. Data is stored in memory only and will NOT persist after restart.',
    };
  }

  if (isConnected) {
    return { success: true, mode: 'mongodb', message: 'Already connected to MongoDB.' };
  }

  if (isConnecting) {
    // Wait for existing connection attempt
    await new Promise(r => setTimeout(r, 2000));
    if (isConnected) return { success: true, mode: 'mongodb', message: 'Connected to MongoDB.' };
  }

  isConnecting = true;

  try {
    try {
      dns.setServers(['8.8.8.8', '1.1.1.1']);
    } catch {
      // Fallback to system DNS resolver if restricted
    }
    mongoose.set('strictQuery', true);
    await mongoose.connect(config.mongodb.uri, {
      dbName: config.mongodb.dbName,
      serverSelectionTimeoutMS: process.env.VERCEL ? 4000 : 10000,
      socketTimeoutMS: 45000,
    });

    isConnected = true;
    isConnecting = false;
    dbMode = 'mongodb';

    mongoose.connection.on('disconnected', () => {
      isConnected = false;
      console.error('❌ MongoDB disconnected.');
    });

    mongoose.connection.on('error', (err) => {
      console.error('❌ MongoDB error:', err.message);
    });

    console.log('✅ Connected to MongoDB:', config.mongodb.dbName);
    return { success: true, mode: 'mongodb', message: 'Connected to MongoDB successfully.' };
  } catch (err: any) {
    isConnecting = false;
    isConnected = false;
    const msg = err?.message || 'Unknown error';
    console.error('❌ MongoDB connection failed:', msg);
    // Fall back to memory mode — still report failure clearly
    dbMode = 'memory';
    return {
      success: false,
      mode: 'memory',
      message: `MongoDB connection failed: ${msg}. Running in preview (memory-only) mode.`,
    };
  }
}

export async function disconnectDatabase(): Promise<void> {
  if (isConnected) {
    await mongoose.disconnect();
    isConnected = false;
    dbMode = 'memory';
  }
}

