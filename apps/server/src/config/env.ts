import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const configDir = path.dirname(fileURLToPath(import.meta.url));

// apps/server/.env first, then the monorepo root .env. Values already present in
// the process environment (hosting providers, project secrets) are never overwritten.
const candidatePaths = [
  path.resolve(configDir, '../../.env'),
  path.resolve(configDir, '../../../../.env'),
];

for (const envPath of candidatePaths) {
  if (fs.existsSync(envPath)) {
    dotenv.config({ path: envPath, quiet: true });
  }
}
