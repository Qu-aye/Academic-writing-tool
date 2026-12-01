import { Router } from 'express';
import mongoose from 'mongoose';
import multer from 'multer';
import { z } from 'zod';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { getAuth } from '../middleware/auth.js';
import { DocumentModel } from '../models/Document.js';
import { WorkspaceModel, type WorkspaceRole } from '../models/Workspace.js';
import { parseUploadedDocument } from '../services/documentParsing.js';
import { sanitizeHtmlFragment } from '../services/htmlSanitizer.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 20 * 1024 * 1024,
  },
});

export const documentsRouter = Router();

const MAX_BODY_HTML_LENGTH = 2_000_000;

const documentStateSchema = z.object({
  title: z.string().trim().min(1).max(200),
  bodyHtml: z.string().min(1).max(MAX_BODY_HTML_LENGTH),
  citationStyle: z.enum(['harvard-ctr', 'apa', 'mla', 'vancouver']).default('harvard-ctr'),
  citations: z.array(z.record(z.string(), z.unknown())).max(500).default([]),
  workspaceId: z.string().trim().min(1).optional(),
});

const documentUpdateSchema = documentStateSchema.omit({ workspaceId: true }).partial();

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

documentsRouter.post(
  '/parse',
  upload.single('document'),
  asyncHandler(async (request, response) => {
    const file = request.file;

    if (!file) {
      response.status(400).json({
        error: 'Please upload a document file.',
      });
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

      response.status(400).json({
        error: message,
      });
    }
  }),
);

documentsRouter.post(
  '/',
  asyncHandler(async (request, response) => {
    const auth = getAuth(request);
    const parsed = documentStateSchema.safeParse(request.body);

    if (!parsed.success) {
      response.status(400).json({ error: 'Please provide a valid document payload.' });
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
      bodyHtml: sanitizeHtmlFragment(parsed.data.bodyHtml),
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
    const workspaceId = typeof request.query.workspaceId === 'string' ? request.query.workspaceId : undefined;
    const rawLimit = Number(request.query.limit ?? 50);
    const rawPage = Number(request.query.page ?? 1);
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(1, Math.floor(rawLimit)), 100) : 50;
    const page = Number.isFinite(rawPage) ? Math.max(1, Math.floor(rawPage)) : 1;
    const skip = (page - 1) * limit;

    const accessibleWorkspaceIds = await getAccessibleWorkspaceIds(auth.uid);

    if (workspaceId && !accessibleWorkspaceIds.includes(workspaceId)) {
      response.status(403).json({ error: 'You do not belong to this workspace.' });
      return;
    }

    const query = workspaceId
      ? { workspaceId }
      : {
          $or: [
            { ownerId: auth.uid, workspaceId: { $exists: false } },
            { ownerId: auth.uid, workspaceId: null },
            { workspaceId: { $in: accessibleWorkspaceIds } },
          ],
        };

    const [documents, total] = await Promise.all([
      DocumentModel.find(query).sort({ updatedAt: -1 }).skip(skip).limit(limit),
      DocumentModel.countDocuments(query),
    ]);

    response.json({ documents, total, page, limit });
  }),
);

documentsRouter.get(
  '/:documentId',
  asyncHandler(async (request, response) => {
    if (!mongoose.isValidObjectId(request.params.documentId)) {
      response.status(400).json({ error: 'Invalid document ID.' });
      return;
    }

    const auth = getAuth(request);
    const document = await DocumentModel.findById(request.params.documentId);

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
  asyncHandler(async (request, response) => {
    if (!mongoose.isValidObjectId(request.params.documentId)) {
      response.status(400).json({ error: 'Invalid document ID.' });
      return;
    }

    const auth = getAuth(request);
    const parsed = documentUpdateSchema.safeParse(request.body);

    if (!parsed.success) {
      response.status(400).json({ error: 'Please provide a valid document update.' });
      return;
    }

    const document = await DocumentModel.findById(request.params.documentId);

    if (!document) {
      response.status(404).json({ error: 'Document not found.' });
      return;
    }

    const role = document.workspaceId ? await getWorkspaceRole(document.workspaceId, auth.uid) : undefined;
    const canEdit = document.ownerId === auth.uid || (role && canWrite(role));

    if (!canEdit) {
      response.status(403).json({ error: 'You cannot edit this document.' });
      return;
    }

    const nextUpdates = {
      ...parsed.data,
      ...(parsed.data.bodyHtml !== undefined
        ? { bodyHtml: sanitizeHtmlFragment(parsed.data.bodyHtml) }
        : {}),
    };

    document.set(nextUpdates);
    await document.save();

    response.json({ document });
  }),
);

documentsRouter.delete(
  '/:documentId',
  asyncHandler(async (request, response) => {
    if (!mongoose.isValidObjectId(request.params.documentId)) {
      response.status(400).json({ error: 'Invalid document ID.' });
      return;
    }

    const auth = getAuth(request);
    const document = await DocumentModel.findById(request.params.documentId);

    if (!document) {
      response.status(404).json({ error: 'Document not found.' });
      return;
    }

    const role = document.workspaceId ? await getWorkspaceRole(document.workspaceId, auth.uid) : undefined;
    const canDelete = document.ownerId === auth.uid || role === 'owner';

    if (!canDelete) {
      response.status(403).json({ error: 'You cannot delete this document.' });
      return;
    }

    await document.deleteOne();
    response.status(204).end();
  }),
);
