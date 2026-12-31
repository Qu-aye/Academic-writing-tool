import { Readable } from 'node:stream';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import express, { type Request } from 'express';
import mongoose from 'mongoose';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../services/pdfStorage.js', () => ({
  storePdf: vi.fn(),
  openPdfStream: vi.fn(),
  readStoredPdf: vi.fn(),
  deleteStoredPdf: vi.fn(),
}));

vi.mock('../models/PdfFile.js', () => ({
  PdfFileModel: {
    create: vi.fn(),
    find: vi.fn(),
    findOne: vi.fn(),
    findOneAndUpdate: vi.fn(),
    findOneAndDelete: vi.fn(),
  },
}));

import { PdfFileModel } from '../models/PdfFile.js';
import { libraryRouter, defaultTitle } from '../routes/library.js';
import {
  deleteStoredPdf,
  openPdfStream,
  readStoredPdf,
  storePdf,
} from '../services/pdfStorage.js';
import { buildTestPdf } from './helpers/pdfFixture.js';

const model = PdfFileModel as unknown as {
  create: ReturnType<typeof vi.fn>;
  find: ReturnType<typeof vi.fn>;
  findOne: ReturnType<typeof vi.fn>;
  findOneAndUpdate: ReturnType<typeof vi.fn>;
  findOneAndDelete: ReturnType<typeof vi.fn>;
};

const storage = {
  storePdf: vi.mocked(storePdf),
  openPdfStream: vi.mocked(openPdfStream),
  readStoredPdf: vi.mocked(readStoredPdf),
  deleteStoredPdf: vi.mocked(deleteStoredPdf),
};

const PDF_BYTES = Buffer.from('%PDF-1.4 test bytes');

function makeRecord(overrides: Record<string, unknown> = {}) {
  return {
    _id: new mongoose.Types.ObjectId(),
    ownerId: 'user-1',
    title: 'Adaptation and Evidence',
    fileName: 'paper.pdf',
    sizeBytes: PDF_BYTES.length,
    pageCount: 3,
    storageFileId: new mongoose.Types.ObjectId(),
    ...overrides,
  };
}

async function withServer(run: (baseUrl: string) => Promise<void>, uid = 'user-1') {
  const app = express();
  app.use(express.json());
  app.use((request, _response, next) => {
    (request as Request & { auth?: { uid: string } }).auth = { uid };
    next();
  });
  app.use('/api/library', libraryRouter);

  const server = await new Promise<Server>((resolve) => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });

  try {
    const { port } = server.address() as AddressInfo;
    await run(`http://127.0.0.1:${port}/api/library`);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
}

