import type { NextFunction, Request, Response } from 'express';
import { getAuth, type AuthenticatedUser } from './auth.js';
import { UserModel } from '../models/User.js';
import { ensureUser } from '../services/users.js';

export function getFreeTierMonthlyLimit(): number {
  const configured = Number(process.env.FREE_TIER_MONTHLY_LIMIT ?? 10);
  return Number.isFinite(configured) && configured > 0 ? Math.floor(configured) : 10;
}

export type QuotaDecision =
  | { allowed: true }
  | { allowed: false; used: number; limit: number };

/** Atomically checks and increments monthly search usage with accurate month rollover. */
export async function consumeSearchQuota(
  auth: AuthenticatedUser,
  now = new Date(),
): Promise<QuotaDecision> {
  const limit = getFreeTierMonthlyLimit();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);

  let user = await UserModel.findOne({ firebaseUid: auth.uid });
  if (!user) {
    user = await ensureUser(auth);
  }

  if (user.subscriptionTier === 'premium' || user.subscriptionTier === 'team') {
    return { allowed: true };
  }

  // First search of a new month (or missing reset timestamp): atomically reset count to 1
  const rolledOver = await UserModel.findOneAndUpdate(
    {
      firebaseUid: auth.uid,
      subscriptionTier: 'free',
      $or: [
        { searchCountResetAt: { $exists: false } },
        { searchCountResetAt: null },
        { searchCountResetAt: { $lt: monthStart } },
      ],
    },
    {
      $set: { searchCount: 1, searchCountResetAt: monthStart },
    },
    { new: true },
  );

  if (rolledOver) {
    return { allowed: true };
  }

  // Same month: atomically increment only if still under the monthly limit
  const incremented = await UserModel.findOneAndUpdate(
    {
      firebaseUid: auth.uid,
      subscriptionTier: 'free',
      searchCountResetAt: { $gte: monthStart },
      $or: [
        { searchCount: { $exists: false } },
        { searchCount: { $lt: limit } },
      ],
    },
    {
      $inc: { searchCount: 1 },
    },
    { new: true },
  );

  if (incremented) {
    return { allowed: true };
  }

  // Re-check in case subscriptionTier changed concurrently or quota was reached
  const latestUser = await UserModel.findOne({ firebaseUid: auth.uid });
  if (latestUser && (latestUser.subscriptionTier === 'premium' || latestUser.subscriptionTier === 'team')) {
    return { allowed: true };
  }

  return {
    allowed: false,
    used: latestUser?.searchCount ?? limit,
    limit,
  };
}

export async function requireSearchEntitlement(
  request: Request,
  response: Response,
  next: NextFunction,
) {
  try {
    const auth = getAuth(request);
    const decision = await consumeSearchQuota(auth);

    if (!decision.allowed) {
      response.status(402).json({
        error: 'Search quota exceeded. Upgrade to premium for unlimited searches.',
        quota: { used: decision.used, limit: decision.limit },
      });
      return;
    }

    next();
  } catch (error) {
    console.error('Search entitlement check failed:', error);
    response.status(503).json({ error: 'Unable to verify search quota right now.' });
  }
}
