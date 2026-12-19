import pdfParse from 'pdf-parse';
import type { AcademicSource, AuthorName } from '../types.js';
import { parsePublisherPdfText } from './publisherPdf.js';
import {
  collapseWhitespace,
  extractDoi,
  formatAccessDate,
  normalizeDoi,
  normalizePageRange,
  normalizePages,
  parseStructuredAuthorName,
  sanitizeAuthors,
  stripMarkup,
} from '../shared/citationCore.js';

type NormalizedAuthor = { family: string; given: string };

/**
 * Strict internal record used for authoritative metadata before it is merged
 * back into an AcademicSource. Author affiliations never enter this shape.
 */
type NormalizedSource = {
  authors: NormalizedAuthor[];
  year: string;
  title: string;
  journalTitle: string;
  volume?: string;
  issue?: string;
  pages?: string;
  articleNumber?: string;
  doi?: string;
  url?: string;
  accessDate?: string;
};

export type EnrichmentOptions = {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  now?: Date;
  extractPdfText?: (buffer: Buffer) => Promise<string>;
};

export type CrossrefWork = {
  DOI?: string;
  URL?: string;
  title?: string[];
  'container-title'?: string[];
  author?: Array<{ given?: string; family?: string; name?: string }>;
  issued?: { 'date-parts'?: Array<Array<number | null>> };
  'published-print'?: { 'date-parts'?: Array<Array<number | null>> };
  'published-online'?: { 'date-parts'?: Array<Array<number | null>> };
  published?: { 'date-parts'?: Array<Array<number | null>> };
  volume?: string;
  issue?: string;
  page?: string;
  'article-number'?: string;
};

type FetchContext = {
  fetchImpl: typeof fetch;
  timeoutMs: number;
  now: Date;
  extractPdfText: (buffer: Buffer) => Promise<string>;
};

const DEFAULT_TIMEOUT_MS = Number(process.env.ENRICHMENT_TIMEOUT_MS ?? 8000);
const ENRICHMENT_CACHE_TTL_MS = 10 * 60 * 1000;
const MAX_ENRICHMENT_CACHE_ENTRIES = 500;
const MAX_PDF_BYTES = 10 * 1024 * 1024;
const MAX_PUBLISHER_REDIRECTS = 5;
const USER_AGENT = 'academic-writing-assistant/1.0 (mailto:support@sewornaai.com)';

async function defaultExtractPdfText(buffer: Buffer): Promise<string> {
  const result = await pdfParse(buffer, { max: 1 });
  return result.text;
}

function datePartsYear(
  part?: { 'date-parts'?: Array<Array<number | null>> },
): string | undefined {
  const year = part?.['date-parts']?.[0]?.[0];
  return typeof year === 'number' && Number.isFinite(year) ? String(year) : undefined;
}

function toNormalizedAuthors(authors: AuthorName[]): NormalizedAuthor[] {
  return sanitizeAuthors(authors)
    .map((author) => ({ family: author.family ?? author.literal ?? '', given: author.given ?? '' }))
    .filter((author) => author.family);
}

export function normalizeCrossrefWork(work: CrossrefWork, accessDate?: string): NormalizedSource {
  const rawAuthors: AuthorName[] = (work.author ?? []).map((author) => ({
    given: author.given,
    family: author.family,
    literal: !author.given && !author.family ? author.name : undefined,
  }));

  const year =
    datePartsYear(work.issued) ??
    datePartsYear(work['published-print']) ??
    datePartsYear(work['published-online']) ??
    datePartsYear(work.published) ??
    '';
  const doi = normalizeDoi(work.DOI);

  return {
    authors: toNormalizedAuthors(rawAuthors),
    year,
    title: stripMarkup(work.title?.[0]),
    journalTitle: stripMarkup(work['container-title']?.[0]),
    volume: collapseWhitespace(work.volume) || undefined,
    issue: collapseWhitespace(work.issue) || undefined,
    pages: normalizePages(work.page),
    articleNumber: collapseWhitespace(work['article-number']) || undefined,
    doi,
    url: collapseWhitespace(work.URL) || (doi ? `https://doi.org/${doi}` : undefined),
    accessDate,
  };
}

type OpenAlexWork = {
  title?: string;
  display_name?: string;
  publication_year?: number;
  authorships?: Array<{ author?: { display_name?: string } }>;
  primary_location?: { source?: { display_name?: string } };
  biblio?: { volume?: string; issue?: string; first_page?: string; last_page?: string };
  doi?: string;
};

