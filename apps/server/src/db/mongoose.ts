import mongoose from 'mongoose';

let connectionPromise: Promise<typeof mongoose> | null = null;

export function connectDatabase() {
  const mongoUri = process.env.MONGODB_URI?.trim();

  if (!mongoUri) {
    throw new Error('MONGODB_URI is required for persistence.');
  }

  if (!connectionPromise) {
    connectionPromise = mongoose
      .connect(mongoUri, {
        dbName: process.env.MONGODB_DB_NAME?.trim() || 'sewornaai',
      })
      .catch((error) => {
        connectionPromise = null;
        console.error('MongoDB connection failed:', error);
        throw error;
      });
  }

  return connectionPromise;
}
