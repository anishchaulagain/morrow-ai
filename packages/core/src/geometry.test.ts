import { describe, expect, it } from 'vitest';
import { boundingBoxSchema, boxArea, boxIou, unionBoxes } from './geometry.js';

describe('boundingBoxSchema', () => {
  it('rejects inverted boxes', () => {
    expect(boundingBoxSchema.safeParse({ x0: 10, y0: 0, x1: 5, y1: 10 }).success).toBe(false);
  });

  it('accepts a zero-area box, which a blank span legitimately produces', () => {
    expect(boundingBoxSchema.safeParse({ x0: 5, y0: 5, x1: 5, y1: 5 }).success).toBe(true);
  });
});

describe('boxIou', () => {
  it('is 1 for identical boxes', () => {
    const box = { x0: 0, y0: 0, x1: 10, y1: 10 };
    expect(boxIou(box, box)).toBe(1);
  });

  it('is 0 for disjoint boxes', () => {
    expect(boxIou({ x0: 0, y0: 0, x1: 5, y1: 5 }, { x0: 6, y0: 6, x1: 10, y1: 10 })).toBe(0);
  });

  it('is 0 for boxes that only touch at an edge', () => {
    expect(boxIou({ x0: 0, y0: 0, x1: 5, y1: 5 }, { x0: 5, y0: 0, x1: 10, y1: 5 })).toBe(0);
  });

  it('computes partial overlap', () => {
    // 50-unit overlap, 150-unit union.
    expect(boxIou({ x0: 0, y0: 0, x1: 10, y1: 10 }, { x0: 5, y0: 0, x1: 15, y1: 10 })).toBeCloseTo(
      1 / 3,
    );
  });
});

describe('unionBoxes', () => {
  it('returns null for an empty list', () => {
    expect(unionBoxes([])).toBeNull();
  });

  it('merges adjacent word boxes into one line box', () => {
    const merged = unionBoxes([
      { x0: 0, y0: 0, x1: 10, y1: 4 },
      { x0: 12, y0: 1, x1: 20, y1: 5 },
    ]);
    expect(merged).toEqual({ x0: 0, y0: 0, x1: 20, y1: 5 });
    expect(boxArea(merged!)).toBe(100);
  });
});
