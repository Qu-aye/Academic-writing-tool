import crypto from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import express, { type NextFunction, type Request, type Response } from 'express';
import mongoose from 'mongoose';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { generateCitation } from '../services/citationGeneration';
import {
  clearEnrichmentCache,
  enrichSource,
  normalizeCrossrefWork,
} from '../services/citationEnrichment';
import {
  buildHarvardReference,
  extractDoi,
  normalizeDoi,
  sanitizeAuthors,
} from '../shared/citationCore';
import { parsePublisherPdfText } from '../services/publisherPdf';
import { sanitizeHtml } from '../services/htmlSanitizer';
import { UserModel, normalizeSubscriptionStatus } from '../models/User';
import { DocumentModel } from '../models/Document';
import { WorkspaceModel } from '../models/Workspace';
import { requireSearchEntitlement } from '../middleware/searchEntitlement';
import { assertFileSignature } from '../services/documentParsing';
import { documentsRouter, parsePagination } from '../routes/documents';
import { validateEnv } from '../config/env';
import { buildCorsOptions } from '../app';
import {
  buildCheckoutCallbackUrl,
  describePaystackEventUpdate,
  verifySignature,
} from '../routes/paystackWebhooks';
import {
  academicSourceSchema,
  citationsSchema,
  describeCitationIssue,
} from '../schemas/citations';
import type { AcademicSource } from '../types';

beforeEach(() => {
  clearEnrichmentCache();
});

const source: AcademicSource = {
  id: '10.1000/example',
  provider: 'crossref',
  title: '  "Adaptation and Evidence."  ',
  authors: [{ given: 'Ada', family: 'Lovelace' }],
  year: 2024,
  containerTitle: 'Journal of Examples',
  doi: '10.1000/example',
};

