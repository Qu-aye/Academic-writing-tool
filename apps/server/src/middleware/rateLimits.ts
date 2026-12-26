import rateLimit, { ipKeyGenerator, type RateLimitRequestHandler } from 'express-rate-limit';
import type { Request } from 'express';
import { getAuth } from './auth.js';

function positiveNumber(value: string | undefined, fallback: number) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function keyForUser(request: Request) {
  const uid = getAuth(request)?.uid;
  return uid ? `user:${uid}` : `ip:${ipKeyGenerator(request.ip ?? 'unknown')}`;
}

function keyForIp(request: Request) {
  return `ip:${ipKeyGenerator(request.ip ?? 'unknown')}`;
}

function createLimiter(
  windowMinutes: number,
  limitEnvKey: string,
  fallbackLimit: number,
  keyGenerator: (request: Request) => string,
) {
  return rateLimit({
    windowMs: windowMinutes * 60_000,
    limit: positiveNumber(process.env[limitEnvKey], fallbackLimit),
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator,
    message: {
      error: 'Too many requests. Please wait before trying again.',
    },
  });
}

let apiLimiter: RateLimitRequestHandler | null = null;
let writeLimiter: RateLimitRequestHandler | null = null;
let uploadLimiter: RateLimitRequestHandler | null = null;

/** Broad limit for every API call, keyed by IP (runs before authentication). */
export function getApiLimiter() {
  apiLimiter ??= createLimiter(15, 'API_REQUESTS_PER_15_MIN', 600, keyForIp);
  return apiLimiter;
}

/** Limit for state-changing calls, keyed by the signed-in user. */
export function getWriteLimiter() {
  writeLimiter ??= createLimiter(15, 'WRITE_REQUESTS_PER_15_MIN', 300, keyForUser);
  return writeLimiter;
}

/** Limit for file uploads and parsing, keyed by the signed-in user. */
export function getUploadLimiter() {
  uploadLimiter ??= createLimiter(15, 'UPLOAD_REQUESTS_PER_15_MIN', 20, keyForUser);
  return uploadLimiter;
}
