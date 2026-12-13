import { boundingBoxSchema } from '@morrow/core';
import { z } from 'zod';

/**
 * What ingestion produces: the document as the verification layer will see it.
 *
 * These mirror the Document / Page / Span tables in @morrow/db, but carry no
 * database identity. Ingestion is a pure function from bytes to this shape, so
 * it can be tested without Postgres and re-run on a stored file without
 * touching any row.
 */

/**
 * A single run of text with its position on the page.
 *
 * Spans are the ground truth everything downstream measures model claims
 * against: grounding searches them, coordinate verification compares against
 * their boxes, and the dashboard draws those boxes over the page image.
 */
export const ingestedSpanSchema = z.object({
  /** Reading-order position within the page. */
  index: z.number().int().nonnegative(),
  text: z.string(),
  /** Top-left origin, in PDF points — see `boundingBoxSchema`. */
  box: boundingBoxSchema,
});
export type IngestedSpan = z.infer<typeof ingestedSpanSchema>;

export const ingestedPageSchema = z.object({
  /** Zero-based page index. */
  index: z.number().int().nonnegative(),
  /** Page dimensions in PDF points, after any rotation is applied. */
  width: z.number().positive(),
  height: z.number().positive(),
  /**
   * The page's text assembled from its spans, with the separators the layout
   * implies. Offsets into this string map back to spans exactly, which is what
   * lets a text match produce a rectangle.
   */
  text: z.string(),
  spans: z.array(ingestedSpanSchema),
});
export type IngestedPage = z.infer<typeof ingestedPageSchema>;

export const ingestedDocumentSchema = z.object({
  pageCount: z.number().int().nonnegative(),
  pages: z.array(ingestedPageSchema),
  /** Title, author and friends, when the PDF declares them. */
  metadata: z.record(z.unknown()).optional(),
});
export type IngestedDocument = z.infer<typeof ingestedDocumentSchema>;