function normalizeOpenAlexWork(work: OpenAlexWork, accessDate?: string): NormalizedSource {
  const authors = toNormalizedAuthors(
    (work.authorships ?? []).map((authorship) => parseStructuredAuthorName(authorship.author?.display_name) ?? {}),
  );

  const doi = normalizeDoi(work.doi);

  return {
    authors,
    year: work.publication_year ? String(work.publication_year) : '',
    title: stripMarkup(work.title ?? work.display_name),
    journalTitle: stripMarkup(work.primary_location?.source?.display_name),
    volume: collapseWhitespace(work.biblio?.volume) || undefined,
    issue: collapseWhitespace(work.biblio?.issue) || undefined,
    pages: normalizePageRange(work.biblio?.first_page, work.biblio?.last_page),
    doi,
    url: doi ? `https://doi.org/${doi}` : undefined,
    accessDate,
  };
}

function resolveOptions(options: EnrichmentOptions): FetchContext {
  return {
    fetchImpl: options.fetchImpl ?? fetch,
    timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    now: options.now ?? new Date(),
    extractPdfText: options.extractPdfText ?? defaultExtractPdfText,
  };
}

async function withTimeout<T>(
  context: FetchContext,
  run: (signal: AbortSignal) => Promise<T>,
): Promise<T | undefined> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), context.timeoutMs);

  try {
    return await run(controller.signal);
  } catch {
    return undefined;
  } finally {
    clearTimeout(timeoutId);
  }
}

async function requestJson<T>(url: string, context: FetchContext): Promise<T | undefined> {
  return withTimeout(context, async (signal) => {
    const response = await context.fetchImpl(url, {
      headers: {
        Accept: 'application/json',
        'User-Agent': USER_AGENT,
      },
      signal,
    });

    return response.ok ? ((await response.json()) as T) : undefined;
  });
}

async function fetchCrossrefByDoi(
  doi: string,
  context: FetchContext,
): Promise<NormalizedSource | undefined> {
  const body = await requestJson<{ message?: CrossrefWork }>(
    `https://api.crossref.org/works/${encodeURIComponent(doi)}`,
    context,
  );

  return body?.message
    ? normalizeCrossrefWork(body.message, formatAccessDate(context.now))
    : undefined;
}

async function fetchOpenAlexByDoi(
  doi: string,
  context: FetchContext,
): Promise<NormalizedSource | undefined> {
  const body = await requestJson<OpenAlexWork>(
    `https://api.openalex.org/works/https://doi.org/${doi}`,
    context,
  );

  return body ? normalizeOpenAlexWork(body, formatAccessDate(context.now)) : undefined;
}

function isAllowedPublisherUrl(url: string): boolean {
  if (!url) {
    return true;
  }

  try {
    const parsed = new URL(url);

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }

    const host = parsed.hostname.toLowerCase();
    const isPrivateLiteral =
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host === '::1' ||
      host === '[::1]' ||
      /^(127|10|0)\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^169\.254\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host);

    return !isPrivateLiteral;
  } catch {
    return false;
  }
}

async function readLimitedPdfBytes(
  response: Response,
  maxBytes: number,
): Promise<Buffer | undefined> {
  const declaredLength = Number(response.headers.get('content-length'));

  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    return undefined;
  }

  if (!response.body) {
    return undefined;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  for (;;) {
    const { done, value } = await reader.read();

    if (done) {
      return Buffer.concat(chunks);
    }

    total += value.byteLength;

    if (total > maxBytes) {
      await reader.cancel();
      return undefined;
    }

    chunks.push(value);
  }
}

function redirectTarget(response: Response, currentUrl: string): string | undefined {
  if (response.status < 300 || response.status >= 400) {
    return undefined;
  }

  const location = response.headers.get('location');

  if (!location) {
    return undefined;
  }

  try {
    return new URL(location, currentUrl).toString();
  } catch {
    return undefined;
  }
}

/**
 * Follows redirects one hop at a time so every target URL is checked before
 * the server connects to it.
 */
