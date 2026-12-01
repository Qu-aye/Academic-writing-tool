import './config/env.js';
import { createApp } from './app.js';
import { connectDatabase } from './db/mongoose.js';

const port = Number(process.env.PORT ?? 4000);

try {
  await connectDatabase();
} catch (error) {
  console.error('Failed to initialize database connection:', error);
  process.exit(1);
}

const app = createApp();

app.listen(port, () => {
  console.log(`SewornaAI API listening on http://localhost:${port}`);
});
