import { describe, expect, it } from 'vitest';
import { formatBibliography, formatInlineCitation } from './citationFormatting';
import type { AcademicSource } from '../types';

const single: AcademicSource = {
  id: '10.1000/lovelace',
  provider: 'crossref',
  title: 'Notes on the Analytical Engine',
  authors: [{ given: 'Ada', family: 'Lovelace' }],
  year: 1843,
  containerTitle: 'Scientific Memoirs',
  doi: '10.1000/lovelace',
  abstract: 'A long abstract that must never reach a reference list.',
  pubmedId: '998877',
  semanticScholarId: 'S2-ABC',
};

const pair: AcademicSource = {
  id: '10.1000/pair',
  provider: 'crossref',
  title: 'Computing Machinery and Intelligence',
  authors: [
    { given: 'Ada', family: 'Lovelace' },
    { given: 'Alan', family: 'Turing' },
  ],
  year: 1950,
  containerTitle: 'Mind',
  doi: '10.1000/pair',
};

const trio: AcademicSource = {
  id: '10.1000/trio',
  provider: 'crossref',
  title: 'Three Author Paper',
  authors: [
    { given: 'Ada', family: 'Lovelace' },
    { given: 'Alan', family: 'Turing' },
    { given: 'Grace', family: 'Hopper' },
  ],
  year: 1960,
  containerTitle: 'Proceedings',
};

describe('formatInlineCitation', () => {
  it('uses parentheses for APA single authors', () => {
    expect(formatInlineCitation(single, 'apa')).toBe('(Lovelace, 1843)');
  });

  it('uses an ampersand and parentheses for two APA authors', () => {
    expect(formatInlineCitation(pair, 'apa')).toBe('(Lovelace & Turing, 1950)');
  });

  it('uses et al. for three or more APA authors', () => {
    expect(formatInlineCitation(trio, 'apa')).toBe('(Lovelace et al., 1960)');
  });

  it('uses parentheses without a year for MLA', () => {
    expect(formatInlineCitation(single, 'mla')).toBe('(Lovelace)');
    expect(formatInlineCitation(pair, 'mla')).toBe('(Lovelace and Turing)');
    expect(formatInlineCitation(trio, 'mla')).toBe('(Lovelace et al.)');
  });

  it('places an MLA page locator after the author without a comma', () => {
    expect(formatInlineCitation(single, 'mla', undefined, '12')).toBe('(Lovelace 12)');
  });

  it('keeps Harvard in parentheses with the year', () => {
    expect(formatInlineCitation(pair, 'harvard-ctr')).toBe('(Lovelace and Turing, 1950)');
  });

  it('keeps Vancouver numeric', () => {
    expect(formatInlineCitation(pair, 'vancouver', 2)).toBe('[2]');
  });
});

describe('formatBibliography', () => {
  it('never leaks abstracts, database ids or provider names into APA references', () => {
    const html = formatBibliography([{ source: single }], 'apa');

    expect(html).not.toContain('long abstract');
    expect(html).not.toContain('998877');
    expect(html).not.toContain('S2-ABC');
    expect(html).not.toContain('Database:');
    expect(html).not.toContain('semantic-scholar');
  });

  it('builds an alphabetical Harvard reference', () => {
    const html = formatBibliography([{ source: pair }, { source: single }], 'harvard-ctr');

    expect(html).toContain('Lovelace, A. (1843)');
    expect(html).toContain('Lovelace, A. and Turing, A. (1950)');
    expect(html.indexOf('1843')).toBeLessThan(html.indexOf('1950'));
    expect(html).toContain('Scientific Memoirs');
  });

  it('builds MLA 9th edition style references', () => {
    const html = formatBibliography([{ source: pair }], 'mla');

    expect(html).toContain('Lovelace, Ada, and Alan Turing.');
    expect(html).toContain('“Computing Machinery and Intelligence.”');
    expect(html).toContain('Mind');
  });

  it('numbers Vancouver references sequentially', () => {
    const html = formatBibliography([{ source: single }, { source: pair }], 'vancouver');

    expect(html).toContain('1.');
    expect(html).toContain('2.');
    expect(html.indexOf('Lovelace')).toBeLessThan(html.indexOf('Turing'));
  });

  it('reports an empty bibliography without throwing', () => {
    expect(formatBibliography([], 'apa')).toContain('bibliography-empty');
  });
});
