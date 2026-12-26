import { validateEnv } from './config/env.js';
import { createApp } from './app.js';
import { connectDatabase } from './db/mongoose.js';

const port = Number(process.env.PORT ?? 4000);

async function start() {
  validateEnv();

  try {
    await connectDatabase();
  } catch (error) {
    console.error('Unable to connect to MongoDB. The API will not start.', error);
    process.exit(1);
  }

  const app = createApp();

  const server = app.listen(port, () => {
    console.log(`SewornaAI API listening on http://localhost:${port}`);
  });

  server.on('error', (error) => {
    console.error('The HTTP server reported an error.', error);
    process.exit(1);
  });

  const shutdown = (signal: string) => {
    console.log(`Received ${signal}, shutting down.`);
    server.close(() => process.exit(0));

    // Do not hang forever on stuck connections.
    setTimeout(() => process.exit(1), 10_000).unref();
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

void start();
