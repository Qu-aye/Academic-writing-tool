import type { AuthorName } from '../types.js';
import {
  collapseWhitespace,
  normalizePages,
  parseStructuredAuthorName,
  sanitizeAuthors,
} from '../shared/citationCore.js';

export type PublisherPdfMetadata = {
  authors: AuthorName[];
  pages?: string;
};

const AFFILIATION_LINE_PATTERN =
  /\b(department|university|hospital|institute|college|faculty|school of|centre|center|corresponding author|abstract)\b/i;
const PAGE_RANGE_PATTERN =
  /\b(?:Pages?\s+|pp?\.\s*)(\d{1,5})\s*[-–—]\s*(\d{1,5})\b/i;

function parsePageRange(text: string): string | undefined {
  const match = text.match(PAGE_RANGE_PATTERN);

  if (!match) {
    return undefined;
  }

  const start = Number(match[1]);
  const end = Number(match[2]);

  return end > start && end - start < 1000 ? normalizePages(`${start}-${end}`) : undefined;
}

function parseBylineAuthors(lines: string[]): AuthorName[] {
  const headingIndex = lines.findIndex((line) => /^authors?\b[:\s]*$/i.test(line));

  if (headingIndex === -1) {
    return [];
  }

  const rawNames: string[] = [];

  for (const line of lines.slice(headingIndex + 1)) {
    if (AFFILIATION_LINE_PATTERN.test(line)) {
      break;
    }

    for (const piece of line.split(/[,;]+/)) {
      // Drop superscript markers before and after the name.
      const name = collapseWhitespace(
        piece.replace(/^[^\p{L}]+/u, '').replace(/[\d*†‡§]+$/u, ''),
      );

      if (name) {
        rawNames.push(name);
      }
    }
  }

  return sanitizeAuthors(
    rawNames
      .map((name) => parseStructuredAuthorName(name))
      .filter((author): author is AuthorName => Boolean(author)),
  );
}

/**
 * Extracts authors and page range from the first page of a publisher PDF.
 * Only structured byline text is used; affiliation lines stop the author list.
 */
export function parsePublisherPdfText(text: string): PublisherPdfMetadata {
  const lines = text
    .split(/\r?\n/)
    .map((line) => collapseWhitespace(line))
    .filter(Boolean);

  return {
    authors: parseBylineAuthors(lines),
    pages: parsePageRange(text),
  };
}
