/**
 * Text normalisation that remembers where every character came from.
 *
 * Grounding compares a model's claimed quote against document text, and the two
 * rarely agree byte for byte: PDFs carry ligatures, typographic quotes, soft
 * hyphens and non-breaking spaces that a model silently rewrites into their
 * plain ASCII equivalents. Comparing raw strings would therefore report a
 * fabricated citation for a quote that is plainly on the page.
 *
 * Normalising both sides fixes the comparison but breaks the bounding box: once
 * offsets shift, a match in normalised space can no longer be traced back to the
 * spans it covers. So normalisation emits an index map alongside the text —
 * every normalised character records the offset of the source character that
 * produced it, which is what lets a fuzzy match still yield an exact rectangle.
 */

/** Characters that carry no textual meaning and only disturb comparison. */
const DROPPED_CHARS: ReadonlySet<string> = new Set([
  '­', // soft hyphen — a line-break hint, not a hyphen
  '​', // zero-width space
  '‌', // zero-width non-joiner
  '‍', // zero-width joiner
  '﻿', // byte-order mark
]);

/**
 * Characters folded to an ASCII equivalent before comparison. Ligatures expand
 * to several characters, which is precisely why the index map exists: each
 * emitted character points back at the single source glyph.
 */
const CHAR_FOLDS: ReadonlyMap<string, string> = new Map([
  // Typographic quotes. Models almost always return the ASCII forms.
  ['‘', "'"],
  ['’', "'"],
  ['‚', "'"],
  ['‛', "'"],
  ['′', "'"],
  ['“', '"'],
  ['”', '"'],
  ['„', '"'],
  ['‟', '"'],
  ['″', '"'],
  // Dashes and minus signs.
  ['‐', '-'],
  ['‑', '-'],
  ['‒', '-'],
  ['–', '-'],
  ['—', '-'],
  ['―', '-'],
  ['−', '-'],
  // Ligatures, common in PDFs produced by TeX and InDesign.
  ['ﬀ', 'ff'],
  ['ﬁ', 'fi'],
  ['ﬂ', 'fl'],
  ['ﬃ', 'ffi'],
  ['ﬄ', 'ffl'],
  // Miscellaneous.
  ['…', '...'],
  [' ', ' '],
  ['⁄', '/'],
]);

export interface NormalizedText {
  /** The normalised text: folded, whitespace-collapsed and lowercased. */
  readonly text: string;
  /**
   * `sourceIndex[i]` is the offset in the original string of the character that
   * produced normalised character `i`. Monotonically non-decreasing, and the
   * same length as `text`.
   */
  readonly sourceIndex: readonly number[];
}

function isWhitespace(ch: string): boolean {
  return /\s/u.test(ch);
}

/**
 * Fold, collapse whitespace and lowercase, recording provenance per character.
 *
 * Leading and trailing whitespace is dropped and internal runs collapse to a
 * single space, so a quote broken across two lines in the PDF still matches the
 * single-line form a model returns.
 */
export function normalizeText(input: string): NormalizedText {
  const chars: string[] = [];
  const sourceIndex: number[] = [];

  let pendingSpaceAt = -1;
  let emitted = false;

  for (let i = 0; i < input.length;) {
    const codePoint = input.codePointAt(i);
    if (codePoint === undefined) break;

    const ch = String.fromCodePoint(codePoint);
    const width = ch.length;

    if (DROPPED_CHARS.has(ch)) {
      i += width;
      continue;
    }

    if (isWhitespace(ch)) {
      // Remember that a gap occurred, but only emit it once something follows,
      // which drops trailing whitespace without a second pass.
      if (emitted && pendingSpaceAt === -1) pendingSpaceAt = i;
      i += width;
      continue;
    }

    if (pendingSpaceAt !== -1) {
      chars.push(' ');
      sourceIndex.push(pendingSpaceAt);
      pendingSpaceAt = -1;
    }

    const folded = (CHAR_FOLDS.get(ch) ?? ch).toLowerCase();
    for (const out of folded) {
      chars.push(out);
      sourceIndex.push(i);
    }

    emitted = true;
    i += width;
  }

  return { text: chars.join(''), sourceIndex };
}

export interface SourceRange {
  /** Inclusive start offset in the original string. */
  readonly start: number;
  /** Exclusive end offset in the original string. */
  readonly end: number;
}

/**
 * Translate a half-open range in normalised space back to the original string.
 *
 * The end offset is derived from the last covered character rather than the
 * first uncovered one, because a normalised character may have come from a
 * ligature whose source glyph is a single position wide.
 */
export function toSourceRange(
  normalized: NormalizedText,
  start: number,
  end: number,
): SourceRange | null {
  if (end <= start) return null;

  const first = normalized.sourceIndex[start];
  const last = normalized.sourceIndex[end - 1];
  if (first === undefined || last === undefined) return null;

  return { start: first, end: last + 1 };
}

/** Split normalised text into tokens with their offsets. */
export function tokenize(text: string): { token: string; offset: number }[] {
  const tokens: { token: string; offset: number }[] = [];
  const pattern = /[^\s]+/gu;

  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    const token = match[0];
    if (token.length > 0) tokens.push({ token, offset: match.index });
  }

  return tokens;
}
