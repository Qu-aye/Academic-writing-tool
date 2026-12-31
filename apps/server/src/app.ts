import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import type { NextFunction, Request, Response } from 'express';
import { requireAuth } from './middleware/auth.js';
import { getApiLimiter, getWriteLimiter } from './middleware/rateLimits.js';
import { contactRouter } from './routes/contact.js';
import { documentsRouter } from './routes/documents.js';
import { libraryRouter } from './routes/library.js';
import { searchRouter } from './routes/search.js';
import { paystackCheckoutRouter, paystackWebhookRouter } from './routes/paystackWebhooks.js';
import { workspacesRouter } from './routes/workspaces.js';
import { usersRouter } from './routes/users.js';

export { asyncHandler } from './middleware/asyncHandler.js';

function normalizeOrigin(origin: string) {
  return origin.replace(/\/$/, '');
}

export function buildCorsOptions(env: Record<string, string | undefined> = process.env) {
  const configuredClientOrigins = (env.CLIENT_ORIGIN ?? '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean)
    .map(normalizeOrigin);

  // Outside production, an empty list keeps local development simple. In
  // production, an empty list must never mean "any site".
  const allowAllOrigins = configuredClientOrigins.length === 0 && env.NODE_ENV !== 'production';

  return {
    origin: (
      origin: string | undefined,
      callback: (error: Error | null, allow?: boolean) => void,
    ) => {
      if (!origin) {
        // No Origin header: not a browser cross-site call. Authorization uses a
        // bearer token, not cookies, so this is safe.
        callback(null, true);
        return;
      }

      if (allowAllOrigins) {
        callback(null, true);
        return;
      }

      if (configuredClientOrigins.includes(normalizeOrigin(origin))) {
        callback(null, true);
        return;
      }

      callback(new Error('CORS origin not allowed'));
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: ['Authorization', 'Content-Type'],
    maxAge: 600,
  };
}

export function createApp() {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(helmet());

  app.use(cors(buildCorsOptions()));

  // Paystack signs the exact raw payload, so this route must be mounted with a
  // raw body parser before express.json() runs. The verify callback captures the
  // untouched bytes for HMAC verification.
  // Checkout is a normal JSON endpoint, so it must be mounted (with its own JSON
  // parser) before the raw-body webhook parser below; otherwise the webhook's
  // app.use('/api/webhooks/paystack', ...) would consume the body as a Buffer.
  app.use(
    '/api/webhooks/paystack/checkout',
    getApiLimiter(),
    express.json({ limit: '5mb' }),
    requireAuth,
    getWriteLimiter(),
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

  // Limit API traffic before JSON parsing so large bodies from a single client
  // are rejected early.
  app.use('/api', (request, response, next) => {
    if (request.path === '/health') {
      next();
      return;
    }

    getApiLimiter()(request, response, next);
  });

  app.use(express.json({ limit: '5mb' }));

  app.get('/api/health', (_request, response) => {
    response.json({ ok: true });
  });

  app.use('/api/contact', contactRouter);
  app.use('/api/documents', requireAuth, documentsRouter);
  app.use('/api/library', requireAuth, libraryRouter);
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

    if (error && typeof error === 'object' && 'code' in error) {
      const errorCode = (error as { code?: string }).code;
      if (errorCode === 'LIMIT_FILE_SIZE') {
        response.status(413).json({ error: 'The PDF file is too large. The limit is 20 MB.' });
        return;
      }
      if (errorCode === 'LIMIT_UNEXPECTED_FILE' || errorCode === 'LIMIT_FILE_COUNT') {
        response.status(400).json({ error: 'Please upload one PDF file.' });
        return;
      }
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
