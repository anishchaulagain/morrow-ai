import { unionBoxes, type BoundingBox, type EvidenceMatch } from '@morrow/core';
import { similarityRatio } from './similarity.js';
import { normalizeText, toSourceRange, tokenize, type NormalizedText } from './text.js';
import type { IngestedPage, IngestedSpan } from './types.js';

/**
 * The searchable form of a page.
 *
 * Grounding has to answer one question: does this quoted passage appear on this
 * page, and if so, where? Answering it needs text to search and geometry to
 * report, and spans alone give neither — a quote almost always runs across
 * several of them, so searching spans individually finds nothing.
 *
 * So the index assembles one string per page and keeps a map from string offset
 * back to the spans that contributed it. A match anywhere in that string then
 * resolves to the spans it covers, and their union box is the rectangle.
 */

/** How closely a candidate must match before fuzzy search will accept it. */
const DEFAULT_FUZZY_THRESHOLD = 0.82;

/** Tokens shorter than this are too common to anchor a search on. */
const MIN_ANCHOR_LENGTH = 4;

/** Distinct anchor tokens tried before falling back to a full scan. */
const MAX_ANCHORS = 3;

/** Ceiling on candidate windows, so a pathological page cannot stall a run. */
const MAX_CANDIDATES = 2_000;

export interface SpanMatch {
  /** How the quote was located — NONE means it is not on this page. */
  matchKind: EvidenceMatch;
  /** 0..1 similarity between the claimed quote and the matched text. */
  matchScore: number;
  pageIndex: number;
  /** The text as it appears in the document, not as the model reported it. */
  quote?: string;
  box?: BoundingBox;
  /** Indices of the spans the match covers. */
  spanIndices: number[];
}

export interface FindOptions {
  /** Minimum similarity for a fuzzy match. Below this, the quote is absent. */
  fuzzyThreshold?: number;
  /** Set false to reject anything short of an exact or normalised match. */
  allowFuzzy?: boolean;
}

interface SpanOffset {
  readonly span: IngestedSpan;
  /** Inclusive start offset of this span's text within the page string. */
  readonly start: number;
  /** Exclusive end offset. */
  readonly end: number;
}

/**
 * Decide whether two consecutive spans sit on the same visual line.
 *
 * Reading order alone cannot tell a wrapped line from a new one, and the answer
 * changes the separator — a space or a newline — which in turn decides whether
 * an exact search for a multi-line quote succeeds. Vertical overlap is the
 * reliable signal: characters on one line share most of their height, and a
 * genuine line break drops below that entirely.
 */
function isSameLine(previous: BoundingBox, next: BoundingBox): boolean {
  const overlap = Math.min(previous.y1, next.y1) - Math.max(previous.y0, next.y0);
  if (overlap <= 0) return false;

  const shortest = Math.min(previous.y1 - previous.y0, next.y1 - next.y0);
  return shortest <= 0 ? true : overlap / shortest >= 0.5;
}

/**
 * Join spans into page text, recording each span's offset range.
 *
 * pdf.js emits a text item per styling run, which means adjacent fragments of
 * one word arrive separately and must not gain a space between them. A gap is
 * inserted only where the geometry shows one.
 */
export function joinSpans(spans: readonly IngestedSpan[]): {
  text: string;
  offsets: SpanOffset[];
} {
  const parts: string[] = [];
  const offsets: SpanOffset[] = [];
  let cursor = 0;

  for (let i = 0; i < spans.length; i++) {
    const span = spans[i];
    if (span === undefined) continue;

    const previous = i > 0 ? spans[i - 1] : undefined;
    if (previous !== undefined) {
      const separator = isSameLine(previous.box, span.box) ? gapSeparator(previous, span) : '\n';
      if (separator !== '') {
        parts.push(separator);
        cursor += separator.length;
      }
    }

    parts.push(span.text);
    offsets.push({ span, start: cursor, end: cursor + span.text.length });
    cursor += span.text.length;
  }

  return { text: parts.join(''), offsets };
}

