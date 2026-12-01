import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import type { NextFunction, Request, Response } from 'express';
import { requireAuth } from './middleware/auth.js';
import { contactRouter } from './routes/contact.js';
import { documentsRouter } from './routes/documents.js';
import { searchRouter } from './routes/search.js';
import { paystackCheckoutRouter, paystackWebhookRouter } from './routes/paystackWebhooks.js';
import { workspacesRouter } from './routes/workspaces.js';
import { usersRouter } from './routes/users.js';

export { asyncHandler } from './middleware/asyncHandler.js';

function normalizeOrigin(origin: string) {
  return origin.replace(/\/$/, '');
}

function buildCorsOptions() {
  const configuredClientOrigins = (process.env.CLIENT_ORIGIN ?? '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean)
    .map(normalizeOrigin);

  const allowAllOrigins = configuredClientOrigins.length === 0;

  return {
    origin: (
      origin: string | undefined,
      callback: (error: Error | null, allow?: boolean) => void,
    ) => {
      if (!origin || allowAllOrigins) {
        callback(null, true);
        return;
      }

      if (configuredClientOrigins.includes(normalizeOrigin(origin))) {
        callback(null, true);
        return;
      }

      callback(new Error('CORS origin not allowed'));
    },
  };
}

export function createApp() {
  const app = express();

  app.set('trust proxy', 1);

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );

  app.use(cors(buildCorsOptions()));

  // Paystack signs the exact raw payload, so this route must be mounted with a
  // raw body parser before express.json() runs. The verify callback captures the
  // untouched bytes for HMAC verification.
  // Checkout is a normal JSON endpoint, so it must be mounted (with its own JSON
  // parser) before the raw-body webhook parser below; otherwise the webhook's
  // app.use('/api/webhooks/paystack', ...) would consume the body as a Buffer.
  app.use(
    '/api/webhooks/paystack/checkout',
    express.json({ limit: '5mb' }),
    requireAuth,
    paystackCheckoutRouter,
  );

  app.use(
    '/api/webhooks/paystack',
    express.raw({
      type: '*/*',
      limit: '1mb',
      verify: (request, _response, buffer) => {
        (request as { rawBody?: Buffer }).rawBody = buffer;
      },
    }),
    paystackWebhookRouter,
  );

  app.use(express.json({ limit: '5mb' }));

  app.get('/api/health', (_request, response) => {
    response.json({ ok: true });
  });

  app.use('/api/contact', contactRouter);
  app.use('/api/documents', requireAuth, documentsRouter);
  app.use('/api/workspaces', requireAuth, workspacesRouter);
  app.use('/api/users', requireAuth, usersRouter);
  app.use('/api/search', searchRouter);

  app.use((_request, response) => {
    response.status(404).json({ error: 'Not found.' });
  });

  app.use((error: unknown, _request: Request, response: Response, _next: NextFunction) => {
    if (error instanceof Error && error.message === 'CORS origin not allowed') {
      response.status(403).json({ error: error.message });
      return;
    }

    if (error && typeof error === 'object' && 'type' in error) {
      const errorType = (error as { type?: string }).type;
      if (errorType === 'entity.too.large') {
        response.status(413).json({ error: 'Request payload is too large.' });
        return;
      }
      if (errorType === 'entity.parse.failed') {
        response.status(400).json({ error: 'Invalid JSON request body.' });
        return;
      }
    }

    console.error('Unhandled request error', error);

    if (response.headersSent) {
      return;
    }

    response.status(500).json({ error: 'Unexpected server error.' });
  });

  return app;
}
