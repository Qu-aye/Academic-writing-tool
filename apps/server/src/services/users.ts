import type { AuthenticatedUser } from '../middleware/auth.js';
import { UserModel, normalizeSubscriptionStatus } from '../models/User.js';

export async function ensureUser(auth: AuthenticatedUser) {
  const user = await UserModel.findOneAndUpdate(
    { firebaseUid: auth.uid },
    {
      $setOnInsert: {
        firebaseUid: auth.uid,
        subscriptionTier: 'free',
        subscriptionStatus: 'none',
      },
      $set: {
        email: auth.email,
        displayName: auth.name,
      },
    },
    { new: true, upsert: true },
  );

  if (!user) {
    return user;
  }

  // Older accounts may still hold a retired Stripe status. Rewriting it here
  // keeps the document valid for every later save.
  const storedStatus = user.get('subscriptionStatus') as string | undefined;
  const normalized = normalizeSubscriptionStatus(storedStatus);

  if (storedStatus !== normalized) {
    user.set('subscriptionStatus', normalized);
    await user.save().catch((error: unknown) => {
      console.error('Unable to normalize the subscription status', error);
    });
  }

  return user;
}
