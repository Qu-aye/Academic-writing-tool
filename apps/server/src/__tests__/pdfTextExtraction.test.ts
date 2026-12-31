import { describe, expect, it } from 'vitest';
import {
  MAX_EXTRACTED_TEXT_CHARS,
  extractPdfText,
  normalizeExtractedText,
} from '../services/pdfTextExtraction.js';
import { buildTestPdf } from './helpers/pdfFixture.js';

describe('PDF text extraction', () => {
  it('reads the text and page count from a PDF', async () => {
    const result = await extractPdfText(buildTestPdf('Hello PDF Library'));

    expect(result.status).toBe('ready');
    expect(result.pageCount).toBe(1);
    expect(result.text).toContain('Hello PDF Library');
    expect(result.truncated).toBe(false);
  });

  it('reports a failed extraction for damaged PDF bytes', async () => {
    const result = await extractPdfText(Buffer.from('%PDF-1.4 not really a pdf'));

    expect(result).toEqual({ text: '', status: 'failed', truncated: false });
  });

  it('normalizes whitespace and removes NUL characters', () => {
    const result = normalizeExtractedText('  Line one \t\r\n\r\n\r\n\r\nLine\u0000 two  ');

    expect(result.text).toBe('Line one\n\nLine two');
    expect(result.truncated).toBe(false);
  });

  it('cuts long text at a word boundary and marks it as truncated', () => {
    const long = `${'word '.repeat(MAX_EXTRACTED_TEXT_CHARS / 5 + 100)}end`;
    const result = normalizeExtractedText(long);

    expect(result.truncated).toBe(true);
    expect(result.text.length).toBeLessThanOrEqual(MAX_EXTRACTED_TEXT_CHARS);
    expect(result.text.endsWith('word')).toBe(true);
  });

  it('keeps text at the limit unchanged', () => {
    const exact = 'a'.repeat(MAX_EXTRACTED_TEXT_CHARS);
    const result = normalizeExtractedText(exact);

    expect(result.truncated).toBe(false);
    expect(result.text.length).toBe(MAX_EXTRACTED_TEXT_CHARS);
  });
});