describe('generateCitation', () => {
  it('normalizes quoting and trailing punctuation in titles', () => {
    const result = generateCitation([source], 'harvard-ctr');

    expect(result.bibliographyString).toContain('‘Adaptation and evidence’');
    expect(result.bibliographyString).not.toContain('Evidence..');
  });

  it('escapes HTML instead of injecting it', () => {
    const unsafe: AcademicSource = {
      ...source,
      title: '<script>alert(1)</script>Ownership',
    };

    const result = generateCitation([unsafe], 'apa');

    expect(result.bibliographyString).toContain('&lt;script&gt;');
    expect(result.bibliographyString).not.toContain('<script>');
  });

  it('numbers Vancouver references in order', () => {
    const second: AcademicSource = {
      ...source,
      id: '10.1000/second',
      title: 'Second Paper',
      authors: [{ given: 'Alan', family: 'Turing' }],
    };

    const result = generateCitation([source, second], 'vancouver');

    expect(result.bibliographyString.startsWith('1. ')).toBe(true);
    expect(result.bibliographyString).toContain('<br><br>2. ');
  });

  it('filters by a year range', () => {
    const older: AcademicSource = { ...source, id: 'old', year: 1990 };

    const result = generateCitation([source, older], 'apa', '2020–2024');

    expect(result.sourceCount).toBe(1);
    expect(result.bibliographyString).not.toContain('Lovelace (1990)');
  });

  it('falls back to Harvard for an unknown style', () => {
    const result = generateCitation([source], 'chicago' as never);

    expect(result.bibliographyString).toContain('(2024)');
  });

  it('formats a complete Harvard Cite Them Right journal article', () => {
    const article: AcademicSource = {
      id: '10.18535/jmscr/v7i6.85',
      provider: 'crossref',
      title:
        'Psychiatric Morbidity among Geriatric Patients Attending Psychiatric OPD of Tertiary Care Hospital',
      authors: [
        { given: 'R. S.', family: 'Manhas' },
        { given: 'G. S.', family: 'Manhas' },
        { given: 'A.', family: 'Manhas' },
        { given: 'J. R.', family: 'Thappa' },
        { given: 'R.', family: 'Akhter' },
        { given: 'R.', family: 'Sharma' },
      ],
      year: 2019,
      containerTitle: 'Journal of Medical Science And clinical Research',
      volume: '7',
      issue: '6',
      pages: '491-497',
      doi: '10.18535/jmscr/v7i6.85',
    };

    const result = generateCitation([article], 'harvard-ctr');

    expect(result.bibliographyString).toBe(
      'Manhas, R.S., Manhas, G.S., Manhas, A., Thappa, J.R., Akhter, R. and Sharma, R. (2019) ‘Psychiatric morbidity among geriatric patients attending psychiatric OPD of tertiary care hospital’, <i>Journal of Medical Science and Clinical Research</i>, 7(6), pp. 491–497. Available at: https://doi.org/10.18535/jmscr/v7i6.85.',
    );
  });

  it('falls back to an access date when no DOI exists', () => {
    const result = generateCitation(
      [
        {
          ...source,
          doi: undefined,
          url: 'https://example.org/paper',
          accessDate: '18 December 2026',
        },
      ],
      'harvard-ctr',
    );

    expect(result.bibliographyString).toContain(
      '. Available at: https://example.org/paper (Accessed: 18 December 2026).',
    );
  });
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('citation metadata enrichment', () => {
  const crossrefMessage = {
    DOI: '10.18535/jmscr/v7i6.85',
    URL: 'https://doi.org/10.18535/jmscr/v7i6.85',
    title: [
      'Psychiatric Morbidity among Geriatric Patients Attending Psychiatric OPD of Tertiary Care Hospital',
    ],
    'container-title': ['Journal of Medical Science And clinical Research'],
    author: [
      { given: 'R. S.', family: 'Manhas' },
      { given: 'G. S.', family: 'Manhas' },
      { given: 'A.', family: 'Manhas' },
      { given: 'J. R.', family: 'Thappa' },
      { given: 'R.', family: 'Akhter' },
      { given: 'R.', family: 'Sharma' },
    ],
    issued: { 'date-parts': [[2019]] },
    volume: '7',
    issue: '6',
    page: '491-497',
  };

  it('extracts and normalizes DOIs from text, URLs and prefixes', () => {
    expect(extractDoi('See doi:10.18535/jmscr/v7i6.85 for details')).toBe(
      '10.18535/jmscr/v7i6.85',
    );
    expect(normalizeDoi('https://dx.doi.org/10.1000/abc')).toBe('10.1000/abc');
    expect(normalizeDoi('doi: 10.1000/abc.')).toBe('10.1000/abc');
    expect(extractDoi('no identifier here')).toBeUndefined();
  });

  it('removes country and affiliation noise from structured authors', () => {
    const cleaned = sanitizeAuthors([
      { literal: 'India' },
      { literal: 'Department of Psychiatry, Tertiary Care Hospital' },
      { given: 'R. S.', family: 'Manhas' },
      { given: 'R. S.', family: 'Manhas' },
      { literal: 'USA' },
      { literal: 'et al.' },
    ]);

    expect(cleaned).toEqual([{ given: 'R. S.', family: 'Manhas' }]);
  });

  it('normalizes a Crossref work into the strict schema', () => {
    const normalized = normalizeCrossrefWork(crossrefMessage);

    expect(normalized.authors).toHaveLength(6);
    expect(normalized.authors[0]).toEqual({ family: 'Manhas', given: 'R. S.' });
    expect(normalized.volume).toBe('7');
    expect(normalized.issue).toBe('6');
    expect(normalized.pages).toBe('491–497');
    expect(normalized.doi).toBe('10.18535/jmscr/v7i6.85');
  });

  it('enriches a thin search result from Crossref by DOI', async () => {
    const requested: string[] = [];
    const fakeFetch = (async (input: RequestInfo | URL) => {
      requested.push(String(input));
      return jsonResponse({ message: crossrefMessage });
    }) as typeof fetch;

    const enriched = await enrichSource(
      {
        id: '10.18535/jmscr/v7i6.85',
        provider: 'semantic-scholar',
        title: 'Psychiatric morbidity among geriatric patients',
        authors: [{ literal: 'India' }, { given: 'R. S.', family: 'Manhas' }],
        year: 2019,
        containerTitle: 'Journal of Medical Science And clinical Research',
        doi: 'doi: 10.18535/jmscr/v7i6.85',
      },
      { fetchImpl: fakeFetch, timeoutMs: 200 },
    );

    expect(requested[0]).toBe(
      'https://api.crossref.org/works/10.18535%2Fjmscr%2Fv7i6.85',
    );
    expect(enriched.authors).toHaveLength(6);
    expect(enriched.authors[0]).toEqual({ given: 'R. S.', family: 'Manhas' });
    expect(enriched.volume).toBe('7');
    expect(enriched.issue).toBe('6');
    expect(enriched.pages).toBe('491–497');
    expect(enriched.doi).toBe('10.18535/jmscr/v7i6.85');
  });

  it('falls back to OpenAlex when Crossref returns 404', async () => {
    const requested: string[] = [];
    const fakeFetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      requested.push(url);

      if (url.includes('api.crossref.org')) {
        return jsonResponse({}, 404);
      }

      return jsonResponse({
        title: 'Fallback Paper',
        publication_year: 2021,
        authorships: [{ author: { display_name: 'Ada Lovelace' } }],
        primary_location: { source: { display_name: 'Journal of Fallbacks' } },
        biblio: { volume: '3', issue: '2', first_page: '10', last_page: '20' },
        doi: 'https://doi.org/10.1000/fallback',
      });
    }) as typeof fetch;

    const enriched = await enrichSource(
      {
        id: '10.1000/fallback',
        provider: 'openalex',
        title: 'Fallback Paper',
        authors: [],
        doi: '10.1000/fallback',
      },
      { fetchImpl: fakeFetch, timeoutMs: 200 },
    );

    expect(requested.some((url) => url.includes('api.openalex.org/works/'))).toBe(true);
    expect(enriched.authors).toEqual([{ family: 'Lovelace', given: 'Ada' }]);
    expect(enriched.volume).toBe('3');
    expect(enriched.issue).toBe('2');
    expect(enriched.pages).toBe('10–20');
    expect(enriched.containerTitle).toBe('Journal of Fallbacks');
  });

  it('caches a DOI result and refetches it only after the TTL expires', async () => {
    let calls = 0;
    const fakeFetch = (async () => {
      calls += 1;
      return jsonResponse({ message: crossrefMessage });
    }) as typeof fetch;
    const start = new Date('2026-12-18T12:00:00Z');
    const input: AcademicSource = {
      id: '10.18535/jmscr/v7i6.85',
      provider: 'crossref',
      title: 'Thin title',
      authors: [],
      doi: '10.18535/jmscr/v7i6.85',
    };

    const first = await enrichSource(input, { fetchImpl: fakeFetch, now: start });
    const second = await enrichSource(
      { ...input, doi: '10.18535/JMSCR/v7i6.85' },
      { fetchImpl: fakeFetch, now: new Date(start.getTime() + 60_000) },
    );

    expect(calls).toBe(1);
    expect(first.authors).toHaveLength(6);
    expect(second.authors).toHaveLength(6);
    expect(second.pages).toBe('491–497');

    const third = await enrichSource(input, {
      fetchImpl: fakeFetch,
      now: new Date(start.getTime() + 11 * 60_000),
    });

    expect(calls).toBe(2);
    expect(third.pages).toBe('491–497');
  });

  it('sanitizes authors without network calls when no DOI exists', async () => {
    let called = false;
    const fakeFetch = (async () => {
      called = true;
      return jsonResponse({});
    }) as typeof fetch;

    const enriched = await enrichSource(
      {
        id: 'no-doi',
        provider: 'pubmed',
        title: 'No DOI Paper',
        authors: [{ literal: 'India' }, { given: 'Ada', family: 'Lovelace' }],
      },
      { fetchImpl: fakeFetch },
    );

    expect(called).toBe(false);
    expect(enriched.authors).toEqual([{ given: 'Ada', family: 'Lovelace' }]);
  });
});

