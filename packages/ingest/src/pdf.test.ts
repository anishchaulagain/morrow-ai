import { afterEach, describe, expect, it, vi } from 'vitest';
import { ingestPdf } from './pdf.js';
import { INVOICE, buildPdf } from './pdf-fixture.js';
import { PageIndex } from './span-index.js';

describe('ingestPdf', () => {
  it('reports the page count and page geometry', async () => {
    const document = await ingestPdf(buildPdf([INVOICE]));

    expect(document.pageCount).toBe(1);
    expect(document.pages).toHaveLength(1);
    expect(document.pages[0]).toMatchObject({ index: 0, width: 612, height: 792 });
  });

  it('extracts text in reading order', async () => {
    const document = await ingestPdf(buildPdf([INVOICE]));

    expect(document.pages[0]?.spans.map((s) => s.text)).toEqual([
      'Invoice 4471',
      'Total due: $1,240.50',
    ]);
  });

  it('places boxes in top-left origin space', async () => {
    // Written at PDF y=720 on a 792pt page, so it sits 72pt below the top edge
    // and its 12pt line reaches up to y=60.
    const document = await ingestPdf(buildPdf([INVOICE]));
    const box = document.pages[0]?.spans[0]?.box;

    expect(box?.x0).toBeCloseTo(72, 1);
    expect(box?.y1).toBeCloseTo(72, 1);
    expect(box?.y0).toBeCloseTo(60, 1);
  });

  it('orders boxes down the page, not up it', async () => {
    // The second line is lower on the page, so it must have the larger y. If
    // the axis flip were missed, this is the assertion that would catch it.
    const [first, second] = (await ingestPdf(buildPdf([INVOICE]))).pages[0]?.spans ?? [];

    expect(second!.box.y0).toBeGreaterThan(first!.box.y0);
  });

  it('assembles page text with a line break between rows', async () => {
    const document = await ingestPdf(buildPdf([INVOICE]));

    expect(document.pages[0]?.text).toBe('Invoice 4471\nTotal due: $1,240.50');
  });

  it('parses every page of a multi-page document', async () => {
    const document = await ingestPdf(
      buildPdf([INVOICE, [['Terms and conditions', 72, 700]], [['Page three', 72, 700]]]),
    );

    expect(document.pageCount).toBe(3);
    expect(document.pages.map((p) => p.index)).toEqual([0, 1, 2]);
    expect(document.pages[1]?.spans[0]?.text).toBe('Terms and conditions');
  });

  it('honours maxPages while still reporting the true page count', async () => {
    const document = await ingestPdf(
      buildPdf([INVOICE, [['Terms and conditions', 72, 700]], [['Page three', 72, 700]]]),
      { maxPages: 2 },
    );

    expect(document.pageCount).toBe(3);
    expect(document.pages).toHaveLength(2);
  });

  it('scales coordinates on request', async () => {
    const document = await ingestPdf(buildPdf([INVOICE]), { scale: 2 });

    expect(document.pages[0]?.width).toBe(1224);
    expect(document.pages[0]?.spans[0]?.box.x0).toBeCloseTo(144, 1);
  });

  it('reads document metadata when present', async () => {
    const document = await ingestPdf(buildPdf([INVOICE], 'Invoice 4471'));

    expect(document.metadata?.['Title']).toBe('Invoice 4471');
  });

  it("does not consume the caller's buffer", async () => {
    // pdf.js transfers ownership of the array it is handed. Without a copy the
    // second ingestion here would see a detached buffer and return nothing.
    const data = buildPdf([INVOICE]);

    const first = await ingestPdf(data);
    const second = await ingestPdf(data);

    expect(data.byteLength).toBeGreaterThan(0);
    expect(second.pages[0]?.text).toBe(first.pages[0]?.text);
  });

  it('rejects a file that is not a PDF', async () => {
    await expect(ingestPdf(new Uint8Array([1, 2, 3, 4]))).rejects.toThrow();
  });
});

describe('ingestPdf diagnostics', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('resolves its font data instead of warning once per page', async () => {
    // pdf.js reports a failed asset load as a warning and carries on, so this
    // only ever shows up as noise — until rasterisation renders blank glyphs.
    // The path it needs is unusual enough to regress silently.
    const warnings: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      warnings.push(args.map(String).join(' '));
    });

    await ingestPdf(buildPdf([INVOICE, INVOICE]));

    expect(warnings.filter((w) => w.includes('Unable to load font data'))).toEqual([]);
    expect(warnings.filter((w) => w.includes('standardFontDataUrl'))).toEqual([]);
  });
});

describe('ingestPdf feeding the span index', () => {
  it('grounds a quote from a real parse to a real rectangle', async () => {
    // The end-to-end claim this package exists to support: text pulled out of a
    // PDF can be searched for a model's quote and answered with coordinates.
    const document = await ingestPdf(buildPdf([INVOICE]));
    const index = new PageIndex(document.pages[0]!);

    const match = index.find('Total due: $1,240.50');

    expect(match.matchKind).toBe('EXACT');
    expect(match.box?.y1).toBeCloseTo(92, 1);
    expect(match.box?.x0).toBeCloseTo(72, 1);
  });

  it('reports a fabricated quote as absent', async () => {
    const document = await ingestPdf(buildPdf([INVOICE]));
    const index = new PageIndex(document.pages[0]!);

    expect(index.find('Total due: $9,999.00').matchKind).toBe('NONE');
  });
});
