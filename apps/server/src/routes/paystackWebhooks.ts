import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { getAuth } from '../middleware/auth.js';
import { UserModel, type SubscriptionTier } from '../models/User.js';
import { PaystackEventModel } from '../models/PaystackEvent.js';

export const paystackCheckoutRouter = Router();
export const paystackWebhookRouter = Router();

/**
 * Where Paystack sends the user after payment. Paystack needs a public HTTPS
 * URL, so local origins (for example http://localhost:5173) get no callback.
 */
export function buildCheckoutCallbackUrl(
  env: Record<string, string | undefined> = process.env,
): string | undefined {
  const firstOrigin = (env.CLIENT_ORIGIN ?? '')
    .split(',')
    .map((origin) => origin.trim())
    .find(Boolean);

  if (!firstOrigin || !/^https:\/\//i.test(firstOrigin)) {
    return undefined;
  }

  return `${firstOrigin.replace(/\/+$/, '')}/subscription`;
}

const checkoutSchema = z.object({
  tier: z.enum(['premium', 'team']),
});

const PREMIUM_AMOUNT_KOBO = Number(process.env.PAYSTACK_PREMIUM_AMOUNT_KOBO ?? 1999);
const TEAM_AMOUNT_KOBO = Number(process.env.PAYSTACK_TEAM_AMOUNT_KOBO ?? 4999);

paystackCheckoutRouter.post('/', async (request, response) => {
  const parsed = checkoutSchema.safeParse(request.body);

  if (!parsed.success) {
    response.status(400).json({ error: 'Choose a valid plan.' });
    return;
  }

  const secretKey = process.env.PAYSTACK_SECRET_KEY;

  if (!secretKey) {
    response.status(500).json({ error: 'Paystack is not configured.' });
    return;
  }

  const auth = getAuth(request);

  if (!auth?.email) {
    response.status(400).json({ error: 'Your account has no email address for checkout.' });
    return;
  }

  const amount = parsed.data.tier === 'premium' ? PREMIUM_AMOUNT_KOBO : TEAM_AMOUNT_KOBO;
  const callbackUrl = buildCheckoutCallbackUrl();

  try {
    const paystackResponse = await fetch('https://api.paystack.co/transaction/initialize', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${secretKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        email: auth.email,
        amount,
        ...(callbackUrl ? { callback_url: callbackUrl } : {}),
        metadata: {
          firebaseUid: auth.uid,
          tier: parsed.data.tier,
        },
      }),
    });

    const data = (await paystackResponse.json()) as {
      status?: boolean;
      message?: string;
      data?: { authorization_url?: string };
    };

    if (!paystackResponse.ok || !data.status || !data.data?.authorization_url) {
      throw new Error(data.message ?? 'Failed to initialize payment');
    }

    response.json({ authorizationUrl: data.data.authorization_url });
  } catch (error) {
    console.error('Paystack checkout failed', error);
    // Do not pass upstream details to the client.
    response.status(502).json({
      error: 'Unable to start checkout right now. Please try again.',
    });
  }
});

const paystackEventSchema = z
  .object({
    event: z.string().min(1),
    data: z
      .object({
        id: z.union([z.string(), z.number()]).optional(),
        customer: z
          .object({
            customer_code: z.string().optional(),
            email: z.string().optional(),
          })
          .partial()
          .optional(),
        metadata: z.unknown().optional(),
        plan: z.object({ plan_code: z.string().optional() }).partial().optional(),
        subscription_code: z.string().optional(),
      })
      .passthrough(),
  })
  .passthrough();

export function verifySignature(rawBody: Buffer, signature: string | undefined, secret: string) {
  if (!signature) {
    return false;
  }

  const expected = crypto.createHmac('sha512', secret).update(rawBody).digest();

  let provided: Buffer;

  try {
    provided = Buffer.from(signature, 'hex');
  } catch {
    return false;
  }

  if (provided.length !== expected.length) {
    return false;
  }

  return crypto.timingSafeEqual(expected, provided);
}

export function readMetadata(metadata: unknown): { firebaseUid?: string; tier?: SubscriptionTier } {
  if (!metadata || typeof metadata !== 'object') {
    return {};
  }

  const record = metadata as Record<string, unknown>;
  const result: { firebaseUid?: string; tier?: SubscriptionTier } = {};

  if (typeof record.firebaseUid === 'string' && record.firebaseUid.trim()) {
    result.firebaseUid = record.firebaseUid.trim();
  }

  if (record.tier === 'premium' || record.tier === 'team') {
    result.tier = record.tier;
  }

  return result;
}