async function fetchPublisherPdfTarget(
  doi: string,
  context: FetchContext,
  signal: AbortSignal,
): Promise<Response | undefined> {
  let url = `https://doi.org/${doi}`;

  for (let redirects = 0; ; redirects += 1) {
    if (!isAllowedPublisherUrl(url)) {
      return undefined;
    }

    const response = await context.fetchImpl(url, {
      headers: {
        Accept: 'application/pdf,*/*;q=0.8',
        'User-Agent': USER_AGENT,
      },
      redirect: 'manual',
      signal,
    });
    const target = redirectTarget(response, url);

    if (!target) {
      return response;
    }

    if (redirects >= MAX_PUBLISHER_REDIRECTS) {
      return undefined;
    }

    url = target;
  }
}

/**
 * Last-resort authoritative source: the publisher PDF that the DOI resolves
 * to. Used only when APIs still miss authors or pages.
 */
async function fetchPublisherPdfRecord(
  doi: string,
  context: FetchContext,
): Promise<NormalizedSource | undefined> {
  return withTimeout(context, async (signal) => {
    const response = await fetchPublisherPdfTarget(doi, context, signal);

    if (!response) {
      return undefined;
    }

    if (!response.ok || !/application\/pdf/i.test(response.headers.get('content-type') ?? '')) {
      return undefined;
    }

    if (!isAllowedPublisherUrl(response.url)) {
      return undefined;
    }

    const buffer = await readLimitedPdfBytes(response, MAX_PDF_BYTES);

    if (!buffer || buffer.subarray(0, 5).toString('latin1') !== '%PDF-') {
      return undefined;
    }

    const parsed = parsePublisherPdfText(await context.extractPdfText(buffer));
    const authors = toNormalizedAuthors(parsed.authors);

    if (authors.length === 0 && !parsed.pages) {
      return undefined;
    }

    return {
      authors,
      year: '',
      title: '',
      journalTitle: '',
      pages: parsed.pages,
      doi,
      url: response.url || `https://doi.org/${doi}`,
      accessDate: formatAccessDate(context.now),
    };
  });
}

function mergeNormalized(
  primary: NormalizedSource | undefined,
  fallback: NormalizedSource | undefined,
): NormalizedSource | undefined {
  if (!primary) {
    return fallback;
  }

  if (!fallback) {
    return primary;
  }

  return {
    authors: primary.authors.length > 0 ? primary.authors : fallback.authors,
    year: primary.year || fallback.year,
    title: primary.title || fallback.title,
    journalTitle: primary.journalTitle || fallback.journalTitle,
    volume: primary.volume ?? fallback.volume,
    issue: primary.issue ?? fallback.issue,
    pages: primary.pages ?? fallback.pages,
    articleNumber: primary.articleNumber ?? fallback.articleNumber,
    doi: primary.doi ?? fallback.doi,
    url: primary.url ?? fallback.url,
    accessDate: primary.accessDate ?? fallback.accessDate,
  };
}

function isIncomplete(record: NormalizedSource): boolean {
  return (
    record.authors.length === 0 ||
    !record.year ||
    !record.title ||
    !record.journalTitle ||
    !record.volume ||
    !record.issue ||
    (!record.pages && !record.articleNumber)
  );
}

function needsPublisherFallback(record: NormalizedSource | undefined): boolean {
  if (!record) {
    return true;
  }

  return record.authors.length === 0 || (!record.pages && !record.articleNumber);
}

function mergePublisherFallback(
  record: NormalizedSource | undefined,
  pdf: NormalizedSource,
): NormalizedSource {
  if (!record) {
    return pdf;
  }

  return {
    ...record,
    // A publisher PDF lists the full byline; prefer it when it has more authors.
    authors: pdf.authors.length > record.authors.length ? pdf.authors : record.authors,
    pages: record.pages ?? pdf.pages,
    url: record.url ?? pdf.url,
    accessDate: record.accessDate ?? pdf.accessDate,
  };
}

type CacheEntry = {
  record: NormalizedSource | undefined;
  expiresAt: number;
};

const enrichmentCache = new Map<string, CacheEntry>();

/** Clears cached DOI lookups (used by tests). */
export function clearEnrichmentCache() {
  enrichmentCache.clear();
}

function readCachedRecord(doi: string, now: number): CacheEntry | undefined {
  const entry = enrichmentCache.get(doi);

  if (!entry) {
    return undefined;
  }

  if (entry.expiresAt <= now) {
    enrichmentCache.delete(doi);
    return undefined;
  }

  return entry;
}