describe('publisher PDF fallback', () => {
  const firstPageText = `
Rameshwar S Manhas et al JMSCR Volume 07 Issue 06 June 2019 Page 491
JMSCR Vol||07||Issue||06||Page 491-497||June
2019
Original Research Article
Psychiatric Morbidity among Geriatric Patients Attending Psychiatric OPD
of Tertiary Care Hospital

Authors
Rameshwar S Manhas
1
,
 
Gaurav S Manhas
2*
, Angli Manhas
3
, Jagdish R Thappa
4 
Rukhsana Akhter
5
,
 
Rishabh Sharma
6 
1
Senior Resident, Department of Psychiatry, Government Medical College, Jammu, J&K, India 
2
Resident, Department of Radiodiagnosis, Government Medical College Jammu, J&K, India
`;

  const corruptCrossrefMessage = {
    DOI: '10.18535/jmscr/v7i6.85',
    URL: 'https://doi.org/10.18535/jmscr/v7i6.85',
    title: [
      'Psychiatric Morbidity among Geriatric Patients Attending Psychiatric OPD of Tertiary Care Hospital',
    ],
    'container-title': ['Journal of Medical Science And clinical Research'],
    author: [
      {
        name: 'Senior Resident, Department of Psychiatry, Government Medical College, Jammu, J&K, India',
      },
      { given: 'Rameshwar S', family: 'Manhas' },
    ],
    issued: { 'date-parts': [[2019]] },
    volume: '7',
    issue: '6',
  };

  const partialOpenAlexWork = {
    title:
      'Psychiatric Morbidity among Geriatric Patients Attending Psychiatric OPD of Tertiary Care Hospital',
    publication_year: 2019,
    authorships: [{ author: { display_name: 'Rameshwar Singh Manhas' } }],
    primary_location: { source: { display_name: 'Journal of Medical Science And clinical Research' } },
    biblio: { volume: '7', issue: '6', first_page: null, last_page: null },
    doi: 'https://doi.org/10.18535/jmscr/v7i6.85',
  };

  const expectedAuthors = [
    { given: 'Rameshwar S', family: 'Manhas' },
    { given: 'Gaurav S', family: 'Manhas' },
    { given: 'Angli', family: 'Manhas' },
    { given: 'Jagdish R', family: 'Thappa' },
    { given: 'Rukhsana', family: 'Akhter' },
    { given: 'Rishabh', family: 'Sharma' },
  ];

  function createFallbackFetch(requested: string[]) {
    return (async (input: RequestInfo | URL) => {
      const url = String(input);
      requested.push(url);

      if (url.includes('api.crossref.org')) {
        return jsonResponse({ message: corruptCrossrefMessage });
      }

      if (url.includes('api.openalex.org')) {
        return jsonResponse(partialOpenAlexWork);
      }

      if (url === 'https://doi.org/10.18535/jmscr/v7i6.85') {
        return new Response('%PDF-1.4 fake pdf bytes', {
          status: 200,
          headers: { 'Content-Type': 'application/pdf' },
        });
      }

      return jsonResponse({}, 404);
    }) as typeof fetch;
  }

  it('parses the full byline and page range from the publisher PDF text', () => {
    const parsed = parsePublisherPdfText(firstPageText);

    expect(parsed.pages).toBe('491–497');
    expect(parsed.authors).toEqual(expectedAuthors);
  });

  it('completes the real incomplete DOI record from the publisher PDF', async () => {
    const requested: string[] = [];
    const fakeFetch = createFallbackFetch(requested);

    const enriched = await enrichSource(
      {
        id: '10.18535/jmscr/v7i6.85',
        provider: 'semantic-scholar',
        title:
          'Psychiatric Morbidity among Geriatric Patients Attending Psychiatric OPD of Tertiary Care Hospital',
        authors: [{ literal: 'India' }, { given: 'R. S.', family: 'Manhas' }],
        year: 2019,
        containerTitle: 'Journal of Medical Science And clinical Research',
        doi: '10.18535/jmscr/v7i6.85',
      },
      {
        fetchImpl: fakeFetch,
        extractPdfText: async () => firstPageText,
        timeoutMs: 200,
      },
    );

    expect(requested).toContain('https://doi.org/10.18535/jmscr/v7i6.85');
    expect(enriched.authors).toEqual(expectedAuthors);
    expect(enriched.volume).toBe('7');
    expect(enriched.issue).toBe('6');
    expect(enriched.pages).toBe('491–497');
    expect(enriched.doi).toBe('10.18535/jmscr/v7i6.85');
    expect(buildHarvardReference(enriched)).toBe(
      'Manhas, R.S., Manhas, G.S., Manhas, A., Thappa, J.R., Akhter, R. and Sharma, R. (2019) ‘Psychiatric morbidity among geriatric patients attending psychiatric OPD of tertiary care hospital’, <i>Journal of Medical Science and Clinical Research</i>, 7(6), pp. 491–497. Available at: https://doi.org/10.18535/jmscr/v7i6.85.',
    );
  });

  it('caches the publisher PDF fallback so repeated lookups reuse it', async () => {
    const requested: string[] = [];
    const fakeFetch = createFallbackFetch(requested);
    const input: AcademicSource = {
      id: '10.18535/jmscr/v7i6.85',
      provider: 'semantic-scholar',
      title:
        'Psychiatric Morbidity among Geriatric Patients Attending Psychiatric OPD of Tertiary Care Hospital',
      authors: [],
      year: 2019,
      containerTitle: 'Journal of Medical Science And clinical Research',
      doi: '10.18535/jmscr/v7i6.85',
    };
    const options = {
      fetchImpl: fakeFetch,
      extractPdfText: async () => firstPageText,
      timeoutMs: 200,
    };

    const first = await enrichSource(input, options);
    const second = await enrichSource(input, options);

    expect(second.authors).toEqual(first.authors);
    expect(second.pages).toBe('491–497');
    expect(requested.filter((url) => url.includes('api.crossref.org'))).toHaveLength(1);
    expect(requested.filter((url) => url.includes('api.openalex.org'))).toHaveLength(1);
    expect(requested.filter((url) => url.startsWith('https://doi.org/'))).toHaveLength(1);
  });

  it('does not request the publisher PDF when authors and pages are present', async () => {
    const requested: string[] = [];
    const fakeFetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      requested.push(url);
      return jsonResponse({
        message: {
          ...corruptCrossrefMessage,
          author: [{ given: 'Ada', family: 'Lovelace' }],
          page: '10-20',
        },
      });
    }) as typeof fetch;

    await enrichSource(
      {
        id: '10.1000/complete',
        provider: 'crossref',
        title: 'Complete Paper',
        authors: [],
        doi: '10.1000/complete',
      },
      { fetchImpl: fakeFetch, extractPdfText: async () => firstPageText },
    );

    expect(requested.some((url) => url.startsWith('https://doi.org/'))).toBe(false);
  });

  it('ignores a DOI target that is not a PDF or points to a private host', async () => {
    const privateTarget = new Response('%PDF-1.4 fake', {
      headers: { 'Content-Type': 'application/pdf' },
    });
    Object.defineProperty(privateTarget, 'url', { value: 'http://127.0.0.1/paper.pdf' });

    for (const target of [
      new Response('<html></html>', { headers: { 'Content-Type': 'text/html' } }),
      privateTarget,
    ]) {
      const fakeFetch = (async (input: RequestInfo | URL) => {
        const url = String(input);

        if (url.includes('api.crossref.org') || url.includes('api.openalex.org')) {
          return jsonResponse({}, 404);
        }

        return target;
      }) as typeof fetch;

      const enriched = await enrichSource(
        {
          id: '10.1000/no-pdf',
          provider: 'crossref',
          title: 'No PDF',
          authors: [],
          doi: '10.1000/no-pdf',
        },
        { fetchImpl: fakeFetch, extractPdfText: async () => firstPageText, timeoutMs: 200 },
      );

      expect(enriched.authors).toEqual([]);
      expect(enriched.pages).toBeUndefined();
    }
  });

  it('does not follow a DOI redirect to a private host', async () => {
    const requested: string[] = [];
    const fakeFetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      requested.push(url);

      if (url.includes('api.crossref.org') || url.includes('api.openalex.org')) {
        return jsonResponse({}, 404);
      }

      return new Response(null, {
        status: 302,
        headers: { Location: 'http://127.0.0.1/paper.pdf' },
      });
    }) as typeof fetch;

    const enriched = await enrichSource(
      {
        id: '10.1000/private-redirect',
        provider: 'crossref',
        title: 'Private Redirect',
        authors: [],
        doi: '10.1000/private-redirect',
      },
      { fetchImpl: fakeFetch, extractPdfText: async () => firstPageText, timeoutMs: 200 },
    );

    expect(requested).toEqual([
      'https://api.crossref.org/works/10.1000%2Fprivate-redirect',
      'https://api.openalex.org/works/https://doi.org/10.1000/private-redirect',
      'https://doi.org/10.1000/private-redirect',
    ]);
    expect(enriched.authors).toEqual([]);
    expect(enriched.pages).toBeUndefined();
  });

  it('follows a DOI redirect to another public host', async () => {
    const requested: string[] = [];
    const fakeFetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      requested.push(url);

      if (url.includes('api.crossref.org') || url.includes('api.openalex.org')) {
        return jsonResponse({}, 404);
      }

      if (url === 'https://doi.org/10.1000/redirect') {
        return new Response(null, {
          status: 302,
          headers: { Location: 'https://publisher.example/paper.pdf' },
        });
      }

      if (url === 'https://publisher.example/paper.pdf') {
        return new Response('%PDF-1.4 fake', {
          headers: { 'Content-Type': 'application/pdf' },
        });
      }

      return jsonResponse({}, 404);
    }) as typeof fetch;

    const enriched = await enrichSource(
      {
        id: '10.1000/redirect',
        provider: 'crossref',
        title: 'Redirected PDF',
        authors: [],
        doi: '10.1000/redirect',
      },
      {
        fetchImpl: fakeFetch,
        extractPdfText: async () => firstPageText,
        timeoutMs: 200,
      },
    );

    expect(requested).toContain('https://publisher.example/paper.pdf');
    expect(enriched.authors).toEqual(expectedAuthors);
    expect(enriched.pages).toBe('491–497');
  });

  it('rejects a publisher PDF larger than the download limit', async () => {
    let extractCalled = false;
    const oversized = new Uint8Array(10 * 1024 * 1024 + 1);
    oversized.set([0x25, 0x50, 0x44, 0x46, 0x2d]);
    const fakeFetch = (async (input: RequestInfo | URL) => {
      const url = String(input);

      if (url.includes('api.crossref.org') || url.includes('api.openalex.org')) {
        return jsonResponse({}, 404);
      }

      return new Response(oversized, {
        headers: { 'Content-Type': 'application/pdf' },
      });
    }) as typeof fetch;

    const enriched = await enrichSource(
      {
        id: '10.1000/oversized',
        provider: 'crossref',
        title: 'Oversized PDF',
        authors: [],
        doi: '10.1000/oversized',
      },
      {
        fetchImpl: fakeFetch,
        extractPdfText: async () => {
          extractCalled = true;
          return firstPageText;
        },
        timeoutMs: 200,
      },
    );

    expect(extractCalled).toBe(false);
    expect(enriched.authors).toEqual([]);
    expect(enriched.pages).toBeUndefined();
  });

  it('stops waiting when the PDF download times out', async () => {
    const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);

      if (url.includes('api.crossref.org') || url.includes('api.openalex.org')) {
        return jsonResponse({}, 404);
      }

      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('%PDF-1.4'));
          init?.signal?.addEventListener('abort', () => {
            controller.error(new Error('Download aborted.'));
          });
        },
      });

      return new Response(stream, {
        headers: { 'Content-Type': 'application/pdf' },
      });
    }) as typeof fetch;

    const enriched = await enrichSource(
      {
        id: '10.1000/slow-download',
        provider: 'crossref',
        title: 'Slow PDF',
        authors: [],
        doi: '10.1000/slow-download',
      },
      { fetchImpl: fakeFetch, extractPdfText: async () => firstPageText, timeoutMs: 50 },
    );

    expect(enriched.authors).toEqual([]);
    expect(enriched.pages).toBeUndefined();
  });
});