type PaystackEvent = z.infer<typeof paystackEventSchema>;

export type PaystackUserUpdate = {
  filter: Record<string, unknown>;
  update: Record<string, unknown>;
  upsert?: boolean;
};

/**
 * Turns a verified Paystack event into the user query and update it causes.
 * Returns null for events that do not change a plan.
 */
export function describePaystackEventUpdate(event: PaystackEvent): PaystackUserUpdate | null {
  const metadata = readMetadata(event.data?.metadata);
  const customerCode = event.data?.customer?.customer_code;
  const subscriptionCode = event.data?.subscription_code;

  switch (event.event) {
    case 'charge.success':
      return {
        filter: metadata.firebaseUid
          ? { firebaseUid: metadata.firebaseUid }
          : { paystackCustomerId: customerCode },
        update: {
          $set: {
            ...(metadata.firebaseUid ? { firebaseUid: metadata.firebaseUid } : {}),
            paystackCustomerId: customerCode,
            paystackSubscriptionId: subscriptionCode ?? event.data?.plan?.plan_code,
            subscriptionTier: metadata.tier ?? 'premium',
            subscriptionStatus: 'active',
          },
        },
        upsert: Boolean(metadata.firebaseUid),
      };

    case 'subscription.create':
      return {
        filter: metadata.firebaseUid
          ? { firebaseUid: metadata.firebaseUid }
          : { paystackCustomerId: customerCode },
        update: {
          $set: {
            paystackCustomerId: customerCode,
            paystackSubscriptionId: subscriptionCode,
            subscriptionStatus: 'active',
          },
        },
      };

    case 'subscription.not_renew':
      return {
        filter: { paystackSubscriptionId: subscriptionCode },
        update: { $set: { subscriptionStatus: 'canceled' } },
      };

    case 'subscription.disable':
      return {
        filter: { paystackSubscriptionId: subscriptionCode },
        update: { $set: { subscriptionTier: 'free', subscriptionStatus: 'canceled' } },
      };

    default:
      return null;
  }
}

function isDuplicateKeyError(error: unknown) {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: number }).code === 11000
  );
}

paystackWebhookRouter.post('/', async (request, response) => {
  const secretKey = process.env.PAYSTACK_SECRET_KEY;

  if (!secretKey) {
    response.status(500).send('Webhook secret not configured');
    return;
  }

  const capturedRawBody = (request as { rawBody?: Buffer }).rawBody;
  const rawBody = capturedRawBody
    ? capturedRawBody
    : Buffer.isBuffer(request.body)
      ? request.body
      : Buffer.from(
          typeof request.body === 'string' ? request.body : JSON.stringify(request.body ?? {}),
        );

  const signature = request.headers['x-paystack-signature'];

  if (!verifySignature(rawBody, typeof signature === 'string' ? signature : undefined, secretKey)) {
    response.status(401).send('Invalid signature');
    return;
  }

  let payload: unknown;

  try {
    payload = JSON.parse(rawBody.toString('utf8'));
  } catch {
    response.status(400).send('Invalid payload');
    return;
  }

  const parsed = paystackEventSchema.safeParse(payload);

  if (!parsed.success) {
    // Paystack only needs a 200 receipt; unknown shapes are ignored.
    response.sendStatus(200);
    return;
  }

  const event = parsed.data;

  const eventId =
    event.data?.id !== undefined
      ? String(event.data.id)
      : crypto.createHash('sha256').update(rawBody).digest('hex');

  try {
    await PaystackEventModel.create({ eventId, type: event.event });
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      response.sendStatus(200);
      return;
    }

    console.error('Unable to record Paystack event', error);
    response.status(500).send('Unable to record event');
    return;
  }

  const planUpdate = describePaystackEventUpdate(event);

  try {
    if (planUpdate) {
      await UserModel.findOneAndUpdate(planUpdate.filter, planUpdate.update, {
        upsert: Boolean(planUpdate.upsert),
      });
    }
  } catch (error) {
    console.error('Unable to apply Paystack event', error);
    // Remove the idempotency record so Paystack's retry can be processed.
    await PaystackEventModel.deleteOne({ eventId }).catch(() => undefined);
    response.status(500).send('Unable to apply event');
    return;
  }

  response.sendStatus(200);
});
