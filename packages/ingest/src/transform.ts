import type { BoundingBox } from '@morrow/core';
import type { IngestedSpan } from './types.js';

/**
 * Turning pdf.js text items into bounding boxes.
 *
 * PDF puts the origin at the bottom-left of the page and positions text with a
 * transform matrix; browsers, the dashboard overlay and every other consumer put
 * it at the top-left. Flipping the axis once, here, is what lets everything
 * downstream share one convention — a box that reaches the verification layer
 * means the same thing as a box drawn on the page image.
 *
 * This module is deliberately free of any pdf.js import. The matrix arithmetic
 * is where coordinate bugs hide, and a bug that silently shifts every box would
 * surface as "the model cited the wrong region" rather than as a crash, so it
 * needs tests that can state a matrix and assert a rectangle.
 */

/** A 2-D affine transform as PDF writes it: [a, b, c, d, e, f]. */
export type Matrix = readonly [number, number, number, number, number, number];

/** The subset of a pdf.js `TextItem` that ingestion actually reads. */
export interface TextItemLike {
  readonly str: string;
  readonly transform: readonly number[];
  readonly width: number;
  readonly height: number;
}

/** The subset of a pdf.js viewport that ingestion actually reads. */
export interface ViewportLike {
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  readonly transform: readonly number[];
}

/** Apply `outer` to `inner`, as pdf.js's `Util.transform` does. */
export function composeMatrix(outer: readonly number[], inner: readonly number[]): Matrix {
  const [a1 = 0, b1 = 0, c1 = 0, d1 = 0, e1 = 0, f1 = 0] = outer;
  const [a2 = 0, b2 = 0, c2 = 0, d2 = 0, e2 = 0, f2 = 0] = inner;

  return [
    a1 * a2 + c1 * b2,
    b1 * a2 + d1 * b2,
    a1 * c2 + c1 * d2,
    b1 * c2 + d1 * d2,
    a1 * e2 + c1 * f2 + e1,
    b1 * e2 + d1 * f2 + f1,
  ];
}

/** Treat angles within this many radians of zero as unrotated. */
const ANGLE_EPSILON = 1e-6;

/**
 * The rectangle a text item occupies, in top-left-origin viewport space.
 *
 * The item's matrix places its baseline origin; glyphs extend upward from there
 * by the font height and rightward by the advance width. Descenders fall below
 * the baseline and are not included — the box tracks the text's visual line, and
 * padding it to cover descenders would overlap the line beneath and make
 * coordinate verification accept a value from the wrong row.
 */
export function textItemToBox(item: TextItemLike, viewport: ViewportLike): BoundingBox {
  const tx = composeMatrix(viewport.transform, item.transform);

  const [a, b, , , e, f] = tx;
  const angle = Math.atan2(b, a);

  // The vertical extent survives in the matrix's second column; reading it back
  // keeps the box correct when the page itself is rotated.
  const fontHeight = Math.hypot(tx[2], tx[3]);
  const width = item.width * viewport.scale;

  if (Math.abs(angle) < ANGLE_EPSILON) {
    return { x0: e, y0: f - fontHeight, x1: e + width, y1: f };
  }

  // Rotated text: place all four corners and take the axis-aligned bounds.
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);

  const corners: [number, number][] = [
    [0, 0],
    [width, 0],
    [0, -fontHeight],
    [width, -fontHeight],
  ].map(([dx = 0, dy = 0]) => [e + dx * cos - dy * sin, f + dx * sin + dy * cos]);

  const xs = corners.map(([x]) => x);
  const ys = corners.map(([, y]) => y);

  return {
    x0: Math.min(...xs),
    y0: Math.min(...ys),
    x1: Math.max(...xs),
    y1: Math.max(...ys),
  };
}

/**
 * Convert a page's text items into spans in reading order.
 *
 * pdf.js emits an item per styling run and inserts empty ones to mark layout
 * breaks. Empty items carry no text to ground against and no meaningful box, so
 * they are dropped rather than indexed — the line structure they signal is
 * recovered from the geometry instead, which stays correct even when a producer
 * omits them.
 */
export function textItemsToSpans(
  items: readonly TextItemLike[],
  viewport: ViewportLike,
): IngestedSpan[] {
  const spans: IngestedSpan[] = [];

  for (const item of items) {
    if (item.str.length === 0 || item.str.trim().length === 0) continue;

    spans.push({
      index: spans.length,
      text: item.str,
      box: textItemToBox(item, viewport),
    });
  }

  return spans;
}
