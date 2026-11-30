import { Router } from 'express';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { getAuth } from '../middleware/auth.js';
import { getFreeTierMonthlyLimit } from '../middleware/searchEntitlement.js';
import { UserModel } from '../models/User.js';
import { ensureUser } from '../services/users.js';

export const usersRouter = Router();

usersRouter.get(
  '/me',
  asyncHandler(async (request, response) => {
    const auth = getAuth(request);
    let user = await UserModel.findOne({ firebaseUid: auth.uid }).select(
      'subscriptionTier subscriptionStatus searchCount searchCountResetAt email displayName',
    );

    if (!user) {
      user = await ensureUser(auth);
    }

    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const currentMonthSearchCount =
      user.searchCountResetAt && user.searchCountResetAt >= monthStart
        ? (user.searchCount ?? 0)
        : 0;

    response.json({
      user: {
        email: user.email,
        displayName: user.displayName,
        subscriptionTier: user.subscriptionTier,
        subscriptionStatus: user.subscriptionStatus,
        searchCount: currentMonthSearchCount,
        searchLimit: getFreeTierMonthlyLimit(),
        searchCountResetAt: user.searchCountResetAt,
      },
    });
  }),
);
