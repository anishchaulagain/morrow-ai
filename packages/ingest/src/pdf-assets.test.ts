import { access } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { pdfAssetPaths } from './pdf-assets.js';

describe('pdfAssetPaths', () => {
  it('ends each path with a forward slash', () => {
    // pdf.js rejects a factory path without one, which on Windows rules out
    // the native separator.
    const { standardFontDataUrl, cMapUrl } = pdfAssetPaths();

    expect(standardFontDataUrl.endsWith('/')).toBe(true);
    expect(cMapUrl.endsWith('/')).toBe(true);
  });

  it('uses filesystem paths rather than file:// URLs', () => {
    // Under Node pdf.js reads these with fs.readFile, which cannot open a
    // file:// string — the failure is silent except for a per-page warning.
    const { standardFontDataUrl, cMapUrl } = pdfAssetPaths();

    for (const path of [standardFontDataUrl, cMapUrl]) {
      expect(path.startsWith('file:')).toBe(false);
      expect(path).not.toContain('\\');
    }
  });

  it('points at files that are actually there', async () => {
    const { standardFontDataUrl, cMapUrl } = pdfAssetPaths();

    await expect(
      access(`${standardFontDataUrl}LiberationSans-Regular.ttf`),
    ).resolves.toBeUndefined();
    await expect(access(`${cMapUrl}Adobe-Japan1-0.bcmap`)).resolves.toBeUndefined();
  });
});
