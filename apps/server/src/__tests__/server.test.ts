import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { generateCitation } from '../services/citationGeneration';
import { sanitizeHtml } from '../services/htmlSanitizer';
import { UserModel, normalizeSubscriptionStatus } from '../models/User';
import {
  academicSourceSchema,
  citationsSchema,
  describeCitationIssue,
} from '../schemas/citations';
import type { AcademicSource } from '../types';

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

    expect(result.bibliographyString).toContain('‘Adaptation and Evidence’');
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
});

describe('citation payload validation', () => {
  const storedSource = {
    id: '10.1000/example',
    provider: 'crossref' as const,
    title: 'Adaptation and Evidence',
    authors: [{ given: 'Ada', family: 'Lovelace' }, { literal: 'The Example Group' }],
    year: 2024,
    containerTitle: 'Journal of Examples',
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
});
