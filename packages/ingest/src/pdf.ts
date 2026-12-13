import {
  getDocument,
  type PDFDocumentProxy,
  type PDFPageProxy,
} from 'pdfjs-dist/legacy/build/pdf.mjs';
import { pdfAssetPaths } from './pdf-assets.js';
import { joinSpans } from './span-index.js';
import { textItemsToSpans, type TextItemLike } from './transform.js';
import type { IngestedDocument, IngestedPage } from './types.js';

/**
 * PDF parsing, the one place in the system that touches pdf.js.
 *
 * Everything the verification layer believes about a document starts here, so
 * the module stays thin: pull text items and page geometry out of pdf.js, hand
 * them to the pure transform, and return plain data. Keeping it thin is what
 * allows the parts that can actually be wrong — matrix arithmetic, line
 * assembly, search — to be tested without a PDF in the loop.
 */

export interface IngestPdfOptions {
  /** Password for an encrypted document. */
  password?: string;
  /** Stop after this many pages. Omitted means the whole document. */
  maxPages?: number;
  /**
   * Coordinate scale. The default of 1 keeps spans in PDF points, the same
   * space the Page dimensions are stored in, so a box means the same thing
   * whether it came from ingestion or from the database.
   */
  scale?: number;
}

/**
 * pdf.js does not re-export its text item types, so they are derived from the
 * method that returns them — which also means this stays correct if the shape
 * changes under a future version.
 */
type TextContentItem = Awaited<ReturnType<PDFPageProxy['getTextContent']>>['items'][number];

/** pdf.js emits marked-content markers alongside text; only text items have `str`. */
function isTextItem(item: TextContentItem): item is TextContentItem & TextItemLike {
  return 'str' in item && Array.isArray(item.transform);
}

/**
 * Parse a PDF into pages, spans and bounding boxes.
 *
 * The input buffer is copied before being handed over because pdf.js transfers
 * ownership of what it is given and leaves the caller's view detached — a
 * surprise that turns an innocent "ingest it twice" into an empty second result.
 */
export async function ingestPdf(
  data: Uint8Array,
  options: IngestPdfOptions = {},
): Promise<IngestedDocument> {
  const { password, maxPages, scale = 1 } = options;
  const { standardFontDataUrl, cMapUrl } = pdfAssetPaths();

  const loadingTask = getDocument({
    data: Uint8Array.from(data),
    standardFontDataUrl,
    cMapUrl,
    cMapPacked: true,
    ...(password === undefined ? {} : { password }),
  });

  try {
    const document = await loadingTask.promise;
    const pageCount = document.numPages;
    const limit = maxPages === undefined ? pageCount : Math.min(maxPages, pageCount);

    const pages: IngestedPage[] = [];
    for (let number = 1; number <= limit; number++) {
      pages.push(await ingestPage(document, number, scale));
    }

    const metadata = await readMetadata(document);

    return { pageCount, pages, ...(metadata ? { metadata } : {}) };
  } finally {
    // Releases the worker and its buffers whether or not parsing succeeded; a
    // batch run that leaks one per document will exhaust memory long before it
    // finishes the batch.
    await loadingTask.destroy();
  }
}

async function ingestPage(
  document: PDFDocumentProxy,
  pageNumber: number,
  scale: number,
): Promise<IngestedPage> {
  const page: PDFPageProxy = await document.getPage(pageNumber);

  try {
    const viewport = page.getViewport({ scale });
    const content = await page.getTextContent();
    const spans = textItemsToSpans(content.items.filter(isTextItem), viewport);

    return {
      index: pageNumber - 1,
      width: viewport.width,
      height: viewport.height,
      // Assembled from spans rather than from pdf.js's own join, so that every
      // offset in this string traces back to a rectangle. See PageIndex.
      text: joinSpans(spans).text,
      spans,
    };
  } finally {
    page.cleanup();
  }
}

async function readMetadata(
  document: PDFDocumentProxy,
): Promise<Record<string, unknown> | undefined> {
  try {
    const { info } = await document.getMetadata();
    if (typeof info !== 'object' || info === null) return undefined;
    return { ...(info as Record<string, unknown>) };
  } catch {
    // Metadata is decoration. A malformed info dictionary is not a reason to
    // fail an ingestion whose text and geometry parsed perfectly well.
    return undefined;
  }
}