describe('citation payload validation', () => {
  const storedSource = {
    id: '10.1000/example',
    provider: 'crossref' as const,
    title: 'Adaptation and Evidence',
    authors: [{ given: 'Ada', family: 'Lovelace' }, { literal: 'The Example Group' }],
    year: 2024,
    containerTitle: 'Journal of Examples',
    volume: '12',
    issue: '3',
    pages: '45-60',
    articleNumber: 'e12345',
    accessDate: '18 December 2026',
    doi: '10.1000/example',
    url: 'https://doi.org/10.1000/example',
    abstract: 'A short abstract.',
    pubmedId: '12345678',
    semanticScholarId: 'abc123',
  };

  it('accepts a citation source with every field set', () => {
    const result = academicSourceSchema.safeParse(storedSource);

    expect(result.success).toBe(true);
  });

  it('accepts a source with only the required fields', () => {
    const result = citationsSchema.safeParse([
      {
        id: 'pubmed-1',
        provider: 'pubmed',
        title: 'Minimal Record',
        authors: [],
      },
    ]);

    expect(result.success).toBe(true);
  });

  it('rejects an unknown provider instead of stripping it', () => {
    const result = academicSourceSchema.safeParse({
      ...storedSource,
      provider: 'google-scholar',
    });

    expect(result.success).toBe(false);
  });

  it('rejects a non-integer or out-of-range year', () => {
    expect(academicSourceSchema.safeParse({ ...storedSource, year: 1200 }).success).toBe(false);
    expect(academicSourceSchema.safeParse({ ...storedSource, year: 2024.5 }).success).toBe(false);
    expect(academicSourceSchema.safeParse({ ...storedSource, year: '2024' }).success).toBe(false);
  });

  it('rejects a URL that cannot be parsed', () => {
    const result = academicSourceSchema.safeParse({ ...storedSource, url: 'not a url' });

    expect(result.success).toBe(false);
  });

  it('rejects an empty title and an empty identifier', () => {
    expect(academicSourceSchema.safeParse({ ...storedSource, title: '   ' }).success).toBe(false);
    expect(academicSourceSchema.safeParse({ ...storedSource, id: '' }).success).toBe(false);
  });

  it('caps the number of stored citations', () => {
    const tooMany = Array.from({ length: 501 }, (_, index) => ({
      ...storedSource,
      id: `source-${index}`,
    }));

    expect(citationsSchema.safeParse(tooMany).success).toBe(false);
  });
});

