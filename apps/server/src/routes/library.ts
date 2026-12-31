import path from 'node:path';
import { Router } from 'express';
import mongoose from 'mongoose';
import multer from 'multer';
import { z } from 'zod';
import { getAuth } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { getUploadLimiter, getWriteLimiter } from '../middleware/rateLimits.js';
import { PdfFileModel } from '../models/PdfFile.js';
import { assertFileSignature } from '../services/documentParsing.js';
import { extractPdfText } from '../services/pdfTextExtraction.js';
import {
  deleteStoredPdf,
  openPdfStream,
  readStoredPdf,
  storePdf,
} from '../services/pdfStorage.js';

const MAX_PDF_BYTES = 20 * 1024 * 1024;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_PDF_BYTES,
  },
});

export const libraryRouter = Router();

const objectIdSchema = z.string().regex(/^[a-f0-9]{24}$/i, 'Invalid identifier.');
const titleSchema = z.string().trim().min(1).max(200);
const renameSchema = z.object({ title: titleSchema });

function decodeFileName(originalName: string) {
  // Multer reads the multipart file name as latin1. Convert it back to UTF-8
  // when possible, then strip any directory part.
  const converted = Buffer.from(originalName, 'latin1').toString('utf8');
  const name = path.basename(converted.includes('\uFFFD') ? originalName : converted);
  return name.slice(0, 255) || 'document.pdf';
}

/** Removes large or internal fields before a record goes to the browser. */
function publicPdfFile(pdfFile: object) {
  const source =
    'toObject' in pdfFile && typeof pdfFile.toObject === 'function'
      ? (pdfFile.toObject() as Record<string, unknown>)
      : (pdfFile as Record<string, unknown>);
  const { extractedText: _extractedText, storageFileId: _storageFileId, ...summary } = source;
  return summary;
}

function defaultTitle(fileName: string) {
  const base = fileName
    .replace(/\.[^.]+$/, '')
    .replace(/[_]+/g, ' ')
    .trim();

  return (base || 'Untitled PDF').slice(0, 200);
}

libraryRouter.post(
  '/',
  getUploadLimiter(),
  upload.single('file'),
  asyncHandler(async (request, response) => {
    const auth = getAuth(request);
    const file = request.file;

    if (!file) {
      response.status(400).json({ error: 'Please choose a PDF file to upload.' });
      return;
    }

    const fileName = decodeFileName(file.originalname);

    if (path.extname(fileName).toLowerCase() !== '.pdf') {
      response.status(400).json({ error: 'Only PDF files are supported.' });
      return;
    }

    try {
      assertFileSignature('.pdf', file.buffer);
    } catch {
      response.status(400).json({ error: 'This file is not a valid PDF.' });
      return;
    }

    const rawTitle = typeof request.body?.title === 'string' ? request.body.title : '';
    const parsedTitle = titleSchema.safeParse(rawTitle);
    const title = parsedTitle.success ? parsedTitle.data : defaultTitle(fileName);
    const extraction = await extractPdfText(file.buffer);
    const storageFileId = await storePdf(file.buffer, fileName);

    try {
      const pdfFile = await PdfFileModel.create({
        ownerId: auth.uid,
        title,
        fileName,
        sizeBytes: file.buffer.length,
        pageCount: extraction.pageCount,
        storageFileId,
        extractedText: extraction.text,
        textStatus: extraction.status,
        textTruncated: extraction.truncated,
      });

      response.status(201).json({ file: publicPdfFile(pdfFile) });
    } catch (error) {
      await deleteStoredPdf(storageFileId).catch(() => undefined);
      throw error;
    }
  }),
);

libraryRouter.get(
  '/',
  asyncHandler(async (request, response) => {
    const auth = getAuth(request);
    const files = await PdfFileModel.find(
      { ownerId: auth.uid },
      { extractedText: 0, storageFileId: 0 },
    )
      .sort({ createdAt: -1 })
      .limit(500);

    response.json({ files: files.map(publicPdfFile) });
  }),
);

