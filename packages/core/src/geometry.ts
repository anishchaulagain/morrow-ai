import { z } from 'zod';

/**
 * A rectangle in PDF point space with the origin at the top-left of the page.
 *
 * PDF itself puts the origin at the bottom-left; ingestion flips the axis once
 * so that every bounding box downstream — grounding, coordinate verification,
 * the dashboard overlay — shares the browser convention and no consumer has to
 * remember which way is up.
 */
export const boundingBoxSchema = z
  .object({
    x0: z.number(),
    y0: z.number(),
    x1: z.number(),
    y1: z.number(),
  })
  .refine((b) => b.x1 >= b.x0 && b.y1 >= b.y0, {
    message: 'bounding box must have x1 >= x0 and y1 >= y0',
  });

export type BoundingBox = z.infer<typeof boundingBoxSchema>;

export function boxArea(box: BoundingBox): number {
  return (box.x1 - box.x0) * (box.y1 - box.y0);
}

export function boxIntersection(a: BoundingBox, b: BoundingBox): BoundingBox | null {
  const x0 = Math.max(a.x0, b.x0);
  const y0 = Math.max(a.y0, b.y0);
  const x1 = Math.min(a.x1, b.x1);
  const y1 = Math.min(a.y1, b.y1);
  if (x1 < x0 || y1 < y0) return null;
  return { x0, y0, x1, y1 };
}

/** Intersection over union — the overlap score coordinate verification uses. */
export function boxIou(a: BoundingBox, b: BoundingBox): number {
  const overlap = boxIntersection(a, b);
  if (!overlap) return 0;
  const intersection = boxArea(overlap);
  const union = boxArea(a) + boxArea(b) - intersection;
  return union <= 0 ? 0 : intersection / union;
}

/** Smallest box containing every input. Used to merge adjacent word spans. */
export function unionBoxes(boxes: readonly BoundingBox[]): BoundingBox | null {
  if (boxes.length === 0) return null;
  return boxes.reduce((acc, box) => ({
    x0: Math.min(acc.x0, box.x0),
    y0: Math.min(acc.y0, box.y0),
    x1: Math.max(acc.x1, box.x1),
    y1: Math.max(acc.y1, box.y1),
  }));
}
