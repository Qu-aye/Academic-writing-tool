import { z } from 'zod';

const MAX_CITATIONS = 500;

/**
 * Stored citation sources. The request body is capped at 5 mb and the array at
 * 500 entries, so per-field length limits would only add magic numbers and
 * reject otherwise usable legacy drafts.
 */
export const authorSchema = z.object({
  given: z.string().trim().optional(),
  family: z.string().trim().optional(),
  literal: z.string().trim().optional(),
});

export const academicSourceSchema = z.object({
  id: z.string().trim().min(1),
  provider: z.enum(['semantic-scholar', 'crossref', 'pubmed', 'openalex']),
  title: z.string().trim().min(1),
  authors: z.array(authorSchema).default([]),
  year: z.number().int().min(1500).max(2100).optional(),
  containerTitle: z.string().trim().optional(),
  volume: z.string().trim().optional(),
  issue: z.string().trim().optional(),
  pages: z.string().trim().optional(),
  articleNumber: z.string().trim().optional(),
  accessDate: z.string().trim().optional(),
  doi: z.string().trim().optional(),
  url: z.string().trim().url().optional(),
  abstract: z.string().optional(),
  pubmedId: z.string().trim().optional(),
  semanticScholarId: z.string().trim().optional(),
});

export const citationsSchema = z.array(academicSourceSchema).max(MAX_CITATIONS);

export type CitationIssueResponse = {
  error: string;
  citationIndex?: number;
  field?: string;
};

/**
 * Turns a rejected document payload into a message that names the citation
 * entry and field, so a draft that suddenly fails autosave says why.
 */
export function describeCitationIssue(error: z.ZodError): CitationIssueResponse | undefined {
  const issue = error.issues.find((entry) => entry.path[0] === 'citations');

  if (!issue) {
    return undefined;
  }

  const [citationIndex, ...fieldPath] = issue.path.slice(1);

  if (typeof citationIndex !== 'number') {
    return { error: `The citations payload is invalid: ${issue.message}` };
  }

  if (fieldPath.length === 0) {
    return {
      error: `Citation ${citationIndex + 1} is invalid: ${issue.message}`,
      citationIndex,
    };
  }

  const field = fieldPath.map(String).join('.');

  return {
    error: `Citation ${citationIndex + 1} is invalid at "${field}": ${issue.message}`,
    citationIndex,
    field,
  };
}
