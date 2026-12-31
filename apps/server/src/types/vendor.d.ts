declare module 'pdf-parse' {
  type PdfParseResult = {
    text: string;
    numpages: number;
  };

  type PdfParseOptions = { max?: number };

  export default function pdfParse(
    dataBuffer: Buffer | Uint8Array,
    options?: PdfParseOptions,
  ): Promise<PdfParseResult>;
}

declare module 'word-extractor' {
  type ExtractedDocument = {
    getBody(): string;
  };

  export default class WordExtractor {
    extract(filePath: string): Promise<ExtractedDocument>;
  }
}
