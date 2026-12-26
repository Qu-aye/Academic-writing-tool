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

const REQUIRED_IN_PRODUCTION = ['CLIENT_ORIGIN'];

const NUMERIC_KEYS = [
  'PORT',
  'FREE_TIER_SEARCH_LIMIT',
  'CONTACT_REQUESTS_PER_HOUR',
  'SEARCH_REQUESTS_PER_MINUTE',
  'SEARCH_PROVIDER_TIMEOUT_MS',
  'PAYSTACK_PREMIUM_AMOUNT_KOBO',
  'PAYSTACK_TEAM_AMOUNT_KOBO',
  'SMTP_PORT',
];

/**
 * Checks the environment before the server starts. Missing secrets or a
 * missing production origin stop boot instead of failing later on a request.
 */
export function validateEnv(env: Record<string, string | undefined> = process.env) {
  const issues: string[] = [];

  if (!env.MONGODB_URI) {
    issues.push('MONGODB_URI is required.');
  }

  if (!env.FIREBASE_SERVICE_ACCOUNT_JSON && !env.GOOGLE_APPLICATION_CREDENTIALS) {
    issues.push('FIREBASE_SERVICE_ACCOUNT_JSON or GOOGLE_APPLICATION_CREDENTIALS is required.');
  }

  if (env.NODE_ENV === 'production') {
    for (const key of REQUIRED_IN_PRODUCTION) {
      if (!(env[key] ?? '').trim()) {
        issues.push(`${key} is required in production.`);
      }
    }
  }

  for (const key of NUMERIC_KEYS) {
    const raw = env[key];

    if (raw === undefined || raw === '') {
      continue;
    }

    const value = Number(raw);
    if (!Number.isFinite(value) || value <= 0 || !Number.isInteger(value)) {
      issues.push(`${key} must be a positive whole number.`);
    }
  }

  if (issues.length > 0) {
    throw new Error(`Invalid environment configuration:\n- ${issues.join('\n- ')}`);
  }
}
