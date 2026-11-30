import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { requireAuth } from '../middleware/auth.js';
import { requireSearchEntitlement } from '../middleware/searchEntitlement.js';
import { searchAcademicSources } from '../services/searchProviders.js';
import { generateCitation } from '../services/citationGeneration.js';

export const searchRouter = Router();

const SEARCH_REQUESTS_PER_MINUTE = Number(process.env.SEARCH_REQUESTS_PER_MINUTE ?? 30);

const searchRateLimiter = rateLimit({
  windowMs: 60_000,
  limit: SEARCH_REQUESTS_PER_MINUTE,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: 'Too many search requests. Please wait before trying again.',
  },
});

const citationRequestSchema = z.object({
  query: z.string().trim().min(5, 'Query must be at least 5 characters long.'),
  style: z.enum(['harvard-ctr', 'apa', 'mla', 'vancouver']).default('harvard-ctr'),
  yearFilter: z.string().trim().max(40).optional(),
});

searchRouter.get(
  '/',
  searchRateLimiter,
  requireAuth,
  requireSearchEntitlement,
  asyncHandler(async (request, response) => {
    const query = typeof request.query.q === 'string' ? request.query.q.trim() : '';
    if (query.length < 5) {
      response.status(400).json({ error: 'Query must be at least 5 characters long.' });
      return;
    }
    try {
      const results = await searchAcademicSources(query);
      response.json({ query, results });
    } catch (error) {
      console.error('Academic search failed', error);
      response.status(500).json({ error: 'Unable to search academic sources right now.' });
    }
  }),
);

searchRouter.post(
  '/citation',
  searchRateLimiter,
  requireAuth,
  requireSearchEntitlement,
  asyncHandler(async (request, response) => {
    const parsed = citationRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      const message = parsed.error.issues[0]?.message ?? 'Invalid citation request payload.';
      response.status(400).json({ error: message });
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
  }),
);
