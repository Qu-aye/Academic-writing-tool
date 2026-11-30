import type {
  AcademicSource,
  AuthorName,
  CitationFilterBucket,
  CitationResponse,
  CitationStyle,
} from '../types.js';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getInitials(given?: string, withPeriods = true): string {
  if (!given) {
    return '';
  }

  return given
    .trim()
    .split(/[\s-]+/)
    .filter(Boolean)
    .map((part) => (withPeriods ? `${part[0].toUpperCase()}.` : part[0].toUpperCase()))
    .join(withPeriods ? ' ' : '');
}

function formatSurnameInitials(author: AuthorName, withPeriods = true): string {
  if (author.literal) {
    return author.literal.trim();
  }
  const family = author.family?.trim() ?? '';
  const initials = getInitials(author.given, withPeriods);
  if (!family) {
    return author.given?.trim() || 'Unknown';
  }
  if (!initials) {
    return family;
  }
  return withPeriods ? `${family}, ${initials}` : `${family} ${initials}`;
}

function formatFullAuthorSurnameFirst(author: AuthorName): string {
  if (author.literal) {
    return author.literal.trim();
  }
  const family = author.family?.trim() ?? '';
  const given = author.given?.trim() ?? '';
  if (!family) {
    return given || 'Unknown';
  }
  return given ? `${family}, ${given}` : family;
}

function formatFullAuthorGivenFirst(author: AuthorName): string {
  if (author.literal) {
    return author.literal.trim();
  }
  const family = author.family?.trim() ?? '';
  const given = author.given?.trim() ?? '';
  if (!family) {
    return given || 'Unknown';
  }
  return given ? `${given} ${family}` : family;
}

function formatAuthorsHarvardCTR(authors: AuthorName[]): string {
  if (authors.length === 0) return 'Unknown';
  if (authors.length === 1) return formatSurnameInitials(authors[0], true);
  if (authors.length === 2) {
    return `${formatSurnameInitials(authors[0], true)} and ${formatSurnameInitials(authors[1], true)}`;
  }
  if (authors.length === 3) {
    return `${formatSurnameInitials(authors[0], true)}, ${formatSurnameInitials(authors[1], true)} and ${formatSurnameInitials(authors[2], true)}`;
  }
  return `${formatSurnameInitials(authors[0], true)} et al.`;
}

function formatAuthorsAPA(authors: AuthorName[]): string {
  if (authors.length === 0) return 'Unknown';
  const formatted = authors.map((author) => formatSurnameInitials(author, true));
  if (formatted.length === 1) return formatted[0];
  if (formatted.length <= 20) {
    return `${formatted.slice(0, -1).join(', ')}, & ${formatted[formatted.length - 1]}`;
  }
  return `${formatted.slice(0, 19).join(', ')}, ... ${formatted[formatted.length - 1]}`;
}

function formatAuthorsMLA(authors: AuthorName[]): string {
  if (authors.length === 0) return 'Unknown';
  if (authors.length === 1) return formatFullAuthorSurnameFirst(authors[0]);
  if (authors.length === 2) {
    return `${formatFullAuthorSurnameFirst(authors[0])}, and ${formatFullAuthorGivenFirst(authors[1])}`;
  }
  return `${formatFullAuthorSurnameFirst(authors[0])}, et al.`;
}

function formatAuthorsVancouver(authors: AuthorName[]): string {
  if (authors.length === 0) return 'Unknown';
  if (authors.length <= 6) {
    return authors.map((author) => formatSurnameInitials(author, false)).join(', ');
  }
  return `${authors.slice(0, 6).map((author) => formatSurnameInitials(author, false)).join(', ')}, et al.`;
}

function formatDoiUrl(doi?: string, fallbackUrl?: string): string {
  if (doi) {
    const normalized = doi.replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '').trim();
    return `https://doi.org/${normalized}`;
  }
  return fallbackUrl?.trim() ?? '';
}

