import { describe, expect, it, vi } from 'vitest';
import { INVOICE, buildPdf } from './pdf-fixture.js';
import { encodePng, rasterizePdf, type RasterCanvas } from './raster.js';

/**
 * Rasterisation itself needs a real 2-D canvas, which is a native module this
 * package deliberately does not depend on — see the note in raster.ts. What is
 * testable without one is the logic around the render call: picking the right
 * encoder for whichever backend was supplied, and refusing to allocate a canvas
 * for a page that does not exist.
 */

function canvasWith(overrides: Partial<RasterCanvas>): RasterCanvas {
  return { width: 10, height: 10, getContext: () => ({}), ...overrides };
}

describe('encodePng', () => {
  it('uses encode() when the backend provides it', async () => {
    const encode = vi.fn().mockResolvedValue(new Uint8Array([1, 2, 3]));

    await expect(encodePng(canvasWith({ encode }))).resolves.toEqual(new Uint8Array([1, 2, 3]));
    expect(encode).toHaveBeenCalledWith('png');
  });

  it('accepts a synchronous encode()', async () => {
    const canvas = canvasWith({ encode: () => new Uint8Array([4, 5]) });

    await expect(encodePng(canvas)).resolves.toEqual(new Uint8Array([4, 5]));
  });

  it('falls back to toBuffer() for node-canvas', async () => {
    const toBuffer = vi.fn().mockReturnValue(new Uint8Array([9]));

    await expect(encodePng(canvasWith({ toBuffer }))).resolves.toEqual(new Uint8Array([9]));
    expect(toBuffer).toHaveBeenCalledWith('image/png');
  });

  it('prefers encode() when a backend offers both', async () => {
    const toBuffer = vi.fn();
    const canvas = canvasWith({ encode: () => new Uint8Array([1]), toBuffer });

    await encodePng(canvas);
    expect(toBuffer).not.toHaveBeenCalled();
  });

  it('names the supported backends when the canvas provides neither', async () => {
    // The caller supplied the canvas, so the error has to say what shape was
    // expected — otherwise the failure is indistinguishable from a pdf.js bug.
    await expect(encodePng(canvasWith({}))).rejects.toThrow(/@napi-rs\/canvas or node-canvas/);
  });
});

describe('rasterizePdf', () => {
  it('skips page indices outside the document without allocating a canvas', async () => {
    // Bounds are checked before the canvas is created, so an out-of-range
    // request costs nothing rather than allocating a full-page bitmap.
    const createCanvas = vi.fn(() => {
      throw new Error('should not be called');
    });

    await expect(
      rasterizePdf(buildPdf([INVOICE]), createCanvas, { pages: [1, 7, -1] }),
    ).resolves.toEqual([]);
    expect(createCanvas).not.toHaveBeenCalled();
  });

  it('renders nothing when given an empty page list', async () => {
    const createCanvas = vi.fn();

    await expect(rasterizePdf(buildPdf([INVOICE]), createCanvas, { pages: [] })).resolves.toEqual(
      [],
    );
    expect(createCanvas).not.toHaveBeenCalled();
  });

  it('sizes the canvas from the page and the requested scale', async () => {
    // A US-Letter page at scale 2 is 1224x1584 device pixels.
    const createCanvas = vi.fn((): RasterCanvas => {
      throw new Error('stop after sizing');
    });

    await expect(
      rasterizePdf(buildPdf([INVOICE]), createCanvas, { scale: 2, pages: [0] }),
    ).rejects.toThrow('stop after sizing');

    expect(createCanvas).toHaveBeenCalledWith(1224, 1584);
  });
});