describe('citation validation diagnostics', () => {
  const documentCitationsSchema = z.object({ citations: citationsSchema });

  function describeRejection(citations: unknown) {
    const result = documentCitationsSchema.safeParse({ citations });

    if (result.success) {
      throw new Error('Expected the citations payload to be rejected.');
    }

    return describeCitationIssue(result.error);
  }

  it('names the citation index and field that was rejected', () => {
    const issue = describeRejection([
      { id: 'first', provider: 'crossref', title: 'Valid' },
      { id: 'broken', provider: 'crossref', title: 'Broken URL', url: 'not a url' },
    ]);

    expect(issue?.citationIndex).toBe(1);
    expect(issue?.field).toBe('url');
    expect(issue?.error).toContain('Citation 2');
    expect(issue?.error).toContain('url');
  });

  it('reports nested fields such as an author name', () => {
    const issue = describeRejection([
      { id: 'broken', provider: 'crossref', title: 'Nested', authors: [{ given: 42 }] },
    ]);

    expect(issue?.citationIndex).toBe(0);
    expect(issue?.field).toBe('authors.0.given');
  });

  it('still identifies the citation when the entry itself is not an object', () => {
    const issue = describeRejection(['not an object']);

    expect(issue?.citationIndex).toBe(0);
    expect(issue?.error).toContain('Citation 1');
    expect(issue?.field).toBeUndefined();
  });

  it('describes a rejected citations array without an index', () => {
    const issue = describeRejection('not an array');

    expect(issue?.citationIndex).toBeUndefined();
    expect(issue?.error).toContain('citations payload');
  });

  it('leaves unrelated validation failures to the generic message', () => {
    const result = z.object({ title: z.string() }).safeParse({ title: 1 });

    if (result.success) {
      throw new Error('Expected the payload to be rejected.');
    }

    expect(describeCitationIssue(result.error)).toBeUndefined();
  });
});

describe('legacy subscription statuses', () => {
  it('maps retired Stripe statuses onto supported values', () => {
    expect(normalizeSubscriptionStatus('trialing')).toBe('active');
    expect(normalizeSubscriptionStatus('past_due')).toBe('canceled');
    expect(normalizeSubscriptionStatus('incomplete')).toBe('canceled');
    expect(normalizeSubscriptionStatus('unpaid')).toBe('canceled');
    expect(normalizeSubscriptionStatus(undefined)).toBe('none');
    expect(normalizeSubscriptionStatus('something-unknown')).toBe('none');
  });

  it('leaves supported values untouched', () => {
    expect(normalizeSubscriptionStatus('active')).toBe('active');
    expect(normalizeSubscriptionStatus('canceled')).toBe('canceled');
    expect(normalizeSubscriptionStatus('none')).toBe('none');
  });

  it('still validates and saves a document holding a legacy status', async () => {
    const user = new UserModel({ firebaseUid: 'legacy-user', subscriptionTier: 'premium' });
    user.set('subscriptionStatus', 'trialing');

    await user.validate();

    expect(user.subscriptionStatus).toBe('active');
  });
});

