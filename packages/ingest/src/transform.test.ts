import { Util } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { describe, expect, it } from 'vitest';
import { composeMatrix, textItemToBox, textItemsToSpans, type ViewportLike } from './transform.js';

/** An unrotated page at scale 1: flip the y-axis about the page height. */
function viewport(height = 792, scale = 1): ViewportLike {
  return {
    width: 612 * scale,
    height: height * scale,
    scale,
    transform: [scale, 0, 0, -scale, 0, height * scale],
  };
}

function item(transform: number[], width: number, height = 12) {
  return { str: 'Total due: $1,240.50', transform, width, height };
}

describe('composeMatrix', () => {
  it('leaves a matrix unchanged when composed with the identity', () => {
    expect(composeMatrix([1, 0, 0, 1, 0, 0], [12, 0, 0, 12, 72, 720])).toEqual([
      12, 0, 0, 12, 72, 720,
    ]);
  });

  it('agrees with pdf.js Util.transform', () => {
    // The whole coordinate system rests on this arithmetic, so it is checked
    // against the implementation pdf.js uses internally rather than against
    // numbers worked out by hand once.
    const cases: [number[], number[]][] = [
      [
        [1, 0, 0, -1, 0, 792],
        [12, 0, 0, 12, 72, 720],
      ],
      [
        [2, 0, 0, -2, 0, 1584],
        [10, 0, 0, 10, 50, 400],
      ],
      [
        [0, 1, 1, 0, 0, 0],
        [0, 12, -12, 0, 100, 100],
      ],
      [
        [1.5, 0.3, -0.2, 1.1, 5, 7],
        [3, 1, 2, 4, 11, 13],
      ],
    ];

    for (const [outer, inner] of cases) {
      expect(composeMatrix(outer, inner)).toEqual(Util.transform(outer, inner));
    }
  });
});

describe('textItemToBox', () => {
  it('flips the PDF origin to the top-left', () => {
    // Baseline at PDF y=720 on a 792pt page sits 72pt below the top edge.
    const box = textItemToBox(item([12, 0, 0, 12, 72, 720], 110.076), viewport());

    expect(box.x0).toBeCloseTo(72, 5);
    expect(box.y1).toBeCloseTo(72, 5);
  });

  it('extends the box upward from the baseline by the font height', () => {
    const box = textItemToBox(item([12, 0, 0, 12, 72, 720], 110.076), viewport());

    expect(box.y0).toBeCloseTo(60, 5);
    expect(box.y1 - box.y0).toBeCloseTo(12, 5);
  });

  it('takes its width from the advance width', () => {
    const box = textItemToBox(item([12, 0, 0, 12, 72, 720], 110.076), viewport());

    expect(box.x1 - box.x0).toBeCloseTo(110.076, 5);
  });

  it('scales with the viewport', () => {
    const box = textItemToBox(item([12, 0, 0, 12, 72, 720], 110.076), viewport(792, 2));

    expect(box.x0).toBeCloseTo(144, 5);
    expect(box.y1).toBeCloseTo(144, 5);
    expect(box.x1 - box.x0).toBeCloseTo(220.152, 5);
    expect(box.y1 - box.y0).toBeCloseTo(24, 5);
  });

  it('produces an axis-aligned box around rotated text', () => {
    // Rotated a quarter turn, the advance runs vertically and the font height
    // horizontally — so the box's dimensions swap.
    const box = textItemToBox(item([0, 12, -12, 0, 100, 100], 36), viewport());

    expect(box.x0).toBeCloseTo(88, 5);
    expect(box.x1).toBeCloseTo(100, 5);
    expect(box.y0).toBeCloseTo(656, 5);
    expect(box.y1).toBeCloseTo(692, 5);
  });

  it('always returns a box with x1 >= x0 and y1 >= y0', () => {
    for (const transform of [
      [12, 0, 0, 12, 72, 720],
      [0, 12, -12, 0, 100, 100],
      [0, -12, 12, 0, 300, 400],
      [-12, 0, 0, -12, 500, 500],
    ]) {
      const box = textItemToBox(item(transform, 50), viewport());
      expect(box.x1).toBeGreaterThanOrEqual(box.x0);
      expect(box.y1).toBeGreaterThanOrEqual(box.y0);
    }
  });
});

describe('textItemsToSpans', () => {
  it('assigns sequential indices in reading order', () => {
    const spans = textItemsToSpans(
      [
        { str: 'Invoice', transform: [12, 0, 0, 12, 72, 720], width: 40, height: 12 },
        { str: '4471', transform: [12, 0, 0, 12, 120, 720], width: 24, height: 12 },
      ],
      viewport(),
    );

    expect(spans.map((s) => s.index)).toEqual([0, 1]);
    expect(spans.map((s) => s.text)).toEqual(['Invoice', '4471']);
  });

  it('drops empty and whitespace-only items without leaving index gaps', () => {
    const spans = textItemsToSpans(
      [
        { str: 'Invoice', transform: [12, 0, 0, 12, 72, 720], width: 40, height: 12 },
        { str: '', transform: [12, 0, 0, 12, 112, 720], width: 0, height: 12 },
        { str: '   ', transform: [12, 0, 0, 12, 112, 720], width: 6, height: 12 },
        { str: '4471', transform: [12, 0, 0, 12, 120, 720], width: 24, height: 12 },
      ],
      viewport(),
    );

    expect(spans.map((s) => s.index)).toEqual([0, 1]);
    expect(spans.map((s) => s.text)).toEqual(['Invoice', '4471']);
  });

  it('returns nothing for a page with no text', () => {
    expect(textItemsToSpans([], viewport())).toEqual([]);
  });
});
