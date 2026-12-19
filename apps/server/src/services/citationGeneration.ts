import type {
  AcademicSource,
  CitationFilterBucket,
  CitationResponse,
  CitationStyle,
} from '../types.js';
import {
  buildHarvardReference,
  escapeHtml,
  initialsFor,
  normalizeText,
  sanitizeAuthors,
} from '../shared/citationCore.js';

type FormattedAuthor = { given: string; family: string; literal?: string };

const SUPPORTED_STYLES: CitationStyle[] = ['harvard-ctr', 'apa', 'mla', 'vancouver'];

function toAuthors(source: AcademicSource): FormattedAuthor[] {
  return sanitizeAuthors(source.authors ?? []).map((author) => ({
    given: author.given ?? '',
    family: author.family ?? '',
    literal: author.literal,
  }));
}

function apaAuthors(authors: FormattedAuthor[]): string {
  if (authors.length === 0) {
    return 'Unknown';
  }

  const formatted = authors.map(
    (author) => author.literal ?? [author.family, initialsFor(author.given)].filter(Boolean).join(', '),
  );

  if (formatted.length === 1) {
    return formatted[0];
  }

  if (formatted.length === 2) {
    return `${formatted[0]}, & ${formatted[1]}`;
  }

  return `${formatted[0]}, et al.`;
}

function mlaAuthors(authors: FormattedAuthor[]): string {
  if (authors.length === 0) {
    return 'Unknown';
  }

  const first = authors[0];
  const firstFormatted = first.literal ?? [first.family, first.given].filter(Boolean).join(', ');

  if (authors.length === 1) {
    return firstFormatted;
  }

  const second = authors[1];
  const secondFormatted = second.literal ?? [second.given, second.family].filter(Boolean).join(' ');

  if (authors.length === 2) {
    return `${firstFormatted}, and ${secondFormatted}`;
  }

  return `${firstFormatted}, et al.`;
}

function vancouverAuthors(authors: FormattedAuthor[]): string {
  if (authors.length === 0) {
    return 'Unknown';
  }

  const formatted = authors.map((author) => {
    if (author.literal) {
      return author.literal;
    }

    return [author.family || 'Unknown', author.given.charAt(0).toUpperCase()]
      .filter(Boolean)
      .join(' ');
  });

  if (formatted.length <= 6) {
    return formatted.join(', ');
  }

  return `${formatted.slice(0, 6).join(', ')}, et al`;
}

function buildAPA(source: AcademicSource): string {
  const authors = escapeHtml(apaAuthors(toAuthors(source)));
  const year = source.year ?? 'n.d.';
  const title = escapeHtml(normalizeText(source.title, 'Untitled work'));
  const container = source.containerTitle
    ? escapeHtml(normalizeText(source.containerTitle, ''))
    : '';
  const link = source.doi
    ? `https://doi.org/${escapeHtml(source.doi)}`
    : source.url
      ? escapeHtml(source.url)
      : '';

  const parts = [`${authors} (${year}). ${title}.`];

  if (container) {
    parts.push(`<i>${container}</i>.`);
  }

  if (link) {
    parts.push(link);
  }

  return parts.join(' ');
}

function buildMLA(source: AcademicSource): string {
  const authors = escapeHtml(mlaAuthors(toAuthors(source)));
  const title = escapeHtml(normalizeText(source.title, 'Untitled work'));
  const container = source.containerTitle
    ? escapeHtml(normalizeText(source.containerTitle, ''))
    : '';
  const link = source.doi
    ? `doi:${escapeHtml(source.doi)}.`
    : source.url
      ? `${escapeHtml(source.url)}.`
      : '';

  let entry = `${authors}. “${title}.”`;

  if (container) {
    entry += ` <i>${container}</i>`;
  }

  if (source.year) {
    entry += `, ${source.year}`;
  }

  entry += '.';

  return link ? `${entry} ${link}` : entry;
}

function buildVancouver(source: AcademicSource): string {
  const authors = escapeHtml(vancouverAuthors(toAuthors(source)));
  const title = escapeHtml(normalizeText(source.title, 'Untitled work'));
  const container = source.containerTitle
    ? escapeHtml(normalizeText(source.containerTitle, ''))
    : '';
  const link = source.doi
    ? `doi: ${escapeHtml(source.doi)}`
    : source.url
      ? escapeHtml(source.url)
      : '';

  const parts = [`${authors}.`, `${title}.`];

  if (container) {
    parts.push(`${container}.`);
  }

  if (source.year) {
    parts.push(`${source.year}.`);
  }

  if (link) {
    parts.push(link);
  }

  return parts.join(' ');
}

function formatCitation(source: AcademicSource, style: CitationStyle): string {
  switch (style) {
    case 'apa':
      return buildAPA(source);
    case 'mla':
      return buildMLA(source);
    case 'vancouver':
      return buildVancouver(source);
    case 'harvard-ctr':
    default:
      return buildHarvardReference(source);
  }
}

function computeFilterBuckets(sources: AcademicSource[]): CitationFilterBucket[] {
  const years = sources
    .map((source) => source.year)
    .filter((year): year is number => typeof year === 'number');

  if (years.length === 0) {
    return [{ label: 'All years', minYear: 0, maxYear: 9999 }];
  }

  const minYear = Math.min(...years);
  const maxYear = Math.max(...years);
  const range = maxYear - minYear;

  if (range <= 5) {
    return [{ label: 'All years', minYear, maxYear }];
  }

  const bucketSize = Math.ceil(range / 3);
  const buckets: CitationFilterBucket[] = [];
  let start = minYear;

  while (start <= maxYear) {
    const end = Math.min(start + bucketSize - 1, maxYear);
    buckets.push({
      label: `${start}–${end}`,
      minYear: start,
      maxYear: end,
    });
    start = end + 1;
  }

  return buckets;
}

export function generateCitation(
  sources: AcademicSource[],
  style: CitationStyle,
  yearFilter?: string,
): CitationResponse {
  const safeStyle: CitationStyle = SUPPORTED_STYLES.includes(style) ? style : 'harvard-ctr';

  const filtered = yearFilter
    ? sources.filter((source) => {
        if (!source.year) {
          return false;
        }

        const match = yearFilter.match(/(\d{4})\s*[–-]\s*(\d{4})/);

        if (!match) {
          return true;
        }

        const min = Number(match[1]);
        const max = Number(match[2]);

        return source.year >= min && source.year <= max;
      })
    : sources;

  const ordered =
    safeStyle === 'apa'
      ? [...filtered].sort((left, right) => {
          const leftName = left.authors[0]?.family ?? left.title;
          const rightName = right.authors[0]?.family ?? right.title;
          return leftName.localeCompare(rightName);
        })
      : filtered;

  const bibliographyString = ordered
    .map((source, index) => {
      const entry = formatCitation(source, safeStyle);
      // Vancouver references are numbered in the order they appear.
      return safeStyle === 'vancouver' ? `${index + 1}. ${entry}` : entry;
    })
    .join('<br><br>');

  return {
    bibliographyString,
    filterBuckets: computeFilterBuckets(sources),
    sourceCount: ordered.length,
  };
}
