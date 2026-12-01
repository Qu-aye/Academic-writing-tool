import mongoose from 'mongoose';

let connectionPromise: Promise<typeof mongoose> | null = null;

export function connectDatabase() {
  const mongoUri = process.env.MONGODB_URI;

  if (!mongoUri) {
    throw new Error('MONGODB_URI is required for persistence.');
  }

  connectionPromise ??= mongoose
    .connect(mongoUri, {
      dbName: process.env.MONGODB_DB_NAME ?? 'sewornaai',
      serverSelectionTimeoutMS: 10_000,
    })
    .catch((error: unknown) => {
      // Allow a later retry instead of caching a rejected promise forever.
      connectionPromise = null;
      const message = error instanceof Error ? error.message : 'unknown error';
      throw new Error(`MongoDB connection failed: ${message}`);
    });

  return connectionPromise;
}