libraryRouter.get(
  '/:fileId/text',
  asyncHandler(async (request, response) => {
    const auth = getAuth(request);
    const parsedId = objectIdSchema.safeParse(request.params.fileId);

    if (!parsedId.success) {
      response.status(400).json({ error: 'Invalid file identifier.' });
      return;
    }

    const pdfFile = await PdfFileModel.findOne({
      _id: parsedId.data,
      ownerId: auth.uid,
    });

    if (!pdfFile) {
      response.status(404).json({ error: 'PDF file not found.' });
      return;
    }

    // Files added before text extraction existed are parsed on first request.
    // A saved result, including a failed parse, is final so a bad PDF is not
    // parsed again on every request.
    if (pdfFile.textStatus) {
      response.json({
        text: pdfFile.extractedText ?? '',
        pageCount: pdfFile.pageCount,
        status: pdfFile.textStatus,
        truncated: Boolean(pdfFile.textTruncated),
      });
      return;
    }

    let buffer: Buffer;

    try {
      buffer = await readStoredPdf(pdfFile.storageFileId);
    } catch (error) {
      console.error('Unable to read stored PDF for text extraction', error);
      response.status(404).json({ error: 'The stored PDF file was not found.' });
      return;
    }

    const extraction = await extractPdfText(buffer);
    const updates: Record<string, unknown> = {
      extractedText: extraction.text,
      textStatus: extraction.status,
      textTruncated: extraction.truncated,
    };

    if (extraction.pageCount) {
      updates.pageCount = extraction.pageCount;
    }

    await PdfFileModel.findOneAndUpdate(
      { _id: pdfFile._id, ownerId: auth.uid },
      { $set: updates },
      { returnDocument: 'after' },
    );

    response.json({
      text: extraction.text,
      pageCount: extraction.pageCount ?? pdfFile.pageCount,
      status: extraction.status,
      truncated: extraction.truncated,
    });
  }),
);

libraryRouter.get(
  '/:fileId/file',
  asyncHandler(async (request, response) => {
    const auth = getAuth(request);
    const parsedId = objectIdSchema.safeParse(request.params.fileId);

    if (!parsedId.success) {
      response.status(400).json({ error: 'Invalid file identifier.' });
      return;
    }

    // Only the owner can read the file. Other users get the same 404 as a
    // missing file, so the response does not reveal that the file exists.
    const pdfFile = await PdfFileModel.findOne(
      { _id: parsedId.data, ownerId: auth.uid },
      { extractedText: 0 },
    );

    if (!pdfFile) {
      response.status(404).json({ error: 'PDF file not found.' });
      return;
    }

    let stream;

    try {
      stream = openPdfStream(pdfFile.storageFileId);
    } catch (error) {
      console.error('Unable to open stored PDF', error);
      response.status(500).json({ error: 'Unable to open this PDF right now.' });
      return;
    }

    stream.on('error', (error) => {
      console.error('Unable to read stored PDF', error);

      if (!response.headersSent) {
        response.status(404).json({ error: 'The stored PDF file was not found.' });
      } else {
        response.destroy();
      }
    });

    response.setHeader('Content-Type', 'application/pdf');
    response.setHeader('Content-Length', String(pdfFile.sizeBytes));
    response.setHeader(
      'Content-Disposition',
      `inline; filename="${encodeURIComponent(pdfFile.fileName)}"`,
    );
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cache-Control', 'private, no-store');
    stream.pipe(response);
  }),
);

libraryRouter.patch(
  '/:fileId',
  getWriteLimiter(),
  asyncHandler(async (request, response) => {
    const auth = getAuth(request);
    const parsedId = objectIdSchema.safeParse(request.params.fileId);

    if (!parsedId.success) {
      response.status(400).json({ error: 'Invalid file identifier.' });
      return;
    }

    const parsed = renameSchema.safeParse(request.body ?? {});

    if (!parsed.success) {
      response.status(400).json({ error: 'Please provide a title of 1 to 200 characters.' });
      return;
    }

    const updated = await PdfFileModel.findOneAndUpdate(
      { _id: parsedId.data, ownerId: auth.uid },
      { $set: { title: parsed.data.title } },
      { returnDocument: 'after' },
    );

    if (!updated) {
      response.status(404).json({ error: 'PDF file not found.' });
      return;
    }

    response.json({ file: publicPdfFile(updated) });
  }),
);

libraryRouter.delete(
  '/:fileId',
  getWriteLimiter(),
  asyncHandler(async (request, response) => {
    const auth = getAuth(request);
    const parsedId = objectIdSchema.safeParse(request.params.fileId);

    if (!parsedId.success) {
      response.status(400).json({ error: 'Invalid file identifier.' });
      return;
    }

    const deleted = await PdfFileModel.findOneAndDelete({
      _id: parsedId.data,
      ownerId: auth.uid,
    });

    if (!deleted) {
      response.status(404).json({ error: 'PDF file not found.' });
      return;
    }

    await deleteStoredPdf(deleted.storageFileId).catch((error) => {
      console.error('Unable to delete stored PDF', error);
    });

    response.status(204).end();
  }),
);

export { defaultTitle };
