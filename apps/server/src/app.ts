import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { requireAuth } from './middleware/auth.js';
import { contactRouter } from './routes/contact.js';
import { documentsRouter } from './routes/documents.js';
import { searchRouter } from './routes/search.js';
import { paystackWebhooksRouter } from './routes/paystackWebhooks.js';
import { workspacesRouter } from './routes/workspaces.js';
import { usersRouter } from './routes/users.js';

function normalizeOrigin(origin: string) {
  return origin.replace(/\/$/, '');
}

/** Builds the configured Express application without binding a port or connecting to MongoDB. */
export function createApp() {
  const app = express();

  // Single reverse proxy in front of the server (e.g. Render)
  app.set('trust proxy', 1);

  const configuredClientOrigins = (process.env.CLIENT_ORIGIN ?? '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean)
    .map(normalizeOrigin);
  const allowAllOrigins = configuredClientOrigins.length === 0;

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );

  app.use(
    cors({
      origin: (origin, callback) => {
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
    }),
  );

  app.use(
    express.json({
      limit: '5mb',
      verify: (request, _response, buffer) => {
        (request as express.Request & { rawBody?: Buffer }).rawBody = buffer;
      },
    }),
  );

  app.get('/api/health', (_request, response) => {
    response.json({ ok: true });
  });

  app.use('/api/webhooks/paystack', paystackWebhooksRouter);
  app.use('/api/contact', contactRouter);
  app.use('/api/documents', requireAuth, documentsRouter);
  app.use('/api/workspaces', requireAuth, workspacesRouter);
  app.use('/api/users', requireAuth, usersRouter);
  app.use('/api/search', searchRouter);

  app.use((error: unknown, _request: express.Request, response: express.Response, _next: express.NextFunction) => {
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

    console.error('Unhandled server error:', error);
    response.status(500).json({ error: 'Internal server error.' });
  });

  return app;
}
