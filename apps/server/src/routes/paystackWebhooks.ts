import crypto from 'node:crypto';
import { Router, type Request } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { requireAuth, getAuth } from '../middleware/auth.js';
import { UserModel, type SubscriptionTier } from '../models/User.js';

export const paystackWebhooksRouter = Router();

const checkoutSchema = z.object({
  tier: z.enum(['premium', 'team']),
});

type RequestWithRawBody = Request & { rawBody?: Buffer };

type PaystackEventPayload = {
  event?: string;
  data?: {
    id?: number | string;
    reference?: string;
    subscription_code?: string;
    customer?: {
      customer_code?: string;
      email?: string;
    };
    plan?: {
      plan_code?: string;
    };
    metadata?: {
      firebaseUid?: string;
      tier?: string;
    };
  };
};

function getTierAmountKobo(tier: 'premium' | 'team'): number {
  const configured =
    tier === 'premium'
      ? Number(process.env.PAYSTACK_PREMIUM_AMOUNT ?? 1999)
      : Number(process.env.PAYSTACK_TEAM_AMOUNT ?? 4999);

  if (Number.isFinite(configured) && configured > 0) {
    return Math.round(configured);
  }

  // Amounts in kobo (1999 = 19.99 NGN, 4999 = 49.99 NGN)
  return tier === 'premium' ? 1999 : 4999;
}

function getTier(metadata?: { tier?: unknown }): SubscriptionTier {
  const metadataTier = metadata?.tier;

  if (metadataTier === 'premium' || metadataTier === 'team') {
    return metadataTier;
  }

  return 'premium';
}

function verifyPaystackSignature(request: RequestWithRawBody, secretKey: string): boolean {
  const signatureHeader = request.headers['x-paystack-signature'];
  const signature = Array.isArray(signatureHeader) ? signatureHeader[0] : signatureHeader;

  if (!signature || !secretKey) {
    return false;
  }

  const payload = request.rawBody ?? Buffer.from(JSON.stringify(request.body ?? {}));
  const expected = crypto.createHmac('sha512', secretKey).update(payload).digest('hex');

  const signatureBuffer = Buffer.from(signature, 'utf8');
  const expectedBuffer = Buffer.from(expected, 'utf8');

  if (signatureBuffer.length !== expectedBuffer.length) {
    return false;
  }

  return crypto.timingSafeEqual(signatureBuffer, expectedBuffer);
}

// Checkout endpoint to initialize a Paystack payment session
paystackWebhooksRouter.post(
  '/checkout',
  requireAuth,
  asyncHandler(async (request, response) => {
    const parsed = checkoutSchema.safeParse(request.body);
    if (!parsed.success) {
      response.status(400).json({ error: 'Invalid subscription tier. Choose premium or team.' });
      return;
    }

    const paystackSecretKey = process.env.PAYSTACK_SECRET_KEY?.trim();
    if (!paystackSecretKey) {
      response.status(503).json({ error: 'Paystack payments are not configured yet.' });
      return;
    }

    const auth = getAuth(request);
    if (!auth.email) {
      response.status(400).json({ error: 'Your account must have an email address to subscribe.' });
      return;
    }

    const { tier } = parsed.data;
    const amount = getTierAmountKobo(tier);
    const clientOrigin = process.env.CLIENT_ORIGIN?.split(',')[0]?.trim().replace(/\/$/, '');
    const callbackUrl = clientOrigin ? `${clientOrigin}/subscription` : undefined;

    const paystackResponse = await fetch('https://api.paystack.co/transaction/initialize', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${paystackSecretKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        email: auth.email,
        amount,
        ...(callbackUrl ? { callback_url: callbackUrl } : {}),
        metadata: {
          firebaseUid: auth.uid,
          tier,
        },
      }),
    });

    const data = (await paystackResponse.json()) as {
      status?: boolean;
      message?: string;
      data?: { authorization_url?: string };
    };

    if (!paystackResponse.ok || !data.status || !data.data?.authorization_url) {
      response.status(502).json({ error: data.message || 'Failed to initialize payment.' });
      return;
    }

    response.json({ authorizationUrl: data.data.authorization_url });
  }),
);

// Paystack sends JSON webhook payloads signed with HMAC-SHA512 over the raw body
paystackWebhooksRouter.post(
  '/',
  asyncHandler(async (request, response) => {
    const paystackSecretKey = process.env.PAYSTACK_SECRET_KEY?.trim() ?? '';

    if (!verifyPaystackSignature(request as RequestWithRawBody, paystackSecretKey)) {
      response.status(401).send('Invalid signature');
      return;
    }

    const event = (request.body ?? {}) as PaystackEventPayload;
    const data = event.data;

    if (!event.event || !data) {
      response.status(400).json({ error: 'Invalid webhook payload.' });
      return;
    }

    const eventKey = `${event.event}:${data.reference ?? data.subscription_code ?? data.id ?? ''}`;
    const customerCode = data.customer?.customer_code;
    const firebaseUid = data.metadata?.firebaseUid;

    if (event.event === 'charge.success') {
      const subscriptionCode = data.subscription_code ?? data.plan?.plan_code ?? 'one_time_charge';

      const filter = firebaseUid
        ? { firebaseUid }
        : customerCode
          ? { paystackCustomerId: customerCode }
          : null;

      if (filter) {
        const existing = await UserModel.findOne(filter).select('lastPaystackEventKey');
        if (existing?.lastPaystackEventKey === eventKey && eventKey.length > event.event.length + 1) {
          response.sendStatus(200);
          return;
        }

        await UserModel.findOneAndUpdate(
          filter,
          {
            $set: {
              ...(firebaseUid ? { firebaseUid } : {}),
              ...(customerCode ? { paystackCustomerId: customerCode } : {}),
              paystackSubscriptionId: subscriptionCode,
              subscriptionTier: getTier(data.metadata),
              subscriptionStatus: 'active',
              lastPaystackEventKey: eventKey,
            },
          },
          { upsert: Boolean(firebaseUid) },
        );
      }
    } else if (event.event === 'subscription.create') {
      const subscriptionCode = data.subscription_code;
      const filter = firebaseUid
        ? { firebaseUid }
        : customerCode
          ? { paystackCustomerId: customerCode }
          : null;

      if (filter && subscriptionCode) {
        await UserModel.findOneAndUpdate(filter, {
          $set: {
            paystackSubscriptionId: subscriptionCode,
            ...(customerCode ? { paystackCustomerId: customerCode } : {}),
            subscriptionStatus: 'active',
            lastPaystackEventKey: eventKey,
          },
        });
      }
    } else if (event.event === 'subscription.disable' || event.event === 'subscription.not_renew') {
      const subscriptionCode = data.subscription_code;
      const matchClauses: Array<Record<string, string>> = [];
      if (subscriptionCode) {
        matchClauses.push({ paystackSubscriptionId: subscriptionCode });
      }
      if (customerCode) {
        matchClauses.push({ paystackCustomerId: customerCode });
      }

      if (matchClauses.length > 0) {
        await UserModel.findOneAndUpdate(
          matchClauses.length === 1 ? matchClauses[0] : { $or: matchClauses },
          {
            $set: {
              subscriptionTier: 'free',
              subscriptionStatus: 'canceled',
              lastPaystackEventKey: eventKey,
            },
          },
        );
      }
    }

    response.sendStatus(200);
  }),
);