function uploadForm(bytes: Buffer, fileName = 'paper.pdf') {
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: 'application/pdf' }), fileName);
  return form;
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('PDF library', () => {
  it('derives a readable default title from the file name', () => {
    expect(defaultTitle('climate_adaptation_study.pdf')).toBe('climate adaptation study');
    expect(defaultTitle('.pdf')).toBe('Untitled PDF');
  });

  it('rejects an upload without a file', async () => {
    await withServer(async (baseUrl) => {
      const response = await fetch(baseUrl, { method: 'POST', body: new FormData() });

      expect(response.status).toBe(400);
      expect((await response.json()).error).toContain('choose a PDF file');
      expect(model.create).not.toHaveBeenCalled();
    });
  });

  it('rejects a file that is not named as a PDF', async () => {
    await withServer(async (baseUrl) => {
      const response = await fetch(baseUrl, {
        method: 'POST',
        body: uploadForm(PDF_BYTES, 'notes.txt'),
      });

      expect(response.status).toBe(400);
      expect((await response.json()).error).toBe('Only PDF files are supported.');
    });
  });

  it('rejects a renamed file that has no PDF signature', async () => {
    await withServer(async (baseUrl) => {
      const response = await fetch(baseUrl, {
        method: 'POST',
        body: uploadForm(Buffer.from('MZ executable'), 'paper.pdf'),
      });

      expect(response.status).toBe(400);
      expect((await response.json()).error).toBe('This file is not a valid PDF.');
      expect(storage.storePdf).not.toHaveBeenCalled();
    });
  });

  it('stores the bytes and saves the record for the signed-in user', async () => {
    const storageFileId = new mongoose.Types.ObjectId();
    const record = makeRecord({ storageFileId });
    storage.storePdf.mockResolvedValue(storageFileId);
    model.create.mockResolvedValue(record);

    await withServer(async (baseUrl) => {
      const response = await fetch(baseUrl, {
        method: 'POST',
        body: uploadForm(PDF_BYTES, 'climate_adaptation_study.pdf'),
      });

      expect(response.status).toBe(201);
      const body = await response.json();
      expect(body.file._id).toBe(String(record._id));
      expect(body.file.extractedText).toBeUndefined();
      expect(body.file.storageFileId).toBeUndefined();
      expect(storage.storePdf).toHaveBeenCalledWith(PDF_BYTES, 'climate_adaptation_study.pdf');
      expect(model.create).toHaveBeenCalledWith(
        expect.objectContaining({
          ownerId: 'user-1',
          title: 'climate adaptation study',
          fileName: 'climate_adaptation_study.pdf',
          sizeBytes: PDF_BYTES.length,
          storageFileId,
          extractedText: '',
          textStatus: 'failed',
          textTruncated: false,
        }),
      );
    });
  });

  it('extracts and saves the PDF text on upload', async () => {
    const pdfBytes = buildTestPdf('Climate adaptation evidence');
    const storageFileId = new mongoose.Types.ObjectId();
    const record = makeRecord({ sizeBytes: pdfBytes.length });
    storage.storePdf.mockResolvedValue(storageFileId);
    model.create.mockResolvedValue(record);

    await withServer(async (baseUrl) => {
      const response = await fetch(baseUrl, {
        method: 'POST',
        body: uploadForm(pdfBytes),
      });

      expect(response.status).toBe(201);
      expect(model.create).toHaveBeenCalledWith(
        expect.objectContaining({
          pageCount: 1,
          textStatus: 'ready',
          textTruncated: false,
          extractedText: expect.stringContaining('Climate adaptation evidence'),
        }),
      );
    });
  });

  it('removes stored bytes when the record cannot be saved', async () => {
    const storageFileId = new mongoose.Types.ObjectId();
    storage.storePdf.mockResolvedValue(storageFileId);
    model.create.mockRejectedValue(new Error('write failed'));

    await withServer(async (baseUrl) => {
      const response = await fetch(baseUrl, {
        method: 'POST',
        body: uploadForm(PDF_BYTES),
      });

      expect(response.status).toBe(500);
      expect(storage.deleteStoredPdf).toHaveBeenCalledWith(storageFileId);
    });
  });

  it('lists only the files of the signed-in user', async () => {
    const record = makeRecord();
    const limit = vi.fn().mockResolvedValue([record]);
    const sort = vi.fn().mockReturnValue({ limit });
    model.find.mockReturnValue({ sort });

    await withServer(async (baseUrl) => {
      const response = await fetch(baseUrl);

      expect(response.status).toBe(200);
      expect((await response.json()).files).toHaveLength(1);
      expect(model.find).toHaveBeenCalledWith(
        { ownerId: 'user-1' },
        { extractedText: 0, storageFileId: 0 },
      );
      expect(sort).toHaveBeenCalledWith({ createdAt: -1 });
    });
  });

  it('returns saved text without reading the stored file again', async () => {
    const record = makeRecord({
      extractedText: 'Saved text',
      textStatus: 'ready',
      textTruncated: false,
    });
    model.findOne.mockResolvedValue(record);

    await withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/${String(record._id)}/text`);

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        text: 'Saved text',
        pageCount: 3,
        status: 'ready',
        truncated: false,
      });
      expect(storage.readStoredPdf).not.toHaveBeenCalled();
    });
  });

  it('returns a saved failed parse without reading the stored file again', async () => {
    const record = makeRecord({
      extractedText: '',
      textStatus: 'failed',
      textTruncated: false,
    });
    model.findOne.mockResolvedValue(record);

    await withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/${String(record._id)}/text`);

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        text: '',
        pageCount: 3,
        status: 'failed',
        truncated: false,
      });
      expect(storage.readStoredPdf).not.toHaveBeenCalled();
    });
  });

  it('extracts text on demand for a file saved before extraction existed', async () => {
    const record = makeRecord({ textStatus: undefined, extractedText: undefined });
    model.findOne.mockResolvedValue(record);
    model.findOneAndUpdate.mockResolvedValue({ ...record, textStatus: 'ready' });
    storage.readStoredPdf.mockResolvedValue(buildTestPdf('Older file text'));

    await withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/${String(record._id)}/text`);
      const body = await response.json();

      expect(response.status).toBe(200);
      expect(body.status).toBe('ready');
      expect(body.pageCount).toBe(1);
      expect(body.text).toContain('Older file text');
      expect(storage.readStoredPdf).toHaveBeenCalledWith(record.storageFileId);
      expect(model.findOneAndUpdate.mock.calls[0][0]).toEqual({
        _id: record._id,
        ownerId: 'user-1',
      });
      const update = model.findOneAndUpdate.mock.calls[0][1] as {
        $set: Record<string, unknown>;
      };
      expect(update.$set).toMatchObject({ textStatus: 'ready', pageCount: 1 });
      expect(String(update.$set.extractedText)).toContain('Older file text');
      expect(model.findOneAndUpdate.mock.calls[0][2]).toEqual({ returnDocument: 'after' });
    });
  });

  it('returns 404 for text that belongs to another user', async () => {
    model.findOne.mockResolvedValue(null);

    await withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/${new mongoose.Types.ObjectId().toString()}/text`);

      expect(response.status).toBe(404);
      expect(storage.readStoredPdf).not.toHaveBeenCalled();
    });
  });

  it('streams the PDF to its owner', async () => {
    const record = makeRecord();
    model.findOne.mockResolvedValue(record);
    storage.openPdfStream.mockReturnValue(Readable.from([PDF_BYTES]));

    await withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/${String(record._id)}/file`);

      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toBe('application/pdf');
      expect(response.headers.get('content-disposition')).toContain('inline');
      expect(response.headers.get('cache-control')).toBe('private, no-store');
      expect(Buffer.from(await response.arrayBuffer()).equals(PDF_BYTES)).toBe(true);
      expect(model.findOne).toHaveBeenCalledWith(
        { _id: String(record._id), ownerId: 'user-1' },
        { extractedText: 0 },
      );
    });
  });

  it('returns 404 when another user asks for the file', async () => {
    const record = makeRecord({ ownerId: 'user-2' });
    model.findOne.mockResolvedValue(null);

    await withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/${String(record._id)}/file`);

      expect(response.status).toBe(404);
      expect(storage.openPdfStream).not.toHaveBeenCalled();
    });
  });

  it('rejects a malformed file identifier', async () => {
    await withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/not-an-id/file`);

      expect(response.status).toBe(400);
      expect(model.findOne).not.toHaveBeenCalled();
    });
  });

  it('renames a file the user owns and rejects an empty title', async () => {
    const record = makeRecord({ title: 'New title' });
    model.findOneAndUpdate.mockResolvedValue(record);

    await withServer(async (baseUrl) => {
      const empty = await fetch(`${baseUrl}/${String(record._id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: '   ' }),
      });
      expect(empty.status).toBe(400);
      expect(model.findOneAndUpdate).not.toHaveBeenCalled();

      const response = await fetch(`${baseUrl}/${String(record._id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'New title' }),
      });

      expect(response.status).toBe(200);
      expect((await response.json()).file.title).toBe('New title');
      expect(model.findOneAndUpdate).toHaveBeenCalledWith(
        { _id: String(record._id), ownerId: 'user-1' },
        { $set: { title: 'New title' } },
        { returnDocument: 'after' },
      );
    });
  });

  it('returns 404 when renaming a file the user does not own', async () => {
    model.findOneAndUpdate.mockResolvedValue(null);

    await withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/${new mongoose.Types.ObjectId().toString()}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'Hijack' }),
      });

      expect(response.status).toBe(404);
    });
  });

  it('deletes the record and the stored bytes for the owner', async () => {
    const record = makeRecord();
    model.findOneAndDelete.mockResolvedValue(record);
    storage.deleteStoredPdf.mockResolvedValue(undefined);

    await withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/${String(record._id)}`, { method: 'DELETE' });

      expect(response.status).toBe(204);
      expect(model.findOneAndDelete).toHaveBeenCalledWith({
        _id: String(record._id),
        ownerId: 'user-1',
      });
      expect(storage.deleteStoredPdf).toHaveBeenCalledWith(record.storageFileId);
    });
  });

  it('does not delete the stored bytes when the user does not own the file', async () => {
    model.findOneAndDelete.mockResolvedValue(null);

    await withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/${new mongoose.Types.ObjectId().toString()}`, {
        method: 'DELETE',
      });

      expect(response.status).toBe(404);
      expect(storage.deleteStoredPdf).not.toHaveBeenCalled();
    });
  });
});
