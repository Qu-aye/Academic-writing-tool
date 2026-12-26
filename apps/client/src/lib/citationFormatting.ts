import Cite from 'citation-js';
import type { AcademicSource, AuthorName, CitationStyle } from '../types';
import {
  buildHarvardReference,
  escapeHtml,
  normalizePages,
  sanitizeAuthors,
} from '../../../server/src/shared/citationCore';
import { sanitizeHtml } from '../../../server/src/shared/htmlSanitizer';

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

/* ------------------------------------------------------------------ */
/* In-text citations                                                   */
/* ------------------------------------------------------------------ */

function harvardInTextAuthors(authors: AuthorName[]): string {
  const valid = sanitizeAuthors(authors);

  if (valid.length === 0) {
    return 'Unknown';
  }

  if (valid.length === 1) {
    return normalizeFamilyName(valid[0]);
  }

  if (valid.length === 2) {
    return `${normalizeFamilyName(valid[0])} and ${normalizeFamilyName(valid[1])}`;
  }

  if (valid.length === 3) {
    return `${normalizeFamilyName(valid[0])}, ${normalizeFamilyName(valid[1])} and ${normalizeFamilyName(valid[2])}`;
  }

  return `${normalizeFamilyName(valid[0])} et al.`;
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

/** Fields a user should review before a journal reference is complete. */
export function missingMetadataFields(
  source: AcademicSource,
): Array<'volume' | 'issue' | 'pages'> {
  const missing: Array<'volume' | 'issue' | 'pages'> = [];

  if (!source.volume?.trim()) {
    missing.push('volume');
  }

  if (!source.issue?.trim()) {
    missing.push('issue');
  }

  if (!normalizePages(source.pages) && !source.articleNumber?.trim()) {
    missing.push('pages');
  }

  return missing;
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

function stripTrailingPeriod(value: string): string {
  return value.trim().replace(/\.+$/, '');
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

  return `${entry}.`.replace(/\.\.$/, '.');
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
  let html: string | null = null;

  if (cslTemplate) {
    try {
      html = formatWithCitationJs(sources, cslTemplate);
    } catch {
      // Fall back to the manual formatter below if Citation.js rejects a record.
      html = null;
    }
  }

  if (html === null) {
    const buildEntry = style === 'mla' ? buildMlaEntry : buildHarvardReference;
    const ordered = style === 'vancouver' ? sources : [...sources].sort(compareAlphabetically);
    const items = ordered
      .map((source) => `<div class="csl-entry">${buildEntry(source)}</div>`)
      .join('');

    html = `<div class="csl-bib-body">${items}</div>`;
  }

  // The HTML is inserted with dangerouslySetInnerHTML. Titles and author names
  // come from external providers, so clean the result again before rendering.
  return sanitizeHtml(html);
}
