/**
 * Pure citation helpers shared by the server and the client.
 *
 * This file lives under apps/server because the server's tsc build only emits
 * files inside apps/server/src; the client imports it with a relative path.
 * Keep it free of imports and Node/DOM APIs.
 */

export type CitationAuthorName = {
  given?: string;
  family?: string;
  literal?: string;
};

export type HarvardReferenceSource = {
  title: string;
  authors: CitationAuthorName[];
  year?: number;
  containerTitle?: string;
  volume?: string;
  issue?: string;
  pages?: string;
  articleNumber?: string;
  doi?: string;
  url?: string;
  accessDate?: string;
};

const MINOR_TITLE_WORDS = new Set([
  'a',
  'an',
  'and',
  'as',
  'at',
  'but',
  'by',
  'for',
  'from',
  'in',
  'into',
  'nor',
  'of',
  'on',
  'or',
  'the',
  'to',
  'vs',
  'with',
]);

const PROPER_NOUNS = new Set([
  'africa',
  'african',
  'america',
  'american',
  'asia',
  'asian',
  'australia',
  'australian',
  'britain',
  'british',
  'canada',
  'canadian',
  'china',
  'chinese',
  'europe',
  'european',
  'france',
  'french',
  'germany',
  'german',
  'india',
  'indian',
  'japan',
  'japanese',
  'london',
  'nigeria',
  'nigerian',
  'paris',
]);

const NOISE_AUTHOR_WORDS = new Set([
  'india',
  'usa',
  'u.s.a.',
  'u.s.a',
  'us',
  'u.s.',
  'uk',
  'u.k.',
  'united states',
  'united kingdom',
  'england',
  'china',
  'japan',
  'australia',
  'canada',
  'germany',
  'france',
  'department',
  'university',
  'hospital',
  'institute',
  'college',
  'school',
  'faculty',
  'et al',
  'et al.',
  'etc',
  'etc.',
]);

const NOISE_AUTHOR_PATTERN =
  /\b(department|university|hospital|institute|college|faculty|ministry|centre|center)\b/i;

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

export function collapseWhitespace(value?: string): string {
  return (value ?? '').replace(/\s+/g, ' ').trim();
}