function writeCachedRecord(doi: string, record: NormalizedSource | undefined, now: number) {
  enrichmentCache.delete(doi);
  enrichmentCache.set(doi, { record, expiresAt: now + ENRICHMENT_CACHE_TTL_MS });

  while (enrichmentCache.size > MAX_ENRICHMENT_CACHE_ENTRIES) {
    const oldestKey = enrichmentCache.keys().next().value;

    if (oldestKey === undefined) {
      break;
    }

    enrichmentCache.delete(oldestKey);
  }
}

/**
 * Crossref first, OpenAlex next, then the publisher PDF when authors or pages
 * are still missing. Results are cached per DOI for ten minutes so repeated
 * searches do not repeat the same external requests.
 */
async function resolveRecord(
  doi: string,
  options: EnrichmentOptions,
): Promise<NormalizedSource | undefined> {
  const context = resolveOptions(options);
  const cacheKey = doi.toLowerCase();
  const cached = readCachedRecord(cacheKey, context.now.getTime());

  if (cached) {
    return cached.record;
  }

  const crossref = await fetchCrossrefByDoi(doi, context);
  let record = crossref;

  if (!record || isIncomplete(record)) {
    const openAlex = await fetchOpenAlexByDoi(doi, context);
    record = mergeNormalized(record, openAlex);
  }

  if (needsPublisherFallback(record)) {
    const pdf = await fetchPublisherPdfRecord(doi, context);

    if (pdf) {
      record = mergePublisherFallback(record, pdf);
    }
  }

  writeCachedRecord(cacheKey, record, context.now.getTime());
  return record;
}

function mergeIntoSource(
  base: AcademicSource,
  record: NormalizedSource | undefined,
  doi: string,
): AcademicSource {
  const authors =
    record && record.authors.length > 0
      ? record.authors.map((author) => ({
          family: author.family || undefined,
          given: author.given || undefined,
        }))
      : sanitizeAuthors(base.authors);
  const year = record?.year ? Number(record.year) : undefined;

  return {
    ...base,
    authors,
    title: record?.title || base.title,
    year: year && Number.isFinite(year) ? year : base.year,
    containerTitle: record?.journalTitle || base.containerTitle,
    volume: record?.volume ?? base.volume,
    issue: record?.issue ?? base.issue,
    pages: normalizePages(record?.pages ?? base.pages),
    articleNumber: record?.articleNumber ?? base.articleNumber,
    doi,
    accessDate: base.accessDate ?? record?.accessDate,
    url: base.url || record?.url || `https://doi.org/${doi}`,
  };
}

/**
 * Resolves a DOI against Crossref, then OpenAlex, and fills only the fields
 * the search provider left empty. Never uses affiliation strings as authors.
 */
export async function enrichSource(
  source: AcademicSource,
  options: EnrichmentOptions = {},
): Promise<AcademicSource> {
  const base: AcademicSource = {
    ...source,
    authors: sanitizeAuthors(source.authors),
    pages: normalizePages(source.pages),
  };
  const doi = extractDoi(source.doi, source.url);

  if (!doi) {
    return base;
  }

  const record = await resolveRecord(doi, options);
  return mergeIntoSource(base, record, normalizeDoi(record?.doi) ?? doi);
}

export async function enrichSources(
  sources: AcademicSource[],
  options: EnrichmentOptions = {},
): Promise<AcademicSource[]> {
  return Promise.all(
    sources.map(async (source) => {
      try {
        return await enrichSource(source, options);
      } catch {
        return { ...source, authors: sanitizeAuthors(source.authors) };
      }
    }),
  );
}

/** Builds a complete source straight from a DOI (used when the query contains one). */
export async function lookupDoiSource(
  doi: string,
  options: EnrichmentOptions = {},
): Promise<AcademicSource | undefined> {
  const cleanDoi = normalizeDoi(doi);

  if (!cleanDoi) {
    return undefined;
  }

  const record = await resolveRecord(cleanDoi, options);

  if (!record || !record.title) {
    return undefined;
  }

  const empty: AcademicSource = {
    id: cleanDoi,
    provider: 'crossref',
    title: '',
    authors: [],
    doi: cleanDoi,
    url: `https://doi.org/${cleanDoi}`,
  };

  return mergeIntoSource(empty, record, cleanDoi);
}
