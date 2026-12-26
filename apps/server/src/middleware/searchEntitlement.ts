import type { NextFunction, Request, Response } from 'express';
import mongoose from 'mongoose';
import { getAuth } from './auth.js';
import { UserModel } from '../models/User.js';

function freeTierMonthlyLimit() {
  const parsed = Number(process.env.FREE_TIER_SEARCH_LIMIT ?? 10);
  return Number.isFinite(parsed) && parsed > 0 ? Math.trunc(parsed) : 10;
}

/**
 * Enforces the free monthly search quota.
 *
 * The rollover and the increment happen in MongoDB rather than in memory, so
 * two concurrent searches cannot both slip past the limit and a new month
 * starts counting from 1 instead of continuing the previous total.
 */
export async function requireSearchEntitlement(
  request: Request,
  response: Response,
  next: NextFunction,
) {
  try {
    const auth = getAuth(request);
    const monthlyLimit = freeTierMonthlyLimit();
    const user = await UserModel.findOne({ firebaseUid: auth.uid }).select(
      'subscriptionTier searchCount searchCountResetAt',
    );

    if (!user) {
      // Without a profile the quota cannot be checked, so do not give a free pass.
      response.status(403).json({
        error: 'Your account profile is not ready. Sign in again and retry.',
      });
      return;
    }

    if (user.subscriptionTier !== 'free') {
      next();
      return;
    }

    const now = new Date();
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

    // Reset a counter left over from a previous month.
    await UserModel.updateOne(
      {
        firebaseUid: auth.uid,
        $or: [
          { searchCountResetAt: mongoose.trusted({ $lt: monthStart }) },
          { searchCountResetAt: null },
        ],
      },
      { $set: { searchCount: 0, searchCountResetAt: monthStart } },
    );

    const updated = await UserModel.findOneAndUpdate(
      {
        firebaseUid: auth.uid,
        subscriptionTier: 'free',
        searchCount: mongoose.trusted({ $lt: monthlyLimit }),
      },
      {
        $inc: { searchCount: 1 },
        $set: { searchCountResetAt: monthStart },
      },
      { new: true },
    );

    if (!updated) {
      const current = await UserModel.findOne({ firebaseUid: auth.uid }).select('searchCount');

      response.status(402).json({
        error: 'Search quota exceeded. Upgrade to premium for unlimited searches.',
        quota: {
          used: current?.searchCount ?? monthlyLimit,
          limit: monthlyLimit,
        },
      });
      return;
    }

    next();
  } catch (error) {
    console.error('Search entitlement check failed', error);
    response.status(500).json({ error: 'Unable to verify your search quota right now.' });
  }
}
