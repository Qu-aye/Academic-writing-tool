import pdfParse from 'pdf-parse';

/** Cap stored text so one PDF cannot fill a database document. */
export const MAX_EXTRACTED_TEXT_CHARS = 300_000;

export type PdfTextStatus = 'ready' | 'empty' | 'failed';

export type PdfTextResult = {
  text: string;
  pageCount?: number;
  status: PdfTextStatus;
  truncated: boolean;
};

/** Cleans parser output and cuts it to the storage limit at a word boundary. */
export function normalizeExtractedText(raw: string): { text: string; truncated: boolean } {
  const cleaned = raw
    .replace(/\u0000/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();

  if (cleaned.length <= MAX_EXTRACTED_TEXT_CHARS) {
    return { text: cleaned, truncated: false };
  }

  const cut = cleaned.slice(0, MAX_EXTRACTED_TEXT_CHARS);
  const lastBreak = Math.max(cut.lastIndexOf(' '), cut.lastIndexOf('\n'));
  const text = (lastBreak > MAX_EXTRACTED_TEXT_CHARS * 0.9 ? cut.slice(0, lastBreak) : cut).trimEnd();

  return { text, truncated: true };
}

/**
 * Extracts text and the page count from a PDF. Some PDFs are scans with no
 * text layer, and some are damaged or encrypted. Neither case throws: the
 * result states what happened instead.
 */
export async function extractPdfText(buffer: Buffer): Promise<PdfTextResult> {
  try {
    // pdf-parse fails on a Node Buffer in current Node versions; it needs a
    // plain Uint8Array view of the same bytes.
    const parsed = await pdfParse(new Uint8Array(buffer));
    const pageCount =
      Number.isFinite(parsed.numpages) && parsed.numpages > 0 ? parsed.numpages : undefined;
    const { text, truncated } = normalizeExtractedText(parsed.text ?? '');

    return {
      text,
      pageCount,
      status: text ? 'ready' : 'empty',
      truncated,
    };
  } catch {
    return { text: '', status: 'failed', truncated: false };
  }
}
