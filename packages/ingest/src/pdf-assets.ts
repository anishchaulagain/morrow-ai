import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);

/**
 * Where pdf.js should look for the font metrics and CJK tables it ships.
 *
 * pdf.js loads these itself, lazily, while parsing. Under Node it reads them
 * straight off disk, so it wants a filesystem path rather than a `file://` URL —
 * passing the URL makes every load fail — and it rejects any path without a
 * trailing forward slash, which rules out the native separator on Windows.
 *
 * None of this affects text measurement: advance widths come from the PDF's own
 * font dictionary, or from pdf.js's built-in metrics for the standard 14 fonts,
 * so bounding boxes are identical with or without these files. They matter for
 * drawing glyphs — rasterisation renders blank text without them — and leaving
 * them unresolved logs a warning per page, which buries real diagnostics.
 */
export function pdfAssetPaths(): { standardFontDataUrl: string; cMapUrl: string } {
  const root = dirname(require.resolve('pdfjs-dist/package.json'));
  const asPath = (name: string): string => `${join(root, name).replaceAll('\\', '/')}/`;

  return { standardFontDataUrl: asPath('standard_fonts'), cMapUrl: asPath('cmaps') };
}
