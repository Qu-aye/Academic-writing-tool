import mongoose from 'mongoose';
import type { Readable } from 'node:stream';

const BUCKET_NAME = 'pdfFiles';

function toObjectId(value: string | mongoose.Types.ObjectId) {
  if (typeof value !== 'string') {
    return value;
  }

  if (!mongoose.Types.ObjectId.isValid(value)) {
    throw new Error('Invalid stored file identifier.');
  }

  return new mongoose.Types.ObjectId(value);
}

function getBucket() {
  const db = mongoose.connection.db;

  if (!db) {
    throw new Error('Database is not connected.');
  }

  return new mongoose.mongo.GridFSBucket(db, { bucketName: BUCKET_NAME });
}

/** Stores the PDF bytes and returns the GridFS file id. */
export function storePdf(buffer: Buffer, fileName: string): Promise<mongoose.Types.ObjectId> {
  const bucket = getBucket();
  const fileId = new mongoose.Types.ObjectId();

  return new Promise((resolve, reject) => {
    const uploadStream = bucket.openUploadStreamWithId(fileId, fileName, {
      metadata: { contentType: 'application/pdf' },
    });

    uploadStream.on('error', reject);
    uploadStream.on('finish', () => resolve(fileId));
    uploadStream.end(buffer);
  });
}

/** Opens a readable stream for the stored PDF bytes. */
export function openPdfStream(storageFileId: string | mongoose.Types.ObjectId): Readable {
  return getBucket().openDownloadStream(toObjectId(storageFileId));
}

/** Reads the whole stored PDF into memory. */
export function readStoredPdf(
  storageFileId: string | mongoose.Types.ObjectId,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const stream = openPdfStream(storageFileId);
    const chunks: Buffer[] = [];

    stream.on('data', (chunk: Buffer | string) => {
      chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
    });
    stream.on('error', reject);
    stream.on('end', () => resolve(Buffer.concat(chunks)));
  });
}

/** Deletes the stored PDF bytes. Missing files are ignored. */
export async function deleteStoredPdf(
  storageFileId: string | mongoose.Types.ObjectId,
): Promise<void> {
  try {
    await getBucket().delete(toObjectId(storageFileId));
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (!/FileNotFound|not found/i.test(message)) {
      throw error;
    }
  }
}