function toSentenceCase(title: string): string {
  const trimmed = title.trim().replace(/\.$/, '');
  if (!trimmed) return 'Untitled';
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

function buildHarvardCTR(source: AcademicSource): string {
  const authorStr = escapeHtml(formatAuthorsHarvardCTR(source.authors));
  const yearStr = source.year ? String(source.year) : 'n.d.';
  const titleStr = escapeHtml(source.title.trim().replace(/\.$/, ''));
  const container = source.containerTitle ? escapeHtml(source.containerTitle.trim()) : '';
  const link = formatDoiUrl(source.doi, source.url);

  const parts = [`${authorStr} (${yearStr}) '${titleStr}'`];
  if (container) {
    parts.push(`<i>${container}</i>`);
  }
  const base = `${parts.join(', ')}.`;
  return link ? `${base} Available at: ${escapeHtml(link)}.` : base;
}

function buildAPA(source: AcademicSource): string {
  const authorStr = escapeHtml(formatAuthorsAPA(source.authors));
  const yearStr = source.year ? String(source.year) : 'n.d.';
  const titleStr = escapeHtml(toSentenceCase(source.title));
  const container = source.containerTitle ? escapeHtml(source.containerTitle.trim()) : '';
  const link = formatDoiUrl(source.doi, source.url);

  const segments = [`${authorStr} (${yearStr}). ${titleStr}.`];
  if (container) {
    segments.push(`<i>${container}</i>.`);
  }
  if (link) {
    segments.push(escapeHtml(link));
  }
  return segments.join(' ');
}

function buildMLA(source: AcademicSource): string {
  const authorStr = escapeHtml(formatAuthorsMLA(source.authors));
  const titleStr = escapeHtml(source.title.trim().replace(/\.$/, ''));
  const container = source.containerTitle ? escapeHtml(source.containerTitle.trim()) : '';
  const yearStr = source.year ? String(source.year) : '';
  const link = formatDoiUrl(source.doi, source.url);

  const tailParts: string[] = [];
  if (container) tailParts.push(`<i>${container}</i>`);
  if (yearStr) tailParts.push(yearStr);
  if (link) tailParts.push(escapeHtml(link));

  const authorEnded = authorStr.endsWith('.') ? authorStr : `${authorStr}.`;
  if (tailParts.length === 0) {
    return `${authorEnded} "${titleStr}."`;
  }
  return `${authorEnded} "${titleStr}." ${tailParts.join(', ')}.`;
}

function buildVancouver(source: AcademicSource, index: number): string {
  const authorStr = escapeHtml(formatAuthorsVancouver(source.authors));
  const titleStr = escapeHtml(source.title.trim().replace(/\.$/, ''));
  const container = source.containerTitle ? escapeHtml(source.containerTitle.trim()) : '';
  const yearStr = source.year ? String(source.year) : 'n.d.';
  const link = formatDoiUrl(source.doi, source.url);

  const bodyParts = [`${authorStr}. ${titleStr}.`];
  if (container) {
    bodyParts.push(`${container}. ${yearStr};`);
  } else {
    bodyParts.push(`${yearStr};`);
  }
  if (link) {
    bodyParts.push(`Available from: ${escapeHtml(link)}`);
  }

  return `<div class="csl-left-margin">${index + 1}. </div><div class="csl-right-inline">${bodyParts.join(' ')}</div>`;
}

function sortSourcesForStyle(sources: AcademicSource[], style: CitationStyle): AcademicSource[] {
  if (style === 'vancouver') {
    return sources;
  }

  return [...sources].sort((left, right) => {
    const leftAuthor =
      left.authors[0]?.family ?? left.authors[0]?.literal ?? left.authors[0]?.given ?? left.title;
    const rightAuthor =
      right.authors[0]?.family ?? right.authors[0]?.literal ?? right.authors[0]?.given ?? right.title;
    const authorCompare = leftAuthor.localeCompare(rightAuthor, 'en', { sensitivity: 'base' });
    if (authorCompare !== 0) {
      return authorCompare;
    }
    return (left.year ?? 0) - (right.year ?? 0);
  });
}

function formatCitationEntry(source: AcademicSource, style: CitationStyle, index: number): string {
  switch (style) {
    case 'harvard-ctr':
      return buildHarvardCTR(source);
    case 'apa':
      return buildAPA(source);
    case 'mla':
      return buildMLA(source);
    case 'vancouver':
      return buildVancouver(source, index);
  }
}

function computeFilterBuckets(sources: AcademicSource[]): CitationFilterBucket[] {
  const years = sources.map((s) => s.year).filter((y): y is number => typeof y === 'number');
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
  const buckets: CitationFilterBucket[] = [{ label: 'All years', minYear, maxYear }];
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
  const normalizedFilter = yearFilter?.trim();
  const filtered =
    normalizedFilter && normalizedFilter.toLowerCase() !== 'all years'
      ? sources.filter((source) => {
          if (!source.year) return false;
          const match = normalizedFilter.match(/(\d{4})[–\-](\d{4})/);
          if (!match) return true;
          const [, min, max] = match;
          return source.year >= Number(min) && source.year <= Number(max);
        })
      : sources;

  const sorted = sortSourcesForStyle(filtered, style);
  const entries = sorted
    .map((source, index) => `<div class="csl-entry">${formatCitationEntry(source, style, index)}</div>`)
    .join('');
  const bibliographyString = entries ? `<div class="csl-bib-body">${entries}</div>` : '';
  const filterBuckets = computeFilterBuckets(sources);

  return {
    bibliographyString,
    filterBuckets,
    sourceCount: sorted.length,
  };
}
