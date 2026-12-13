import { getDocument, type PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { pdfAssetPaths } from './pdf-assets.js';

/**
 * Page rasterisation, for the dashboard's document viewer.
 *
 * Rendering a PDF page needs a real 2-D canvas, and every Node implementation of
 * one is a native module. Depending on a specific binary here would push a
 * compile step into every install of every package that merely wants to read
 * text — and into CI, which needs neither pixels nor a toolchain to run the
 * verification suite.
 *
 * So the canvas arrives as an argument. The caller that actually wants images —
 * the API worker — picks the backend and pays for it; everyone else ingests text
 * and geometry with no native dependency at all. Both `@napi-rs/canvas` and
 * `canvas` satisfy the shape below as they ship.
 */

/** The canvas surface this module needs. Both common Node backends provide it. */
export interface RasterCanvas {
  width: number;
  height: number;
  getContext(contextId: '2d'): unknown;
  /** `@napi-rs/canvas`. */
  encode?(format: 'png'): Promise<Uint8Array> | Uint8Array;
  /** `node-canvas`. */
  toBuffer?(mimeType: string): Uint8Array;
}

export type CanvasFactory = (width: number, height: number) => RasterCanvas;

/**
 * pdf.js types its render parameters against the DOM's canvas interfaces, which
 * this package does not compile with — it targets Node, where those names do not
 * exist. Deriving the parameter type from the method keeps the call checked
 * against whatever pdf.js actually expects, without pulling `lib.dom` into a
 * package that renders no HTML.
 */
type RenderParameters = Parameters<PDFPageProxy['render']>[0];

export interface RasterizeOptions {
  /**
   * Resolution multiplier. 2 renders at roughly 144 DPI, which is the point
   * where small print in a scanned invoice stays legible when a reviewer zooms
   * into a highlighted box.
   */
  scale?: number;
  /** Zero-based page indices to render. Omitted means every page. */
  pages?: readonly number[];
}

export interface PageRaster {
  /** Zero-based page index. */
  pageIndex: number;
  /** Pixel dimensions, which are the PDF point size multiplied by `scale`. */
  width: number;
  height: number;
  png: Uint8Array;
}

/** Read PNG bytes from whichever encoder the supplied canvas implements. */
export async function encodePng(canvas: RasterCanvas): Promise<Uint8Array> {
  if (typeof canvas.encode === 'function') return await canvas.encode('png');
  if (typeof canvas.toBuffer === 'function') return canvas.toBuffer('image/png');

  throw new Error(
    'canvas provides neither encode("png") nor toBuffer("image/png"); ' +
      'pass a canvas from @napi-rs/canvas or node-canvas',
  );
}

/**
 * Render pages of a PDF to PNG.
 *
 * Pages are rendered one at a time rather than in parallel: a full-page raster
 * at scale 2 is tens of megabytes uncompressed, and a hundred-page document
 * rendered concurrently would exhaust memory for no gain, since the work is
 * CPU-bound in a single process anyway.
 */
export async function rasterizePdf(
  data: Uint8Array,
  createCanvas: CanvasFactory,
  options: RasterizeOptions = {},
): Promise<PageRaster[]> {
  const { scale = 2, pages } = options;
  const { standardFontDataUrl, cMapUrl } = pdfAssetPaths();

  const loadingTask = getDocument({
    data: Uint8Array.from(data),
    standardFontDataUrl,
    cMapUrl,
    cMapPacked: true,
  });

  try {
    const document = await loadingTask.promise;

    const wanted = pages ?? Array.from({ length: document.numPages }, (_, index) => index);

    const rasters: PageRaster[] = [];

    for (const pageIndex of wanted) {
      if (pageIndex < 0 || pageIndex >= document.numPages) continue;

      const page = await document.getPage(pageIndex + 1);
      try {
        const viewport = page.getViewport({ scale });
        const width = Math.ceil(viewport.width);
        const height = Math.ceil(viewport.height);

        const canvas = createCanvas(width, height);
        const context = canvas.getContext('2d');

        await page.render({ canvas, canvasContext: context, viewport } as RenderParameters).promise;

        rasters.push({ pageIndex, width, height, png: await encodePng(canvas) });
      } finally {
        page.cleanup();
      }
    }

    return rasters;
  } finally {
    await loadingTask.destroy();
  }
}
