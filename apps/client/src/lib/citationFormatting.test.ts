import { describe, expect, it } from 'vitest';
import {
  formatBibliography,
  formatInlineCitation,
  missingMetadataFields,
} from './citationFormatting';
import { normalizeDoi } from '../../../server/src/shared/citationCore';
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

  it('escapes or removes HTML in citation metadata for rendered styles', () => {
    const unsafe: AcademicSource = {
      ...single,
      title: '<img src=x onerror=alert(1)>Ownership',
      containerTitle: '<script>alert(2)</script>Journal',
    };

    for (const style of ['apa', 'vancouver', 'harvard-ctr', 'mla'] as const) {
      const html = formatBibliography([{ source: unsafe }], style);

      // Citation.js escapes the metadata; the sanitizer is the second layer.
      expect(html).not.toContain('<img');
      expect(html).not.toMatch(/<[^>]*\son[a-z]+\s*=/i);
      expect(html).not.toContain('<script');
      // The text stays visible; only casing differs between styles.
      expect(html.toLowerCase()).toContain('ownership');
    }
  });
});

const regressionAuthors = [
  { given: 'R. S.', family: 'Manhas' },
  { given: 'G. S.', family: 'Manhas' },
  { given: 'A.', family: 'Manhas' },
  { given: 'J. R.', family: 'Thappa' },
  { given: 'R.', family: 'Akhter' },
  { given: 'R.', family: 'Sharma' },
];

const regressionSource: AcademicSource = {
  id: '10.18535/jmscr/v7i6.85',
  provider: 'crossref',
  title:
    'Psychiatric Morbidity among Geriatric Patients Attending Psychiatric OPD of Tertiary Care Hospital',
  authors: regressionAuthors,
  year: 2019,
  containerTitle: 'Journal of Medical Science And clinical Research',
  volume: '7',
  issue: '6',
  pages: '491-497',
  doi: '10.18535/jmscr/v7i6.85',
};

describe('Harvard Cite Them Right 12th edition', () => {
  it('formats the psychiatric morbidity regression case completely', () => {
    const html = formatBibliography([{ source: regressionSource }], 'harvard-ctr');

    expect(html).toContain(
      'Manhas, R.S., Manhas, G.S., Manhas, A., Thappa, J.R., Akhter, R. and Sharma, R. (2019) ‘Psychiatric morbidity among geriatric patients attending psychiatric OPD of tertiary care hospital’, <i>Journal of Medical Science and Clinical Research</i>, 7(6), pp. 491–497. Available at: https://doi.org/10.18535/jmscr/v7i6.85.',
    );
    expect(html).not.toContain('et al.');
    expect(html).not.toContain('doi: 10.18535');
  });

  it('uses et al. only in the in-text citation for four or more authors', () => {
    expect(formatInlineCitation(regressionSource, 'harvard-ctr')).toBe('(Manhas et al., 2019)');
  });

  it('drops country and affiliation noise from the author list', () => {
    const polluted: AcademicSource = {
      ...regressionSource,
      authors: [{ literal: 'India' }, { literal: 'Department of Psychiatry, Hospital' }, ...regressionAuthors],
    };
    const html = formatBibliography([{ source: polluted }], 'harvard-ctr');

    expect(html).toContain('Manhas, R.S., Manhas, G.S.');
    expect(html).not.toContain('India');
    expect(html).not.toContain('Department');
    expect(formatInlineCitation(polluted, 'harvard-ctr')).toBe('(Manhas et al., 2019)');
  });

  it('handles one, two and three authors without et al. or Oxford commas', () => {
    const one = formatBibliography([{ source: single }], 'harvard-ctr');
    const two = formatBibliography([{ source: pair }], 'harvard-ctr');
    const three = formatBibliography([{ source: trio }], 'harvard-ctr');

    expect(one).toContain('Lovelace, A. (1843)');
    expect(two).toContain('Lovelace, A. and Turing, A. (1950)');
    expect(three).toContain('Lovelace, A., Turing, A. and Hopper, G. (1960)');
    expect(three).not.toContain('et al.');
    expect(formatInlineCitation(pair, 'harvard-ctr')).toBe('(Lovelace and Turing, 1950)');
    expect(formatInlineCitation(trio, 'harvard-ctr')).toBe(
      '(Lovelace, Turing and Hopper, 1960)',
    );
  });

  it('omits issue parentheses when the issue is missing', () => {
    const html = formatBibliography(
      [{ source: { ...regressionSource, issue: undefined, pages: '33-40' } }],
      'harvard-ctr',
    );

    expect(html).toContain('<i>Journal of Medical Science and Clinical Research</i>, 7, pp. 33–40.');
  });

  it('falls back to the article number when pages are missing', () => {
    const html = formatBibliography(
      [{ source: { ...regressionSource, pages: undefined, articleNumber: 'e12345' } }],
      'harvard-ctr',
    );

    expect(html).toContain(', 7(6), e12345. Available at: https://doi.org/10.18535/jmscr/v7i6.85.');
  });

  it('normalizes doi prefixes and resolver URLs', () => {
    expect(normalizeDoi('doi: 10.18535/jmscr/v7i6.85')).toBe('10.18535/jmscr/v7i6.85');
    expect(normalizeDoi('https://dx.doi.org/10.18535/jmscr/v7i6.85')).toBe(
      '10.18535/jmscr/v7i6.85',
    );
    const html = formatBibliography(
      [{ source: { ...regressionSource, doi: 'DOI: 10.18535/jmscr/v7i6.85' } }],
      'harvard-ctr',
    );
    expect(html).toContain('. Available at: https://doi.org/10.18535/jmscr/v7i6.85.');
    expect(html).not.toContain('doi: DOI');
  });

  it('falls back to URL with an access date when DOI is missing', () => {
    const html = formatBibliography(
      [
        {
          source: {
            ...trio,
            url: 'https://example.org/paper',
            accessDate: '18 December 2026',
          },
        },
      ],
      'harvard-ctr',
    );

    expect(html).toContain(
      '. Available at: https://example.org/paper (Accessed: 18 December 2026).',
    );

    const withoutDate = formatBibliography(
      [{ source: { ...trio, url: 'https://example.org/paper' } }],
      'harvard-ctr',
    );
    expect(withoutDate).toMatch(/\(Accessed: \d{1,2} [A-Z][a-z]+ \d{4}\)\./);
  });

  it('reports which journal metadata fields are missing', () => {
    expect(missingMetadataFields(regressionSource)).toEqual([]);
    expect(
      missingMetadataFields({ ...regressionSource, volume: undefined, issue: '', pages: undefined }),
    ).toEqual(['volume', 'issue', 'pages']);
    expect(
      missingMetadataFields({ ...regressionSource, pages: undefined, articleNumber: 'e12345' }),
    ).toEqual([]);
  });
});
