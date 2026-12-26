import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { requireAuth, getAuth } from '../middleware/auth.js';
import { requireSearchEntitlement } from '../middleware/searchEntitlement.js';
import { searchAcademicSources } from '../services/searchProviders.js';
import { generateCitation } from '../services/citationGeneration.js';

export const searchRouter = Router();

const SEARCH_REQUESTS_PER_MINUTE = Number(process.env.SEARCH_REQUESTS_PER_MINUTE ?? 30);
const QUERY_MIN_LENGTH = 5;
const QUERY_MAX_LENGTH = 2000;

const searchRateLimiter = rateLimit({
  windowMs: 60_000,
  limit: SEARCH_REQUESTS_PER_MINUTE,
  standardHeaders: true,
  legacyHeaders: false,
  // Runs after requireAuth, so the signed-in user is the key. This stops one
  // account from spreading requests over many IPs to reset its own limit.
  keyGenerator: (request) => `user:${getAuth(request)?.uid ?? 'anonymous'}`,
  message: {
    error: 'Too many search requests. Please wait before trying again.',
  },
});

const searchQuerySchema = z
  .string()
  .trim()
  .min(QUERY_MIN_LENGTH)
  .max(QUERY_MAX_LENGTH);

const citationRequestSchema = z.object({
  query: searchQuerySchema,
  style: z.enum(['harvard-ctr', 'apa', 'mla', 'vancouver']).default('harvard-ctr'),
  yearFilter: z.string().trim().max(40).optional(),
});

searchRouter.get(
  '/',
  requireAuth,
  searchRateLimiter,
  requireSearchEntitlement,
  async (request, response) => {
    const parsed = searchQuerySchema.safeParse(
      typeof request.query.q === 'string' ? request.query.q : '',
    );

    if (!parsed.success) {
      response.status(400).json({
        error: `Query must be between ${QUERY_MIN_LENGTH} and ${QUERY_MAX_LENGTH} characters long.`,
      });
      return;
    }

    try {
      const results = await searchAcademicSources(parsed.data);
      response.json({ query: parsed.data, results });
    } catch (error) {
      console.error('Academic search failed', error);
      response.status(500).json({ error: 'Unable to search academic sources right now.' });
    }
  },
);

searchRouter.post(
  '/citation',
  requireAuth,
  searchRateLimiter,
  requireSearchEntitlement,
  async (request, response) => {
    const parsed = citationRequestSchema.safeParse(request.body ?? {});

    if (!parsed.success) {
      response.status(400).json({
        error: `Provide a query of ${QUERY_MIN_LENGTH}–${QUERY_MAX_LENGTH} characters and a supported citation style.`,
      });
      return;
    }

    const { query, style, yearFilter } = parsed.data;

    try {
      const results = await searchAcademicSources(query);
      const citation = generateCitation(results, style, yearFilter);
      response.json({ query, ...citation });
    } catch (error) {
      console.error('Citation generation failed', error);
      response.status(500).json({ error: 'Unable to generate citation right now.' });
    }
  },
);
