import { Schema, model, type InferSchemaType } from 'mongoose';

export type SubscriptionTier = 'free' | 'premium' | 'team';
export type SubscriptionStatus = 'active' | 'canceled' | 'none';

const SUPPORTED_STATUSES: SubscriptionStatus[] = ['active', 'canceled', 'none'];

/**
 * Accounts created before the Paystack migration may still store Stripe-only
 * statuses. They must keep working: trialing accounts are still entitled, while
 * failed or incomplete payments map to `canceled`.
 */
const LEGACY_STATUS_MAP: Record<string, SubscriptionStatus> = {
  trialing: 'active',
  past_due: 'canceled',
  incomplete: 'canceled',
  unpaid: 'canceled',
};

export function normalizeSubscriptionStatus(
  value: string | null | undefined,
): SubscriptionStatus {
  if (!value) {
    return 'none';
  }

  if ((SUPPORTED_STATUSES as string[]).includes(value)) {
    return value as SubscriptionStatus;
  }

  return LEGACY_STATUS_MAP[value] ?? 'none';
}

const userSchema = new Schema(
  {
    firebaseUid: { type: String, required: true, unique: true, index: true },
    email: { type: String },
    displayName: { type: String },
    subscriptionTier: {
      type: String,
      enum: ['free', 'premium', 'team'],
      default: 'free',
      required: true,
    },
    paystackCustomerId: { type: String, index: true },
    paystackSubscriptionId: { type: String, index: true },
    searchCount: { type: Number, default: 0 },
    searchCountResetAt: { type: Date },
    subscriptionStatus: {
      type: String,
      enum: SUPPORTED_STATUSES,
      default: 'none',
      required: true,
    },
  },
  { timestamps: true },
);

// Runs before enum validation, so a legacy value is rewritten instead of
// rejecting the save of an otherwise valid account.
userSchema.pre('validate', function normalizeLegacyStatus() {
  const current = this.subscriptionStatus;
  const normalized = normalizeSubscriptionStatus(current);

  if (current !== normalized) {
    this.subscriptionStatus = normalized;
  }
});

export type UserRecord = InferSchemaType<typeof userSchema>;
export const UserModel = model('User', userSchema);
