import Cite from 'citation-js';
import type {
  AcademicSource,
  AuthorName,
  CitationEntry,
  CitationFilterBucket,
  CitationStyle,
} from '../types';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function normalizeDoi(doi?: string): string | undefined {
  if (!doi) {
    return undefined;
  }
  const normalized = doi.replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '').trim();
  return normalized || undefined;
}

function normalizeFamilyName(author?: AuthorName): string {
  if (!author) {
    return 'Unknown';
  }

  if (author.family?.trim()) {
    return author.family.trim();
  }

  if (author.literal?.trim()) {
    const parts = author.literal.trim().split(/\s+/);
    return parts[parts.length - 1] ?? 'Unknown';
  }

  return author.given?.trim() || 'Unknown';
}

function getInitials(given?: string): string {
  if (!given) {
    return '';
  }
  return given
    .trim()
    .split(/[\s-]+/)
    .filter(Boolean)
    .map((part) => `${part[0].toUpperCase()}.`)
    .join(' ');
}

function formatSurnameInitials(author: AuthorName): string {
  if (author.literal?.trim()) {
    return author.literal.trim();
  }
  const family = author.family?.trim() ?? '';
  const initials = getInitials(author.given);
  if (!family) {
    return author.given?.trim() || 'Unknown';
  }
  return initials ? `${family}, ${initials}` : family;
}