/**
 * A space between two same-line spans, unless they are touching.
 *
 * Fragments of a single word are emitted as separate items with no horizontal
 * gap; inserting a space there would corrupt the word and break exact search.
 */
function gapSeparator(previous: IngestedSpan, next: IngestedSpan): string {
  if (previous.text.endsWith(' ') || next.text.startsWith(' ')) return '';

  const gap = next.box.x0 - previous.box.x1;
  const fontSize = previous.box.y1 - previous.box.y0;
  // A quarter of the line height is comfortably narrower than a space and
  // comfortably wider than the rounding noise between adjacent fragments.
  return gap > fontSize * 0.25 ? ' ' : '';
}

/** One page, indexed for text search. */
export class PageIndex {
  readonly pageIndex: number;
  readonly text: string;

  readonly #offsets: SpanOffset[];
  readonly #normalized: NormalizedText;

  constructor(page: IngestedPage) {
    this.pageIndex = page.index;

    const joined = joinSpans(page.spans);
    this.text = joined.text;
    this.#offsets = joined.offsets;
    this.#normalized = normalizeText(joined.text);
  }

  /** The page text after folding and whitespace collapse. */
  get normalizedText(): string {
    return this.#normalized.text;
  }

  /**
   * Locate a quote on this page, cheapest strategy first.
   *
   * Exact search costs a substring scan and is right whenever the model copied
   * the text faithfully. Normalised search costs the same scan over pre-computed
   * text and covers the typographic differences that make raw comparison fail.
   * Only when both miss is the quote worth the edit-distance search — and a
   * fuzzy result is reported as fuzzy, with its score, so the verification layer
   * can weigh it accordingly rather than treating it as certainty.
   */
  find(quote: string, options: FindOptions = {}): SpanMatch {
    const { fuzzyThreshold = DEFAULT_FUZZY_THRESHOLD, allowFuzzy = true } = options;

    const absent: SpanMatch = {
      matchKind: 'NONE',
      matchScore: 0,
      pageIndex: this.pageIndex,
      spanIndices: [],
    };

    if (quote.length === 0) return absent;

    const exact = this.text.indexOf(quote);
    if (exact !== -1) {
      return this.#resolve('EXACT', 1, exact, exact + quote.length);
    }

    const normalizedQuote = normalizeText(quote).text;
    if (normalizedQuote.length === 0) return absent;

    const normalized = this.#normalized.text.indexOf(normalizedQuote);
    if (normalized !== -1) {
      const range = toSourceRange(
        this.#normalized,
        normalized,
        normalized + normalizedQuote.length,
      );
      if (range) return this.#resolve('NORMALIZED', 1, range.start, range.end);
    }

    if (!allowFuzzy) return absent;

    const fuzzy = this.#findFuzzy(normalizedQuote, fuzzyThreshold);
    if (!fuzzy) return absent;

    const range = toSourceRange(this.#normalized, fuzzy.start, fuzzy.end);
    if (!range) return absent;

    return this.#resolve('FUZZY', fuzzy.score, range.start, range.end);
  }

  /**
   * Best approximate match for a quote, or null if nothing clears the threshold.
   *
   * Scanning every offset would be quadratic in page length. Instead the search
   * anchors on the query's longest tokens: a passage that is genuinely present
   * will almost always share one distinctive word with its source, and that word
   * pins the handful of offsets worth measuring. The full scan remains as a
   * fallback for quotes made entirely of short, common words.
   */
  #findFuzzy(
    normalizedQuote: string,
    threshold: number,
  ): { start: number; end: number; score: number } | null {
    const haystack = this.#normalized.text;
    if (haystack.length === 0) return null;

    const starts = this.#candidateStarts(normalizedQuote, haystack);
    if (starts.length === 0) return null;

    // Allowing the window to run long lets an insertion inside the passage still
    // match; the shorter window catches the deletion case.
    const slack = Math.max(1, Math.ceil(normalizedQuote.length * (1 - threshold)));
    const lengths = [normalizedQuote.length, normalizedQuote.length + slack];

    let best: { start: number; end: number; score: number } | null = null;

    for (const start of starts) {
      for (const length of lengths) {
        const end = Math.min(haystack.length, start + length);
        if (end <= start) continue;

        const score = similarityRatio(normalizedQuote, haystack.slice(start, end), threshold);
        if (score >= threshold && (best === null || score > best.score)) {
          best = { start, end, score };
        }
      }
    }

    return best;
  }

