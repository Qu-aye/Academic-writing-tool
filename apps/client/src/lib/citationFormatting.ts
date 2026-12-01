import Cite from 'citation-js';
import type { AcademicSource, AuthorName, CitationStyle } from '../types';

export type BibliographyItem = { source: AcademicSource };

const CSL_TEMPLATE_BY_STYLE: Partial<Record<CitationStyle, string>> = {
  apa: 'apa',
  vancouver: 'vancouver',
};

function normalizeFamilyName(author?: AuthorName): string {
  if (!author) {
    return 'Unknown';
  }

  if (author.family?.trim()) {
    return author.family.trim();
  }

  if (author.literal?.trim()) {
    const parts = author.literal.trim().split(/\s+/);
    return parts[parts.length - 1] || 'Unknown';
  }

  return author.given?.trim() || 'Unknown';
}

function initialsFor(given?: string): string {
  if (!given?.trim()) {
    return '';
  }

  return given
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => `${part.charAt(0).toUpperCase()}.`)
    .join(' ');
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

/* ------------------------------------------------------------------ */
/* In-text citations                                                   */
/* ------------------------------------------------------------------ */

function harvardInTextAuthors(authors: AuthorName[]): string {
  if (authors.length === 0) {
    return 'Unknown';
  }

  if (authors.length === 1) {
    return normalizeFamilyName(authors[0]);
  }

  if (authors.length === 2) {
    return `${normalizeFamilyName(authors[0])} and ${normalizeFamilyName(authors[1])}`;
  }

  if (authors.length === 3) {
    return `${normalizeFamilyName(authors[0])}, ${normalizeFamilyName(authors[1])} and ${normalizeFamilyName(authors[2])}`;
  }

  return `${normalizeFamilyName(authors[0])} et al.`;
}

function apaInTextAuthors(authors: AuthorName[]): string {
  if (authors.length === 0) {
    return 'Unknown';
  }

  if (authors.length === 1) {
    return normalizeFamilyName(authors[0]);
  }

  if (authors.length === 2) {
    return `${normalizeFamilyName(authors[0])} & ${normalizeFamilyName(authors[1])}`;
  }

  return `${normalizeFamilyName(authors[0])} et al.`;
}

function mlaInTextAuthors(authors: AuthorName[]): string {
  if (authors.length === 0) {
    return 'Unknown';
  }

  if (authors.length === 1) {
    return normalizeFamilyName(authors[0]);
  }

  if (authors.length === 2) {
    return `${normalizeFamilyName(authors[0])} and ${normalizeFamilyName(authors[1])}`;
  }

  return `${normalizeFamilyName(authors[0])} et al.`;
}

export function formatInlineCitation(
  source: AcademicSource,
  style: CitationStyle,
  citationNumber?: number,
  locator?: string,
): string {
  const locatorSuffix = locator ? `, ${locator}` : '';

  if (style === 'vancouver') {
    return `[${citationNumber ?? '?'}${locatorSuffix}]`;
  }

  if (style === 'mla') {
    // MLA places the page number directly after the author without a comma: (Lovelace 12).
    return `(${mlaInTextAuthors(source.authors)}${locator ? ` ${locator}` : ''})`;
  }

  const yearSuffix = source.year ? `, ${source.year}` : '';

  if (style === 'apa') {
    return `(${apaInTextAuthors(source.authors)}${yearSuffix}${locatorSuffix})`;
  }

  if (style === 'harvard-ctr') {
    return `(${harvardInTextAuthors(source.authors)}${yearSuffix}${locatorSuffix})`;
  }

  return `(${apaInTextAuthors(source.authors)}${yearSuffix}${locatorSuffix})`;
}

/* ------------------------------------------------------------------ */
/* Bibliographies                                                      */
/* ------------------------------------------------------------------ */

function toCslJson(source: AcademicSource) {
  return {
    id: source.id,
    DOI: source.doi,
    URL: source.url,
    title: source.title,
    author: source.authors.map((author) => ({
      given: author.given,
      family: author.family,
      literal: author.literal,
    })),
    issued: source.year ? { 'date-parts': [[source.year]] } : undefined,
    'container-title': source.containerTitle,
    type: 'article-journal',
  };
}

/**
 * APA and Vancouver are delegated to Citation.js with the full list of sources at
 * once. That lets citeproc number Vancouver references sequentially (1., 2., 3.)
 * and sort the APA bibliography alphabetically.
 */
