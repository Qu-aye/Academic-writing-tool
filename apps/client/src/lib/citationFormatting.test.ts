import { describe, expect, it } from 'vitest';
import {
  computeYearBuckets,
  formatBibliography,
  formatInlineCitation,
  formatSearchPreviewBibliography,
} from './citationFormatting';
import type { AcademicSource, CitationEntry } from '../types';

const singleAuthorSource: AcademicSource = {
  id: '10.1000/single',
  provider: 'crossref',
  title: 'Climate adaptation in coastal cities',
  authors: [{ given: 'Jane', family: 'Smith' }],
  year: 2024,
  containerTitle: 'Journal of Urban Resilience',
  doi: '10.1000/single',
  abstract: 'Internal abstract text that should never appear in exported bibliography.',
  pubmedId: 'PM99999',
};

const fourAuthorSource: AcademicSource = {
  id: '10.1000/four',
  provider: 'openalex',
  title: 'Machine learning for bibliographic synthesis',
  authors: [
    { given: 'Bob', family: 'Alpha' },
    { given: 'Cal', family: 'Beta' },
    { given: 'Dan', family: 'Gamma' },
    { given: 'Eve', family: 'Delta' },
  ],
  year: 2023,
  containerTitle: 'Research Methods Quarterly',
  doi: 'https://doi.org/10.1000/four',
};

const twoAuthorSource: AcademicSource = {
  id: '10.1000/two',
  provider: 'pubmed',
  title: 'Peer collaboration in undergraduate essays',
  authors: [
    { given: 'Ada', family: 'Lovelace' },
    { given: 'Grace', family: 'Hopper' },
  ],
  year: 2021,
  containerTitle: 'Higher Education Studies',
};

describe('formatInlineCitation', () => {
  it('uses parentheses for APA and proper author conjunctions', () => {
    expect(formatInlineCitation(singleAuthorSource, 'apa')).toBe('(Smith, 2024)');
    expect(formatInlineCitation(twoAuthorSource, 'apa')).toBe('(Lovelace & Hopper, 2021)');
    expect(formatInlineCitation(fourAuthorSource, 'apa', undefined, 'p. 14')).toBe(
      '(Alpha et al., 2023, p. 14)',
    );
  });

  it('uses parentheses without commas for MLA page locators', () => {
    expect(formatInlineCitation(singleAuthorSource, 'mla')).toBe('(Smith)');
    expect(formatInlineCitation(singleAuthorSource, 'mla', undefined, 'p. 12')).toBe('(Smith 12)');
    expect(formatInlineCitation(twoAuthorSource, 'mla')).toBe('(Lovelace and Hopper)');
    expect(formatInlineCitation(fourAuthorSource, 'mla')).toBe('(Alpha et al.)');
  });

  it('formats Harvard Cite Them Right inline citations', () => {
    expect(formatInlineCitation(singleAuthorSource, 'harvard-ctr')).toBe('(Smith, 2024)');
    expect(formatInlineCitation(twoAuthorSource, 'harvard-ctr')).toBe('(Lovelace and Hopper, 2021)');
    expect(formatInlineCitation(fourAuthorSource, 'harvard-ctr', undefined, 'p. 5')).toBe(
      '(Alpha et al., 2023, p. 5)',
    );
  });

  it('formats Vancouver numbered citations', () => {
    expect(formatInlineCitation(singleAuthorSource, 'vancouver', 2)).toBe('[2]');
    expect(formatInlineCitation(singleAuthorSource, 'vancouver', 2, 'p. 9')).toBe('[2, p. 9]');
  });
});

describe('formatBibliography', () => {
  const entries: CitationEntry[] = [
    { id: '1', source: singleAuthorSource, insertedAt: 1 },
    { id: '2', source: fourAuthorSource, insertedAt: 2 },
  ];

  it('renders clean Cite Them Right Harvard entries without Preprint tags or abstracts', () => {
    const html = formatBibliography(entries, 'harvard-ctr');
    expect(html).not.toContain('[Preprint]');
    expect(html).not.toContain('Internal abstract text');
    expect(html).not.toContain('PM99999');
    expect(html).toContain("Alpha, B. et al. (2023) 'Machine learning for bibliographic synthesis'");
    expect(html).toContain("Smith, J. (2024) 'Climate adaptation in coastal cities'");
    expect(html.indexOf('Alpha, B.')).toBeLessThan(html.indexOf('Smith, J.'));
  });

  it('renders true MLA entries sorted alphabetically', () => {
    const html = formatBibliography(entries, 'mla');
    expect(html).toContain('Alpha, Bob, et al. "Machine learning for bibliographic synthesis."');
    expect(html).toContain('Smith, Jane. "Climate adaptation in coastal cities."');
    expect(html).toContain('https://doi.org/10.1000/four');
    expect(html).not.toContain('https://doi.org/https://doi.org');
  });

  it('does not duplicate authors in APA when 4+ authors exist', () => {
    const html = formatBibliography(entries, 'apa');
    const alphaMatches = html.match(/Alpha/g) ?? [];
    expect(alphaMatches.length).toBe(1);
    expect(html).not.toContain('Internal abstract text');
  });

  it('numbers Vancouver references sequentially in insertion order', () => {
    const html = formatBibliography(entries, 'vancouver');
    expect(html).toContain('1.');
    expect(html).toContain('2.');
    expect(html.indexOf('Smith J')).toBeLessThan(html.indexOf('Alpha B'));
  });
});

describe('search preview helpers', () => {
  it('computes year buckets and filters preview entries', () => {
    const buckets = computeYearBuckets([
      { ...singleAuthorSource, year: 2024 },
      { ...twoAuthorSource, year: 2012 },
    ]);
    expect(buckets[0]?.label).toBe('All years');
    expect(buckets.length).toBeGreaterThan(1);

    const preview = formatSearchPreviewBibliography(
      [singleAuthorSource, twoAuthorSource],
      'apa',
      '2023–2024',
    );
    expect(preview).toContain('Smith');
    expect(preview).not.toContain('Lovelace');
  });
});