  /** Offsets worth measuring, derived from the query's most distinctive words. */
  #candidateStarts(normalizedQuote: string, haystack: string): number[] {
    const anchors = tokenize(normalizedQuote)
      .filter((t) => t.token.length >= MIN_ANCHOR_LENGTH)
      .sort((a, b) => b.token.length - a.token.length)
      .slice(0, MAX_ANCHORS);

    const starts = new Set<number>();

    for (const anchor of anchors) {
      let at = haystack.indexOf(anchor.token);
      while (at !== -1 && starts.size < MAX_CANDIDATES) {
        // Align the window so the anchor sits where it does in the query.
        starts.add(Math.max(0, at - anchor.offset));
        at = haystack.indexOf(anchor.token, at + 1);
      }
    }

    if (starts.size > 0) return [...starts];

    // No distinctive word to anchor on — fall back to every word boundary.
    for (const { offset } of tokenize(haystack)) {
      if (starts.size >= MAX_CANDIDATES) break;
      starts.add(offset);
    }

    return [...starts];
  }

  /** Turn a range in page text into the spans and rectangle it covers. */
  #resolve(matchKind: EvidenceMatch, matchScore: number, start: number, end: number): SpanMatch {
    const covered = this.#offsets.filter((o) => o.start < end && o.end > start);
    const box = unionBoxes(covered.map((o) => o.span.box));

    return {
      matchKind,
      matchScore,
      pageIndex: this.pageIndex,
      quote: this.text.slice(start, end),
      ...(box ? { box } : {}),
      spanIndices: covered.map((o) => o.span.index),
    };
  }
}

/** Every page of a document, searchable together. */
export class DocumentIndex {
  readonly pages: PageIndex[];

  constructor(pages: readonly IngestedPage[]) {
    this.pages = pages.map((page) => new PageIndex(page));
  }

  page(index: number): PageIndex | undefined {
    return this.pages.find((p) => p.pageIndex === index);
  }

  /**
   * Find a quote anywhere in the document, preferring the page the model claimed.
   *
   * Searching the claimed page first is not just an optimisation. A value like
   * a date or a total often appears on several pages, and taking the first
   * textual hit would silently relocate the evidence — reporting a box on page 1
   * for a claim about page 4, which reads as confirmation while actually hiding
   * the error that coordinate verification exists to catch.
   */
  find(quote: string, claimedPage?: number, options: FindOptions = {}): SpanMatch {
    if (claimedPage !== undefined) {
      const claimed = this.page(claimedPage);
      const onClaimedPage = claimed?.find(quote, options);
      if (onClaimedPage && onClaimedPage.matchKind !== 'NONE') return onClaimedPage;
    }

    let best: SpanMatch | null = null;

    for (const page of this.pages) {
      if (page.pageIndex === claimedPage) continue;

      const match = page.find(quote, options);
      if (match.matchKind === 'NONE') continue;
      if (best === null || match.matchScore > best.matchScore) best = match;

      // An exact hit elsewhere cannot be improved on; stop paying for the rest.
      if (match.matchKind === 'EXACT') break;
    }

    return (
      best ?? {
        matchKind: 'NONE',
        matchScore: 0,
        pageIndex: claimedPage ?? 0,
        spanIndices: [],
      }
    );
  }
}