function formatWithCitationJs(sources: AcademicSource[], template: string): string {
  const cite = new Cite(sources.map(toCslJson));
  return cite.format('bibliography', {
    format: 'html',
    template,
    lang: 'en-US',
  });
}

function harvardBibliographyAuthors(authors: AuthorName[]): string {
  if (authors.length === 0) {
    return 'Unknown';
  }

  const formatted = authors.map((author) => {
    const family = normalizeFamilyName(author);
    const initials = initialsFor(author.given);
    return initials ? `${family}, ${initials}` : family;
  });

  if (formatted.length === 1) {
    return formatted[0];
  }

  if (formatted.length <= 3) {
    return `${formatted.slice(0, -1).join(', ')} and ${formatted[formatted.length - 1]}`;
  }

  return `${formatted[0]} et al.`;
}

function stripTrailingPeriod(value: string): string {
  return value.trim().replace(/\.+$/, '');
}

function buildHarvardEntry(source: AcademicSource): string {
  const authors = harvardBibliographyAuthors(source.authors);
  const year = source.year ? `(${source.year})` : '(no date)';
  const title = escapeHtml(stripTrailingPeriod(source.title));
  const container = source.containerTitle?.trim();

  let entry = container
    ? `${escapeHtml(authors)} ${year} ‘${title}’, <i>${escapeHtml(container)}</i>`
    : `${escapeHtml(authors)} ${year} ‘${title}’`;

  if (source.doi) {
    entry += `, doi: ${escapeHtml(source.doi)}.`;
  } else if (source.url) {
    entry += `. Available at: ${escapeHtml(source.url)}`;
  }

  return `${entry}.`.replace(/\.\.$/, '.');
}

function mlaBibliographyAuthors(authors: AuthorName[]): string {
  if (authors.length === 0) {
    return 'Unknown';
  }

  const first = authors[0];
  const firstFormatted = first.literal
    ? first.literal
    : [normalizeFamilyName(first), first.given?.trim()].filter(Boolean).join(', ');

  if (authors.length === 1) {
    return firstFormatted;
  }

  const second = authors[1];
  const secondFormatted = second.literal
    ? second.literal
    : [second.given?.trim(), normalizeFamilyName(second)].filter(Boolean).join(' ');

  if (authors.length === 2) {
    return `${firstFormatted}, and ${secondFormatted}`;
  }

  return `${firstFormatted}, et al.`;
}

function buildMlaEntry(source: AcademicSource): string {
  const authors = mlaBibliographyAuthors(source.authors);
  const title = escapeHtml(stripTrailingPeriod(source.title));
  const container = source.containerTitle?.trim();
  const year = source.year ? `, ${source.year}` : '';

  let entry = container
    ? `${escapeHtml(authors)}. “${title}.” <i>${escapeHtml(container)}</i>${year}`
    : `${escapeHtml(authors)}. “${title}.”${year}`;

  if (source.doi) {
    entry += `, doi:${escapeHtml(source.doi)}.`;
  } else if (source.url) {
    entry += `. ${escapeHtml(source.url)}`;
  }

  return `${entry}.`.replace(/\.\.$/, '.').replace(/\.$/, '.');
}

function compareAlphabetically(left: AcademicSource, right: AcademicSource): number {
  const leftAuthor = normalizeFamilyName(left.authors[0]).toLowerCase();
  const rightAuthor = normalizeFamilyName(right.authors[0]).toLowerCase();

  if (leftAuthor !== rightAuthor) {
    return leftAuthor.localeCompare(rightAuthor);
  }

  return (left.year ?? 0) - (right.year ?? 0);
}

export function formatBibliography(entries: BibliographyItem[], style: CitationStyle): string {
  const sources = entries
    .map((entry) => entry?.source)
    .filter((source): source is AcademicSource => Boolean(source));

  if (sources.length === 0) {
    return '<p class="bibliography-empty">Add citations to build your bibliography.</p>';
  }

  const cslTemplate = CSL_TEMPLATE_BY_STYLE[style];

  if (cslTemplate) {
    try {
      return formatWithCitationJs(sources, cslTemplate);
    } catch {
      // Fall back to the manual formatter below if Citation.js rejects a record.
    }
  }

  const buildEntry = style === 'mla' ? buildMlaEntry : buildHarvardEntry;

  const ordered = style === 'vancouver' ? sources : [...sources].sort(compareAlphabetically);

  const items = ordered.map((source) => `<div class="csl-entry">${buildEntry(source)}</div>`).join('');

  return `<div class="csl-bib-body">${items}</div>`;
}
