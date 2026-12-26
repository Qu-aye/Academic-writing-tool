import { Router } from 'express';
import mongoose from 'mongoose';
import multer from 'multer';
import { z } from 'zod';
import { getAuth } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { DocumentModel } from '../models/Document.js';
import { WorkspaceModel, type WorkspaceRole } from '../models/Workspace.js';
import { sanitizeHtml } from '../services/htmlSanitizer.js';
import { getUploadLimiter, getWriteLimiter } from '../middleware/rateLimits.js';
import { parseUploadedDocument } from '../services/documentParsing.js';
import { citationsSchema, describeCitationIssue } from '../schemas/citations.js';

const MAX_BODY_HTML_LENGTH = 2_000_000;
const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 100;
const MAX_PAGE_NUMBER = 100_000;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 20 * 1024 * 1024,
  },
});

export const documentsRouter = Router();

const objectIdSchema = z.string().regex(/^[a-f0-9]{24}$/i, 'Invalid identifier.');

const citationStyleSchema = z.enum(['harvard-ctr', 'apa', 'mla', 'vancouver']);

const documentStateSchema = z.object({
  title: z.string().trim().min(1).max(200),
  bodyHtml: z.string().min(1).max(MAX_BODY_HTML_LENGTH),
  citationStyle: citationStyleSchema.default('harvard-ctr'),
  citations: citationsSchema.default([]),
  workspaceId: z.string().trim().min(1).max(128).optional(),
  expectedVersion: z.number().int().min(0).optional(),
});

function invalidDocumentBody(error: z.ZodError, fallback: string) {
  return describeCitationIssue(error) ?? { error: fallback };
}

function canWrite(role: WorkspaceRole) {
  return role === 'owner' || role === 'editor';
}

async function getWorkspaceRole(workspaceId: string, userId: string) {
  const workspace = await WorkspaceModel.findOne({
    workspaceId,
    'members.userId': userId,
  });
  const member = workspace?.members.find((entry) => entry.userId === userId);

  return member?.role as WorkspaceRole | undefined;
}

async function getAccessibleWorkspaceIds(userId: string) {
  const workspaces = await WorkspaceModel.find({ 'members.userId': userId }).select('workspaceId');
  return workspaces.map((workspace) => workspace.workspaceId);
}

export function parsePagination(pageValue: unknown, limitValue: unknown) {
  const rawPage = Math.trunc(Number(pageValue));
  const rawLimit = Math.trunc(Number(limitValue));
  const page = Math.min(
    MAX_PAGE_NUMBER,
    Math.max(1, Number.isFinite(rawPage) ? rawPage : 1),
  );
  const limit = Math.min(
    MAX_PAGE_SIZE,
    Math.max(1, Number.isFinite(rawLimit) ? rawLimit : DEFAULT_PAGE_SIZE),
  );
  return { page, limit };
}