describe('sanitizeHtml', () => {
  it('removes scripts, styles and event handlers', () => {
    const dirty =
      '<p onclick="steal()">Keep me</p><script>alert(1)</script><style>p{}</style>';

    const clean = sanitizeHtml(dirty);

    expect(clean).toContain('Keep me');
    expect(clean).not.toContain('<script');
    expect(clean).not.toContain('alert(1)');
    expect(clean).not.toContain('onclick');
    expect(clean).not.toContain('<style');
  });

  it('neutralises javascript URLs but keeps safe links', () => {
    const dirty =
      '<a href="javascript:alert(1)">bad</a><a href="https://example.com">good</a>';

    const clean = sanitizeHtml(dirty);

    expect(clean).not.toContain('javascript:');
    expect(clean).toContain('href="https://example.com"');
  });

  it('keeps allowed formatting tags', () => {
    const html = '<p>Text <strong>bold</strong><br /><span style="font-size: 12pt">x</span></p>';

    expect(sanitizeHtml(html)).toContain('<strong>bold</strong>');
    expect(sanitizeHtml(html)).toContain('font-size: 12pt');
  });

  it('drops iframes and their content', () => {
    const clean = sanitizeHtml('<p>a</p><iframe src="https://evil.test"></iframe><p>b</p>');

    expect(clean).not.toContain('iframe');
    expect(clean).toContain('<p>a</p>');
    expect(clean).toContain('<p>b</p>');
  });

  it('blocks entity-encoded and whitespace-split script URLs', () => {
    const encoded = sanitizeHtml('<a href="&#106;avascript:alert(1)">x</a>');
    const split = sanitizeHtml('<a href="java\tscript:alert(1)">x</a>');

    expect(encoded).not.toContain('javascript:');
    expect(encoded).not.toContain('href');
    expect(split).not.toContain('href');
  });

  it('keeps only http, https, mailto and relative links', () => {
    const html = sanitizeHtml(
      '<a href="https://example.com" target="_blank">a</a><a href="mailto:a@b.test">b</a><a href="data:text/html,x">c</a>',
    );

    expect(html).toContain('href="https://example.com"');
    expect(html).toContain('href="mailto:a@b.test"');
    expect(html).not.toContain('data:');
    expect(html).not.toContain('target');
  });

  it('cannot be reassembled with nested blocked tags', () => {
    const clean = sanitizeHtml('<scr<script>ipt>alert(1)</script>');

    expect(clean.toLowerCase()).not.toContain('<script');
  });

  it('drops svg, unquoted handlers and unsafe style values', () => {
    const clean = sanitizeHtml(
      '<svg onload=alert(1)></svg><p onclick=alert(1) style="background-color: red; background-image: url(javascript:alert(1))">ok</p>',
    );

    expect(clean).not.toContain('<svg');
    expect(clean).not.toContain('onload');
    expect(clean).not.toContain('onclick');
    expect(clean).not.toContain('url(');
    expect(clean).toContain('background-color: red');
    expect(clean).toContain('>ok</p>');
  });
});

describe('upload file signature checks', () => {
  it('accepts files whose content matches the extension', () => {
    expect(() =>
      assertFileSignature('.pdf', Buffer.from('%PDF-1.7 test')),
    ).not.toThrow();
    expect(() =>
      assertFileSignature('.docx', Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00])),
    ).not.toThrow();
    expect(() =>
      assertFileSignature('.doc', Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])),
    ).not.toThrow();
    expect(() => assertFileSignature('.rtf', Buffer.from('{\\rtf1 hello'))).not.toThrow();
    expect(() => assertFileSignature('.txt', Buffer.from('plain text'))).not.toThrow();
  });

  it('rejects a renamed file and binary text', () => {
    expect(() => assertFileSignature('.pdf', Buffer.from('MZ executable'))).toThrow(
      'does not match its extension',
    );
    expect(() => assertFileSignature('.docx', Buffer.from('%PDF-1.7'))).toThrow();
    expect(() => assertFileSignature('.txt', Buffer.from([0x61, 0x00, 0x62]))).toThrow();
    expect(() => assertFileSignature('.exe', Buffer.from('MZ'))).toThrow('Unsupported file type');
    expect(() => assertFileSignature('.pdf', Buffer.alloc(0))).toThrow();
  });
});

describe('document pagination', () => {
  it('clamps the page, limit and invalid values', () => {
    expect(parsePagination(undefined, undefined)).toEqual({ page: 1, limit: 50 });
    expect(parsePagination('abc', 'xyz')).toEqual({ page: 1, limit: 50 });
    expect(parsePagination('-5', '1000')).toEqual({ page: 1, limit: 100 });
    expect(parsePagination('2.9', '0')).toEqual({ page: 2, limit: 1 });
    expect(parsePagination(1e12, 10)).toEqual({ page: 100000, limit: 10 });
  });
});