function formatFullAuthorSurnameFirst(author: AuthorName): string {
  if (author.literal?.trim()) {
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
  if (author.literal?.trim()) {
    return author.literal.trim();
  }
  const family = author.family?.trim() ?? '';
  const given = author.given?.trim() ?? '';
  if (!family) {
    return given || 'Unknown';
  }
  return given ? `${given} ${family}` : family;
}

function buildApaInTextLabel(authors: AuthorName[]): string {
  if (authors.length === 0) return 'Unknown';
  if (authors.length === 1) return normalizeFamilyName(authors[0]);
  if (authors.length === 2) {
    return `${normalizeFamilyName(authors[0])} & ${normalizeFamilyName(authors[1])}`;
  }
  return `${normalizeFamilyName(authors[0])} et al.`;
}

function buildMlaInTextLabel(authors: AuthorName[]): string {
  if (authors.length === 0) return 'Unknown';
  if (authors.length === 1) return normalizeFamilyName(authors[0]);
  if (authors.length === 2) {
    return `${normalizeFamilyName(authors[0])} and ${normalizeFamilyName(authors[1])}`;
  }
  return `${normalizeFamilyName(authors[0])} et al.`;
}

function buildHarvardInTextLabel(authors: AuthorName[]): string {
  if (authors.length === 0) return 'Unknown';
  if (authors.length === 1) {
    const singleAuthor = authors[0];
    return singleAuthor.literal?.trim() || normalizeFamilyName(singleAuthor);
  }
  if (authors.length === 2) {
    return `${normalizeFamilyName(authors[0])} and ${normalizeFamilyName(authors[1])}`;
  }
  if (authors.length === 3) {
    return `${normalizeFamilyName(authors[0])}, ${normalizeFamilyName(authors[1])} and ${normalizeFamilyName(authors[2])}`;
  }
  return `${normalizeFamilyName(authors[0])} et al.`;
}

function formatMlaLocator(locator?: string): string {
  if (!locator?.trim()) {
    return '';
  }
  const trimmed = locator.trim();
  const pageMatch = trimmed.match(/^pp?\.\s*(\d+(?:[-–]\d+)?)$/i);
  if (pageMatch) {
    return ` ${pageMatch[1]}`;
  }
  if (/^\d+(?:[-–]\d+)?$/.test(trimmed)) {
    return ` ${trimmed}`;
  }
  return `, ${trimmed}`;
}

export function formatInlineCitation(
  source: AcademicSource,
  style: CitationStyle,
  citationNumber?: number,
  locator?: string,
): string {
  const normalizedLocator = locator?.trim();

  if (style === 'vancouver') {
    const num = citationNumber ?? '?';
    return normalizedLocator ? `[${num}, ${normalizedLocator}]` : `[${num}]`;
  }

  if (style === 'mla') {
    const authorLabel = buildMlaInTextLabel(source.authors);
    return `(${authorLabel}${formatMlaLocator(normalizedLocator)})`;
  }

  if (style === 'harvard-ctr') {
    const authorLabel = buildHarvardInTextLabel(source.authors);
    const yearLabel = source.year ? `, ${source.year}` : '';
    const locatorLabel = normalizedLocator ? `, ${normalizedLocator}` : '';
    return `(${authorLabel}${yearLabel}${locatorLabel})`;
  }

  // APA 7th edition
  const authorLabel = buildApaInTextLabel(source.authors);
  const yearLabel = source.year ? `, ${source.year}` : ', n.d.';
  const locatorLabel = normalizedLocator ? `, ${normalizedLocator}` : '';
  return `(${authorLabel}${yearLabel}${locatorLabel})`;
}

function toCslJson(source: AcademicSource, fallbackId: string) {
  const cleanDoi = normalizeDoi(source.doi);
  return {
    id: source.id || fallbackId,
    DOI: cleanDoi,
    URL: cleanDoi ? `https://doi.org/${cleanDoi}` : source.url,
    title: source.title,
    author:
      source.authors.length > 0
        ? source.authors.map((author) => ({
            given: author.given,
            family: author.family,
            literal: author.literal,
          }))
        : [{ literal: 'Unknown' }],
    issued: source.year
      ? {
          'date-parts': [[source.year]],
        }
      : undefined,
    'container-title': source.containerTitle,
    type: 'article-journal',
  };
}

function sortEntriesAlphabetically(entries: CitationEntry[]): CitationEntry[] {
  return [...entries].sort((left, right) => {
    const leftName = normalizeFamilyName(left.source.authors[0]);
    const rightName = normalizeFamilyName(right.source.authors[0]);
    const nameCompare = leftName.localeCompare(rightName, 'en', { sensitivity: 'base' });
    if (nameCompare !== 0) {
      return nameCompare;
    }
    const yearCompare = (left.source.year ?? 0) - (right.source.year ?? 0);
    if (yearCompare !== 0) {
      return yearCompare;
    }
    return left.source.title.localeCompare(right.source.title, 'en', { sensitivity: 'base' });
  });
}

function formatHarvardEntryHtml(source: AcademicSource): string {
  const authors = source.authors;
  let authorText = 'Unknown';
  if (authors.length === 1) {
    authorText = formatSurnameInitials(authors[0]);
  } else if (authors.length === 2) {
    authorText = `${formatSurnameInitials(authors[0])} and ${formatSurnameInitials(authors[1])}`;
  } else if (authors.length === 3) {
    authorText = `${formatSurnameInitials(authors[0])}, ${formatSurnameInitials(authors[1])} and ${formatSurnameInitials(authors[2])}`;
  } else if (authors.length > 3) {
    authorText = `${formatSurnameInitials(authors[0])} et al.`;
  }

  const yearText = source.year ? String(source.year) : 'n.d.';
  const titleText = escapeHtml(source.title.trim().replace(/\.$/, ''));
  const containerText = source.containerTitle ? escapeHtml(source.containerTitle.trim()) : '';
  const cleanDoi = normalizeDoi(source.doi);
  const link = cleanDoi ? `https://doi.org/${cleanDoi}` : source.url?.trim();

  const segments = [`${escapeHtml(authorText)} (${yearText}) '${titleText}'`];
  if (containerText) {
    segments.push(`<i>${containerText}</i>`);
  }
  const base = `${segments.join(', ')}.`;
  return link ? `${base} Available at: ${escapeHtml(link)}.` : base;
}

function formatMlaEntryHtml(source: AcademicSource): string {
  const authors = source.authors;
  let authorText = 'Unknown';
  if (authors.length === 1) {
    authorText = formatFullAuthorSurnameFirst(authors[0]);
  } else if (authors.length === 2) {
    authorText = `${formatFullAuthorSurnameFirst(authors[0])}, and ${formatFullAuthorGivenFirst(authors[1])}`;
  } else if (authors.length > 2) {
    authorText = `${formatFullAuthorSurnameFirst(authors[0])}, et al.`;
  }

  const authorEnded = authorText.endsWith('.') ? authorText : `${authorText}.`;
  const titleText = escapeHtml(source.title.trim().replace(/\.$/, ''));
  const containerText = source.containerTitle ? escapeHtml(source.containerTitle.trim()) : '';
  const yearText = source.year ? String(source.year) : '';
  const cleanDoi = normalizeDoi(source.doi);
  const link = cleanDoi ? `https://doi.org/${cleanDoi}` : source.url?.trim();

  const tailParts: string[] = [];
  if (containerText) tailParts.push(`<i>${containerText}</i>`);
  if (yearText) tailParts.push(yearText);
  if (link) tailParts.push(escapeHtml(link));

  if (tailParts.length === 0) {
    return `${escapeHtml(authorEnded)} "${titleText}."`;
  }
  return `${escapeHtml(authorEnded)} "${titleText}." ${tailParts.join(', ')}.`;
}

export function formatBibliography(entries: CitationEntry[], style: CitationStyle): string {
  if (entries.length === 0) {
    return '<p class="bibliography-empty">Add citations to build your bibliography.</p>';
  }

  if (style === 'harvard-ctr' || style === 'mla') {
    const sorted = sortEntriesAlphabetically(entries);
    const itemsHtml = sorted
      .map((entry) => {
        const inner =
          style === 'harvard-ctr'
            ? formatHarvardEntryHtml(entry.source)
            : formatMlaEntryHtml(entry.source);
        return `<div data-csl-entry-id="${escapeHtml(entry.id)}" class="csl-entry">${inner}</div>`;
      })
      .join('');
    return `<div class="csl-bib-body">${itemsHtml}</div>`;
  }

  // APA & Vancouver use Citation.js with the full entry list so sorting / numbering works globally
  const template = style === 'vancouver' ? 'vancouver' : 'apa';
  try {
    const cslItems = entries.map((entry) => toCslJson(entry.source, entry.id));
    const cite = new Cite(cslItems);
    return cite.format('bibliography', {
      format: 'html',
      template,
      lang: 'en-US',
    });
  } catch {
    const fallbackEntries = entries
      .map((entry, index) => {
        const inner = formatHarvardEntryHtml(entry.source);
        const prefix = style === 'vancouver' ? `${index + 1}. ` : '';
        return `<div data-csl-entry-id="${escapeHtml(entry.id)}" class="csl-entry">${prefix}${inner}</div>`;
      })
      .join('');
    return `<div class="csl-bib-body">${fallbackEntries}</div>`;
  }
}

export function computeYearBuckets(sources: AcademicSource[]): CitationFilterBucket[] {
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

export function formatSearchPreviewBibliography(
  sources: AcademicSource[],
  style: CitationStyle,
  yearBucketLabel?: string,
): string {
  const normalizedFilter = yearBucketLabel?.trim();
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

  if (filtered.length === 0) {
    return '';
  }

  const entries: CitationEntry[] = filtered.map((source, index) => ({
    id: `${source.provider}-${source.id}-${index}`,
    source,
    insertedAt: index,
  }));

  return formatBibliography(entries, style);
}