documentsRouter.post(
  '/parse',
  getUploadLimiter(),
  upload.single('document'),
  asyncHandler(async (request, response) => {
    const file = request.file;

    if (!file) {
      response.status(400).json({ error: 'Please upload a document file.' });
      return;
    }

    try {
      const parsed = await parseUploadedDocument({
        originalname: file.originalname,
        mimetype: file.mimetype,
        buffer: file.buffer,
      });

      response.json({
        fileName: file.originalname,
        fileType: parsed.format,
        html: parsed.html,
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unable to parse the uploaded document.';

      response.status(400).json({ error: message });
    }
  }),
);

documentsRouter.post(
  '/',
  getWriteLimiter(),
  asyncHandler(async (request, response) => {
    const auth = getAuth(request);
    const parsed = documentStateSchema.safeParse(request.body);

    if (!parsed.success) {
      response
        .status(400)
        .json(invalidDocumentBody(parsed.error, 'Please provide a valid document payload.'));
      return;
    }

    if (parsed.data.workspaceId) {
      const role = await getWorkspaceRole(parsed.data.workspaceId, auth.uid);

      if (!role || !canWrite(role)) {
        response.status(403).json({ error: 'You cannot save documents in this workspace.' });
        return;
      }
    }

    const document = await DocumentModel.create({
      ownerId: auth.uid,
      workspaceId: parsed.data.workspaceId,
      title: parsed.data.title,
      bodyHtml: sanitizeHtml(parsed.data.bodyHtml),
      citationStyle: parsed.data.citationStyle,
      citations: parsed.data.citations,
    });

    response.status(201).json({ document });
  }),
);

documentsRouter.get(
  '/',
  asyncHandler(async (request, response) => {
    const auth = getAuth(request);
    const workspaceId =
      typeof request.query.workspaceId === 'string' ? request.query.workspaceId : undefined;
    const { page, limit } = parsePagination(request.query.page, request.query.limit);
    const accessibleWorkspaceIds = await getAccessibleWorkspaceIds(auth.uid);

    if (workspaceId && !accessibleWorkspaceIds.includes(workspaceId)) {
      response.status(403).json({ error: 'You do not belong to this workspace.' });
      return;
    }

    const filter = workspaceId
      ? { workspaceId }
      : {
          $or: [
            { ownerId: auth.uid, workspaceId: mongoose.trusted({ $exists: false }) },
            { workspaceId: mongoose.trusted({ $in: accessibleWorkspaceIds }) },
          ],
        };

    const documents = await DocumentModel.find(filter)
      .sort({ updatedAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit);

    response.json({ documents, page, limit });
  }),
);

documentsRouter.get(
  '/:documentId',
  asyncHandler(async (request, response) => {
    const auth = getAuth(request);
    const parsedId = objectIdSchema.safeParse(request.params.documentId);

    if (!parsedId.success) {
      response.status(400).json({ error: 'Invalid document identifier.' });
      return;
    }

    const document = await DocumentModel.findById(parsedId.data);

    if (!document) {
      response.status(404).json({ error: 'Document not found.' });
      return;
    }

    const hasAccess =
      document.ownerId === auth.uid ||
      (document.workspaceId && (await getWorkspaceRole(document.workspaceId, auth.uid)));

    if (!hasAccess) {
      response.status(403).json({ error: 'You cannot access this document.' });
      return;
    }

    response.json({ document });
  }),
);

documentsRouter.patch(
  '/:documentId',
  getWriteLimiter(),
  asyncHandler(async (request, response) => {
    const auth = getAuth(request);
    const parsedId = objectIdSchema.safeParse(request.params.documentId);

    if (!parsedId.success) {
      response.status(400).json({ error: 'Invalid document identifier.' });
      return;
    }

    const parsed = documentStateSchema.partial().safeParse(request.body);

    if (!parsed.success) {
      response
        .status(400)
        .json(invalidDocumentBody(parsed.error, 'Please provide a valid document update.'));
      return;
    }

    const document = await DocumentModel.findById(parsedId.data);

    if (!document) {
      response.status(404).json({ error: 'Document not found.' });
      return;
    }

    const role = document.workspaceId
      ? await getWorkspaceRole(document.workspaceId, auth.uid)
      : undefined;
    const canEdit = document.ownerId === auth.uid || (role && canWrite(role));

    if (!canEdit) {
      response.status(403).json({ error: 'You cannot edit this document.' });
      return;
    }

    // Moving a document requires write access to the destination workspace.
    if (parsed.data.workspaceId) {
      const destinationRole = await getWorkspaceRole(parsed.data.workspaceId, auth.uid);

      if (!destinationRole || !canWrite(destinationRole)) {
        response.status(403).json({ error: 'You cannot move documents into this workspace.' });
        return;
      }
    }

    const update: { $set?: Record<string, unknown>; $inc: { version: number } } = {
      $inc: { version: 1 },
    };
    const setFields: Record<string, unknown> = {};

    if (parsed.data.title !== undefined) {
      setFields.title = parsed.data.title;
    }

    if (parsed.data.bodyHtml !== undefined) {
      setFields.bodyHtml = sanitizeHtml(parsed.data.bodyHtml);
    }

    if (parsed.data.citationStyle !== undefined) {
      setFields.citationStyle = parsed.data.citationStyle;
    }

    if (parsed.data.citations !== undefined) {
      setFields.citations = parsed.data.citations;
    }

    if (parsed.data.workspaceId !== undefined) {
      setFields.workspaceId = parsed.data.workspaceId;
    }

    if (Object.keys(setFields).length > 0) {
      update.$set = setFields;
    }

    const filter: Record<string, unknown> = { _id: parsedId.data };
    if (parsed.data.expectedVersion !== undefined) {
      filter.version = parsed.data.expectedVersion;
    }

    const updated = await DocumentModel.findOneAndUpdate(filter, update, { new: true });

    if (!updated) {
      const existing = await DocumentModel.findById(parsedId.data);

      if (!existing) {
        response.status(404).json({ error: 'Document not found.' });
        return;
      }

      response.status(409).json({
        error: 'This document changed elsewhere.',
        document: existing,
      });
      return;
    }

    response.json({ document: updated });
  }),
);

documentsRouter.delete(
  '/:documentId',
  getWriteLimiter(),
  asyncHandler(async (request, response) => {
    const auth = getAuth(request);
    const parsedId = objectIdSchema.safeParse(request.params.documentId);

    if (!parsedId.success) {
      response.status(400).json({ error: 'Invalid document identifier.' });
      return;
    }

    const document = await DocumentModel.findById(parsedId.data);

    if (!document) {
      response.status(404).json({ error: 'Document not found.' });
      return;
    }

    const role = document.workspaceId
      ? await getWorkspaceRole(document.workspaceId, auth.uid)
      : undefined;
    const canDelete = document.ownerId === auth.uid || role === 'owner';

    if (!canDelete) {
      response.status(403).json({ error: 'You cannot delete this document.' });
      return;
    }

    await document.deleteOne();
    response.status(204).end();
  }),
);