describe('environment validation', () => {
  const valid = {
    MONGODB_URI: 'mongodb://localhost/test',
    FIREBASE_SERVICE_ACCOUNT_JSON: '{}',
    NODE_ENV: 'production',
    CLIENT_ORIGIN: 'https://app.example.com',
    PORT: '4000',
  };

  it('accepts a complete configuration', () => {
    expect(() => validateEnv(valid)).not.toThrow();
  });

  it('rejects missing database and Firebase credentials', () => {
    expect(() => validateEnv({})).toThrow('MONGODB_URI');
    expect(() => validateEnv({ MONGODB_URI: valid.MONGODB_URI })).toThrow(
      'FIREBASE_SERVICE_ACCOUNT_JSON',
    );
  });

  it('requires CLIENT_ORIGIN in production only', () => {
    expect(() =>
      validateEnv({ ...valid, NODE_ENV: 'production', CLIENT_ORIGIN: '' }),
    ).toThrow('CLIENT_ORIGIN');
    expect(() => validateEnv({ ...valid, NODE_ENV: 'development', CLIENT_ORIGIN: '' })).not.toThrow();
  });

  it('rejects invalid numeric settings', () => {
    expect(() => validateEnv({ ...valid, PORT: 'abc' })).toThrow('PORT');
    expect(() => validateEnv({ ...valid, FREE_TIER_SEARCH_LIMIT: '-1' })).toThrow(
      'FREE_TIER_SEARCH_LIMIT',
    );
    expect(() => validateEnv({ ...valid, SEARCH_PROVIDER_TIMEOUT_MS: '1.5' })).toThrow(
      'SEARCH_PROVIDER_TIMEOUT_MS',
    );
  });
});

describe('CORS configuration', () => {
  function checkOrigin(options: ReturnType<typeof buildCorsOptions>, origin: string) {
    return new Promise<boolean>((resolve) => {
      options.origin(origin, (error, allow) => resolve(!error && allow === true));
    });
  }

  it('rejects unknown origins in production', async () => {
    const options = buildCorsOptions({
      NODE_ENV: 'production',
      CLIENT_ORIGIN: 'https://app.example.com/',
    });

    expect(await checkOrigin(options, 'https://app.example.com')).toBe(true);
    expect(await checkOrigin(options, 'https://evil.example.com')).toBe(false);
  });

  it('rejects every browser origin in production when the list is empty', async () => {
    const options = buildCorsOptions({ NODE_ENV: 'production', CLIENT_ORIGIN: '' });

    expect(await checkOrigin(options, 'https://evil.example.com')).toBe(false);
    expect(await checkOrigin(options, 'http://localhost:5173')).toBe(false);
  });

  it('allows any origin in development when the list is empty', async () => {
    const options = buildCorsOptions({ NODE_ENV: 'development', CLIENT_ORIGIN: '' });

    expect(await checkOrigin(options, 'http://localhost:5173')).toBe(true);
  });

  it('allows server-to-server calls without an Origin header', async () => {
    const options = buildCorsOptions({ NODE_ENV: 'production', CLIENT_ORIGIN: '' });

    expect(
      await new Promise<boolean>((resolve) => {
        options.origin(undefined, (error, allow) => resolve(!error && allow === true));
      }),
    ).toBe(true);
  });
});

describe('Paystack checkout callback', () => {
  it('returns to the subscription page on the first https origin', () => {
    expect(buildCheckoutCallbackUrl({ CLIENT_ORIGIN: 'https://app.example.com/' })).toBe(
      'https://app.example.com/subscription',
    );
    expect(
      buildCheckoutCallbackUrl({
        CLIENT_ORIGIN: 'https://app.example.com, https://other.example.com',
      }),
    ).toBe('https://app.example.com/subscription');
  });

  it('skips local or missing origins that Paystack cannot call back', () => {
    expect(buildCheckoutCallbackUrl({ CLIENT_ORIGIN: 'http://localhost:5173' })).toBeUndefined();
    expect(buildCheckoutCallbackUrl({ CLIENT_ORIGIN: 'http://app.example.com' })).toBeUndefined();
    expect(buildCheckoutCallbackUrl({ CLIENT_ORIGIN: '' })).toBeUndefined();
    expect(buildCheckoutCallbackUrl({})).toBeUndefined();
  });
});

describe('Paystack webhook signature', () => {
  const secret = 'sk_test_secret_123';
  const body = Buffer.from(JSON.stringify({ event: 'charge.success', data: {} }));
  const sign = (raw: Buffer, key: string) =>
    crypto.createHmac('sha512', key).update(raw).digest('hex');

  it('accepts the signature Paystack computes over the raw body', () => {
    expect(verifySignature(body, sign(body, secret), secret)).toBe(true);
  });

  it('rejects a missing, malformed or wrong signature', () => {
    expect(verifySignature(body, undefined, secret)).toBe(false);
    expect(verifySignature(body, 'not-hex', secret)).toBe(false);
    expect(verifySignature(body, sign(body, secret).slice(0, 20), secret)).toBe(false);
    expect(verifySignature(body, sign(body, 'other-secret'), secret)).toBe(false);
  });

  it('rejects a body changed after it was signed', () => {
    const signature = sign(body, secret);
    const tampered = Buffer.from(JSON.stringify({ event: 'charge.success', data: { id: 2 } }));

    expect(verifySignature(tampered, signature, secret)).toBe(false);
  });
});