/** Strips HTML tags and common entities, then collapses whitespace. */
export function stripMarkup(value?: string): string {
  return collapseWhitespace(
    (value ?? '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>'),
  );
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

/** Collapses whitespace, strips wrapping quotes and a trailing full stop. */
export function normalizeText(value: string | undefined, fallback: string): string {
  if (!value) {
    return fallback;
  }

  const normalized = value
    .replace(/\s+/g, ' ')
    .replace(/^[\s"'“”‘’]+/, '')
    .replace(/[\s"'“”‘’]+$/, '')
    .replace(/\.+$/, '')
    .trim();

  return normalized || fallback;
}

/** Drops country names, affiliations and other non-person tokens; keeps order. */
export function sanitizeAuthors(authors: CitationAuthorName[] = []): CitationAuthorName[] {
  const cleaned: CitationAuthorName[] = [];
  const seen = new Set<string>();

  for (const author of authors) {
    if (!author || typeof author !== 'object') {
      continue;
    }

    const family = collapseWhitespace(author.family);
    const given = collapseWhitespace(author.given);
    const literal = collapseWhitespace(author.literal);

    if (!family && !given && !literal) {
      continue;
    }

    const noiseCandidate = (family || literal || given).toLowerCase();
    if (
      NOISE_AUTHOR_WORDS.has(noiseCandidate) ||
      NOISE_AUTHOR_PATTERN.test(family || literal || given)
    ) {
      continue;
    }

    const next: CitationAuthorName = {};
    if (family) next.family = family;
    if (given) next.given = given;
    if (!family && !given && literal) next.literal = literal;

    const key = `${(next.family ?? '').toLowerCase()}|${(next.given ?? '').toLowerCase()}|${(next.literal ?? '').toLowerCase()}`;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    cleaned.push(next);
  }

  return cleaned;
}

/** Strips `doi:`, resolver URLs, whitespace and trailing punctuation. */
export function normalizeDoi(value?: string): string | undefined {
  if (!value) {
    return undefined;
  }

  let candidate = value.trim();
  candidate = candidate.replace(/^doi:\s*/i, '');
  candidate = candidate.replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '');

  try {
    candidate = decodeURIComponent(candidate);
  } catch {
    // Keep the raw value when it contains a stray percent sign.
  }

  candidate = candidate.trim().replace(/[.,;\s]+$/g, '');

  if (/^10\.\d{4,9}\/\S+$/.test(candidate)) {
    return candidate;
  }

  const match = candidate.match(/10\.\d{4,9}\/[-._;()/:A-Z0-9]+/i);
  return match ? match[0].replace(/[.,;]+$/g, '') : undefined;
}

export function extractDoi(...values: Array<string | undefined>): string | undefined {
  for (const value of values) {
    const doi = normalizeDoi(value);
    if (doi) {
      return doi;
    }
  }

  return undefined;
}

export function normalizePages(value?: string): string | undefined {
  const cleaned = collapseWhitespace(value)
    .replace(/\s*[-–—−]\s*/g, '–')
    .replace(/[–—]+/g, '–');

  return cleaned || undefined;
}

export function normalizePageRange(firstPage?: string, lastPage?: string): string | undefined {
  const first = collapseWhitespace(firstPage);
  const last = collapseWhitespace(lastPage);

  if (!first) {
    return undefined;
  }

  return normalizePages(last && last !== first ? `${first}-${last}` : first);
}

export function formatAccessDate(date: Date = new Date()): string {
  return `${date.getDate()} ${MONTH_NAMES[date.getMonth()]} ${date.getFullYear()}`;
}

/** Splits a display name into family and given parts without guessing affiliations. */
export function parseStructuredAuthorName(name?: string): CitationAuthorName | undefined {
  const cleaned = collapseWhitespace(name);

  if (!cleaned) {
    return undefined;
  }

  if (cleaned.includes(',')) {
    const [family, ...rest] = cleaned.split(',');
    return { family: collapseWhitespace(family), given: collapseWhitespace(rest.join(' ')) };
  }

  const parts = cleaned.split(' ');

  if (parts.length === 1) {
    return { literal: cleaned };
  }

  // PubMed and OpenAlex style: "Manhas RS" or "Manhas R S".
  const last = parts[parts.length - 1];
  if (parts.length === 2 && /^[A-Z]{1,4}$/.test(last)) {
    return {
      family: parts[0],
      given: last.split('').join(' '),
    };
  }

  return {
    given: parts.slice(0, -1).join(' '),
    family: parts[parts.length - 1],
  };
}

export function initialsFor(given?: string): string {
  if (!given?.trim()) {
    return '';
  }

  return given
    .replace(/\./g, ' ')
    .split(/[\s-]+/)
    .filter(Boolean)
    .map((part) => `${part.charAt(0).toUpperCase()}.`)
    .join('');
}

function splitWord(word: string): { lead: string; core: string; trail: string } {
  const match = word.match(/^([^\p{L}\p{N}]*)(.*?)([^\p{L}\p{N}]*)$/u);

  if (!match) {
    return { lead: '', core: word, trail: '' };
  }

  return { lead: match[1], core: match[2], trail: match[3] };
}

function isAcronymWord(core: string): boolean {
  const letters = core.match(/[A-Z]/g) ?? [];
  return /^[A-Z][A-Z0-9/&.]*$/.test(core) && letters.length >= 2;
}

function hasInternalCaps(core: string): boolean {
  return /^[a-z]+[A-Z]/.test(core) || /^[A-Z][a-z]+[A-Z]/.test(core);
}

function sentenceWord(core: string, forceCapitalize: boolean): string {
  if (!core) {
    return core;
  }

  if (isAcronymWord(core) || hasInternalCaps(core)) {
    return core;
  }

  if (core.includes('-')) {
    return core
      .split('-')
      .map((part, index) => sentenceWord(part, forceCapitalize && index === 0))
      .join('-');
  }

  const lower = core.toLowerCase();

  if (PROPER_NOUNS.has(lower) || forceCapitalize) {
    return lower.charAt(0).toUpperCase() + lower.slice(1);
  }

  return lower;
}

/** Sentence case for article titles: first word, words after a colon and acronyms keep capitals. */
function sentenceCaseTitle(value: string): string {
  const words = value.split(/\s+/).filter(Boolean);
  let capitalizeNext = true;

  return words
    .map((word) => {
      const { lead, core, trail } = splitWord(word);
      const next = sentenceWord(core, capitalizeNext);
      capitalizeNext = /[:?!]/.test(trail) || core.endsWith(':');
      return `${lead}${next}${trail}`;
    })
    .join(' ');
}

function titleCaseWord(core: string, isEdge: boolean): string {
  if (!core) {
    return core;
  }

  if (isAcronymWord(core) || hasInternalCaps(core)) {
    return core;
  }

  if (core.includes('-')) {
    return core
      .split('-')
      .map((part, index, parts) =>
        titleCaseWord(part, isEdge && (index === 0 || index === parts.length - 1)),
      )
      .join('-');
  }

  const lower = core.toLowerCase();

  if (!isEdge && MINOR_TITLE_WORDS.has(lower)) {
    return lower;
  }

  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

/** Title Case for journal names; short linking words stay lowercase unless first/last. */
function titleCaseJournal(value: string): string {
  const words = value.split(/\s+/).filter(Boolean);
  let capitalizeNext = false;

  return words
    .map((word, index) => {
      const { lead, core, trail } = splitWord(word);
      const isEdge = index === 0 || index === words.length - 1 || capitalizeNext;
      const next = titleCaseWord(core, isEdge);
      capitalizeNext = /[:?!]/.test(trail) || core.endsWith(':');
      return `${lead}${next}${trail}`;
    })
    .join(' ');
}

function harvardAuthors(authors: CitationAuthorName[]): string {
  const valid = sanitizeAuthors(authors);

  if (valid.length === 0) {
    return 'Unknown';
  }

  const formatted = valid.map((author) => {
    if (author.literal && !author.family && !author.given) {
      return author.literal;
    }

    const family = author.family?.trim() || author.given?.trim() || 'Unknown';
    const initials = initialsFor(author.given);
    return initials ? `${family}, ${initials}` : family;
  });

  if (formatted.length === 1) {
    return formatted[0];
  }

  if (formatted.length === 2) {
    return `${formatted[0]} and ${formatted[1]}`;
  }

  // Cite Them Right 12th ed.: no Oxford comma and no "et al." in the reference list.
  return `${formatted.slice(0, -1).join(', ')} and ${formatted[formatted.length - 1]}`;
}

/**
 * Harvard Cite Them Right (12th ed.) journal article entry as HTML, used by
 * both the client bibliography panel and the server citation endpoint.
 */
export function buildHarvardReference(source: HarvardReferenceSource): string {
  const authors = escapeHtml(harvardAuthors(source.authors));
  const year = source.year ? `(${source.year})` : '(no date)';
  const title = escapeHtml(sentenceCaseTitle(normalizeText(source.title, 'Untitled work')));
  const container = source.containerTitle
    ? titleCaseJournal(normalizeText(source.containerTitle, ''))
    : '';

  let entry = container
    ? `${authors} ${year} ‘${title}’, <i>${escapeHtml(container)}</i>`
    : `${authors} ${year} ‘${title}’`;

  const volume = source.volume?.trim();
  const issue = source.issue?.trim();
  const pages = normalizePages(source.pages);
  const articleNumber = source.articleNumber?.trim();

  if (volume) {
    entry += `, ${escapeHtml(volume)}`;
  }

  if (issue) {
    entry += `(${escapeHtml(issue)})`;
  }

  if (pages) {
    const isSinglePage = !/[–,—-]/.test(pages);
    entry += `, ${isSinglePage ? 'p.' : 'pp.'} ${escapeHtml(pages)}`;
  } else if (articleNumber) {
    entry += `, ${escapeHtml(articleNumber)}`;
  }

  const doi = normalizeDoi(source.doi);

  if (doi) {
    entry += `. Available at: https://doi.org/${escapeHtml(doi)}`;
  } else if (source.url?.trim()) {
    const accessDate = source.accessDate?.trim() || formatAccessDate();
    entry += `. Available at: ${escapeHtml(source.url.trim())} (Accessed: ${escapeHtml(accessDate)})`;
  }

  return `${entry}.`;
}
