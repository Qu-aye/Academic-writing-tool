import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { getAuth } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { getWriteLimiter } from '../middleware/rateLimits.js';
import { UserModel } from '../models/User.js';
import { WorkspaceModel } from '../models/Workspace.js';

const MAX_WORKSPACE_MEMBERS = 50;

const createWorkspaceSchema = z.object({
  name: z.string().trim().min(1).max(120),
});

const memberSchema = z.object({
  userId: z.string().trim().min(1).max(128),
  role: z.enum(['owner', 'editor', 'viewer']),
});

const workspaceIdSchema = z.string().trim().min(1).max(128);

export const workspacesRouter = Router();

workspacesRouter.post(
  '/',
  getWriteLimiter(),
  asyncHandler(async (request, response) => {
    const auth = getAuth(request);
    const parsed = createWorkspaceSchema.safeParse(request.body);

    if (!parsed.success) {
      response.status(400).json({ error: 'Please provide a valid workspace name.' });
      return;
    }

    const workspace = await WorkspaceModel.create({
      workspaceId: randomUUID(),
      name: parsed.data.name,
      ownerId: auth.uid,
      members: [{ userId: auth.uid, role: 'owner' }],
    });

    response.status(201).json({ workspace });
  }),
);

workspacesRouter.get(
  '/',
  asyncHandler(async (request, response) => {
    const auth = getAuth(request);
    const workspaces = await WorkspaceModel.find({ 'members.userId': auth.uid }).sort({
      updatedAt: -1,
    });

    response.json({ workspaces });
  }),
);

workspacesRouter.put(
  '/:workspaceId/members/:userId',
  getWriteLimiter(),
  asyncHandler(async (request, response) => {
    const auth = getAuth(request);
    const parsedWorkspaceId = workspaceIdSchema.safeParse(request.params.workspaceId);

    if (!parsedWorkspaceId.success) {
      response.status(400).json({ error: 'Invalid workspace identifier.' });
      return;
    }

    const parsed = memberSchema.safeParse({
      userId: request.params.userId,
      role: request.body?.role,
    });

    if (!parsed.success) {
      response.status(400).json({ error: 'Please provide a valid member role.' });
      return;
    }

    // The owner stays the owner; demoting yourself would orphan the workspace.
    if (parsed.data.userId === auth.uid && parsed.data.role !== 'owner') {
      response.status(400).json({ error: 'Workspace owners cannot change their own role.' });
      return;
    }

    const workspace = await WorkspaceModel.findOne({
      workspaceId: parsedWorkspaceId.data,
      ownerId: auth.uid,
    });

    if (!workspace) {
      response.status(404).json({ error: 'Workspace not found.' });
      return;
    }

    const existingMember = workspace.members.find(
      (member) => member.userId === parsed.data.userId,
    );

    if (existingMember) {
      if (existingMember.role === 'owner' && parsed.data.role !== 'owner') {
        response.status(400).json({ error: 'The workspace owner cannot be demoted.' });
        return;
      }

      existingMember.role = parsed.data.role;
    } else {
      if (workspace.members.length >= MAX_WORKSPACE_MEMBERS) {
        response.status(400).json({
          error: `Workspaces are limited to ${MAX_WORKSPACE_MEMBERS} members.`,
        });
        return;
      }

      // Only add accounts that exist in this app.
      const targetUser = await UserModel.exists({ firebaseUid: parsed.data.userId });
      if (!targetUser) {
        response.status(404).json({ error: 'User not found.' });
        return;
      }

      workspace.members.push(parsed.data);
    }

    await workspace.save();
    response.json({ workspace });
  }),
);

workspacesRouter.delete(
  '/:workspaceId/members/:userId',
  getWriteLimiter(),
  asyncHandler(async (request, response) => {
    const auth = getAuth(request);
    const parsedWorkspaceId = workspaceIdSchema.safeParse(request.params.workspaceId);

    if (!parsedWorkspaceId.success) {
      response.status(400).json({ error: 'Invalid workspace identifier.' });
      return;
    }

    const workspace = await WorkspaceModel.findOne({
      workspaceId: parsedWorkspaceId.data,
      ownerId: auth.uid,
    });

    if (!workspace) {
      response.status(404).json({ error: 'Workspace not found.' });
      return;
    }

    if (workspace.ownerId === request.params.userId) {
      response.status(400).json({ error: 'Workspace owners cannot remove themselves.' });
      return;
    }

    const memberIndex = workspace.members.findIndex(
      (member) => member.userId === request.params.userId,
    );

    if (memberIndex >= 0) {
      workspace.members.splice(memberIndex, 1);
    }

    await workspace.save();

    response.status(204).end();
  }),
);

workspacesRouter.delete(
  '/:workspaceId',
  getWriteLimiter(),
  asyncHandler(async (request, response) => {
    const auth = getAuth(request);
    const parsedWorkspaceId = workspaceIdSchema.safeParse(request.params.workspaceId);

    if (!parsedWorkspaceId.success) {
      response.status(400).json({ error: 'Invalid workspace identifier.' });
      return;
    }

    const result = await WorkspaceModel.deleteOne({
      workspaceId: parsedWorkspaceId.data,
      ownerId: auth.uid,
    });

    if (result.deletedCount === 0) {
      response.status(404).json({ error: 'Workspace not found.' });
      return;
    }

    response.status(204).end();
  }),
);