describe('Paystack webhook plan updates', () => {
  it('activates the paid tier for a new charge and can create the user', () => {
    const update = describePaystackEventUpdate({
      event: 'charge.success',
      data: {
        customer: { customer_code: 'CUS_1' },
        subscription_code: 'SUB_1',
        metadata: { firebaseUid: 'uid-1', tier: 'team' },
      },
    });

    expect(update).toEqual({
      filter: { firebaseUid: 'uid-1' },
      update: {
        $set: {
          firebaseUid: 'uid-1',
          paystackCustomerId: 'CUS_1',
          paystackSubscriptionId: 'SUB_1',
          subscriptionTier: 'team',
          subscriptionStatus: 'active',
        },
      },
      upsert: true,
    });
  });

  it('falls back to the customer code and Premium when metadata is missing', () => {
    const update = describePaystackEventUpdate({
      event: 'charge.success',
      data: { customer: { customer_code: 'CUS_2' }, plan: { plan_code: 'PLAN_1' } },
    });

    expect(update?.filter).toEqual({ paystackCustomerId: 'CUS_2' });
    expect(update?.upsert).toBe(false);
    expect(update?.update).toEqual({
      $set: {
        paystackCustomerId: 'CUS_2',
        paystackSubscriptionId: 'PLAN_1',
        subscriptionTier: 'premium',
        subscriptionStatus: 'active',
      },
    });
  });

  it('marks a subscription active on create', () => {
    const update = describePaystackEventUpdate({
      event: 'subscription.create',
      data: {
        customer: { customer_code: 'CUS_1' },
        subscription_code: 'SUB_1',
        metadata: { firebaseUid: 'uid-1' },
      },
    });

    expect(update).toEqual({
      filter: { firebaseUid: 'uid-1' },
      update: {
        $set: {
          paystackCustomerId: 'CUS_1',
          paystackSubscriptionId: 'SUB_1',
          subscriptionStatus: 'active',
        },
      },
    });
  });

  it('cancels a plan when renewal stops', () => {
    const update = describePaystackEventUpdate({
      event: 'subscription.not_renew',
      data: { subscription_code: 'SUB_1' },
    });

    expect(update).toEqual({
      filter: { paystackSubscriptionId: 'SUB_1' },
      update: { $set: { subscriptionStatus: 'canceled' } },
    });
  });

  it('moves a disabled subscription back to free', () => {
    const update = describePaystackEventUpdate({
      event: 'subscription.disable',
      data: { subscription_code: 'SUB_1' },
    });

    expect(update).toEqual({
      filter: { paystackSubscriptionId: 'SUB_1' },
      update: { $set: { subscriptionTier: 'free', subscriptionStatus: 'canceled' } },
    });
  });

  it('ignores events that do not change a plan', () => {
    expect(describePaystackEventUpdate({ event: 'transfer.success', data: {} })).toBeNull();
  });
});

describe('queries with sanitizeFilter enabled', () => {
  beforeEach(() => {
    mongoose.set('sanitizeFilter', true);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    mongoose.set('sanitizeFilter', false);
  });

  it('lets a free user pass the search quota check', async () => {
    const collection = UserModel.collection as unknown as {
      findOne: (filter: Record<string, unknown>) => Promise<unknown>;
      updateOne: (filter: Record<string, unknown>) => Promise<unknown>;
      findOneAndUpdate: (filter: Record<string, unknown>) => Promise<unknown>;
    };
    const rawUser = {
      _id: new mongoose.Types.ObjectId(),
      firebaseUid: 'quota-user',
      subscriptionTier: 'free',
      subscriptionStatus: 'none',
      searchCount: 2,
      searchCountResetAt: new Date('2026-11-01T00:00:00.000Z'),
    };
    const findOneAndUpdate = vi.fn(async (filter: Record<string, unknown>) => ({
      ...rawUser,
      searchCount: 3,
    }));
    vi.spyOn(collection, 'findOne').mockResolvedValue(rawUser);
    const updateOne = vi
      .spyOn(collection, 'updateOne')
      .mockResolvedValue({ acknowledged: true, matchedCount: 1, modifiedCount: 1 });
    vi.spyOn(collection, 'findOneAndUpdate').mockImplementation(findOneAndUpdate);

    const request = { auth: { uid: 'quota-user' } } as unknown as Request;
    const status = vi.fn();
    const response = { status, json: vi.fn() } as unknown as Response;
    const next = vi.fn() as unknown as NextFunction;

    await requireSearchEntitlement(request, response, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(status).not.toHaveBeenCalled();
    expect(updateOne).toHaveBeenCalledTimes(1);
    expect(updateOne.mock.calls[0][0]).toMatchObject({
      firebaseUid: 'quota-user',
      $or: [{ searchCountResetAt: { $lt: expect.any(Date) } }, { searchCountResetAt: null }],
    });
    expect(findOneAndUpdate).toHaveBeenCalledTimes(1);
    expect(findOneAndUpdate.mock.calls[0][0]).toMatchObject({
      firebaseUid: 'quota-user',
      subscriptionTier: 'free',
      searchCount: { $lt: 10 },
    });
  });

  it('lists accessible documents without a cast error', async () => {
    const workspaceCollection = WorkspaceModel.collection as unknown as {
      find: (filter: Record<string, unknown>, options?: Record<string, unknown>) => Promise<unknown>;
    };
    const documentCollection = DocumentModel.collection as unknown as {
      find: (filter: Record<string, unknown>, options?: Record<string, unknown>) => Promise<unknown>;
    };
    const workspaceFind = vi.fn(async () => ({
      toArray: async () => [
        {
          _id: new mongoose.Types.ObjectId(),
          workspaceId: 'workspace-1',
          name: 'Lab',
          ownerId: 'owner-1',
          members: [{ userId: 'user-1', role: 'editor' }],
        },
      ],
    }));
    const documentFind = vi.fn(async () => ({ toArray: async () => [] }));
    vi.spyOn(workspaceCollection, 'find').mockImplementation(workspaceFind);
    vi.spyOn(documentCollection, 'find').mockImplementation(documentFind);

    const app = express();
    app.use((request, _response, next) => {
      (request as Request & { auth?: { uid: string } }).auth = { uid: 'user-1' };
      next();
    });
    app.use('/api/documents', documentsRouter);

    const server = await new Promise<Server>((resolve) => {
      const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
    });

    try {
      const { port } = server.address() as AddressInfo;
      const response = await fetch(`http://127.0.0.1:${port}/api/documents`);

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ documents: [], page: 1, limit: 50 });
      expect(workspaceFind).toHaveBeenCalledWith(
        { 'members.userId': 'user-1' },
        expect.anything(),
      );
      expect(documentFind).toHaveBeenCalledTimes(1);
      expect(documentFind.mock.calls[0][0]).toMatchObject({
        $or: [
          { ownerId: 'user-1', workspaceId: { $exists: false } },
          { workspaceId: { $in: ['workspace-1'] } },
        ],
      });
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });
});
