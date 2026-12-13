import { describe, expect, it } from 'vitest';
import { DocumentIndex, PageIndex, joinSpans } from './span-index.js';
import type { IngestedPage, IngestedSpan } from './types.js';

/** A span on a 12pt line, positioned by its left edge and baseline row. */
function span(text: string, x0: number, x1: number, line = 0): IngestedSpan {
  const y0 = 60 + line * 20;
  return { index: 0, text, box: { x0, y0, x1, y1: y0 + 12 } };
}

function page(spans: IngestedSpan[], index = 0): IngestedPage {
  return {
    index,
    width: 612,
    height: 792,
    text: '',
    spans: spans.map((s, i) => ({ ...s, index: i })),
  };
}

describe('joinSpans', () => {
  it('separates same-line spans with a space', () => {
    const { text } = joinSpans(page([span('Total', 72, 100), span('due', 104, 120)]).spans);
    expect(text).toBe('Total due');
  });

  it('does not split a word that pdf.js emitted as two items', () => {
    // Styling changes mid-word produce adjacent items with no gap between them.
    // Inserting a space here would corrupt the word and break exact search.
    const { text } = joinSpans(page([span('Inv', 72, 90), span('oice', 90, 110)]).spans);
    expect(text).toBe('Invoice');
  });

  it('separates spans on different lines with a newline', () => {
    const { text } = joinSpans(page([span('Total', 72, 100), span('due', 72, 100, 1)]).spans);
    expect(text).toBe('Total\ndue');
  });

  it('records an offset range per span', () => {
    const { offsets } = joinSpans(page([span('Total', 72, 100), span('due', 104, 120)]).spans);

    expect(offsets.map((o) => [o.start, o.end])).toEqual([
      [0, 5],
      [6, 9],
    ]);
  });

  it('handles a page with no spans', () => {
    expect(joinSpans([])).toEqual({ text: '', offsets: [] });
  });
});

describe('PageIndex.find', () => {
  const invoice = page([
    span('Invoice', 72, 120),
    span('4471', 124, 150),
    span('Total', 72, 104, 1),
    span('due:', 108, 134, 1),
    span('$1,240.50', 138, 200, 1),
  ]);

  it('finds an exact quote and reports the span it covers', () => {
    const match = new PageIndex(invoice).find('$1,240.50');

    expect(match.matchKind).toBe('EXACT');
    expect(match.matchScore).toBe(1);
    expect(match.spanIndices).toEqual([4]);
    expect(match.box).toEqual({ x0: 138, y0: 80, x1: 200, y1: 92 });
  });

  it('spans several text items with a single box', () => {
    // The quote the model returns almost never aligns with pdf.js's item
    // boundaries, which is the whole reason the page is indexed as one string.
    const match = new PageIndex(invoice).find('Total due: $1,240.50');

    expect(match.matchKind).toBe('EXACT');
    expect(match.spanIndices).toEqual([2, 3, 4]);
    expect(match.box).toEqual({ x0: 72, y0: 80, x1: 200, y1: 92 });
  });

  it('matches across a line break', () => {
    const match = new PageIndex(invoice).find('Invoice 4471 Total');

    expect(match.matchKind).toBe('NORMALIZED');
    expect(match.spanIndices).toEqual([0, 1, 2]);
  });

  it('reports a quote that is absent as NONE', () => {
    // A fabricated citation: the cheapest hallucination signal there is.
    const match = new PageIndex(invoice).find('Shipping address: 12 Mill Lane');

    expect(match.matchKind).toBe('NONE');
    expect(match.matchScore).toBe(0);
    expect(match.spanIndices).toEqual([]);
    expect(match.box).toBeUndefined();
  });

  it('returns NONE for an empty quote', () => {
    expect(new PageIndex(invoice).find('').matchKind).toBe('NONE');
  });
});

describe('PageIndex.find normalisation', () => {
  const typeset = page([span('Total — it’s due', 72, 200)]);

  it('matches ASCII punctuation against typographic punctuation', () => {
    const match = new PageIndex(typeset).find("Total - it's due");

    expect(match.matchKind).toBe('NORMALIZED');
    expect(match.matchScore).toBe(1);
  });

  it('reports the document text rather than the quote the model supplied', () => {
    // The dashboard shows what is actually on the page; echoing the model's
    // version back would hide exactly the discrepancy a reviewer needs to see.
    const match = new PageIndex(typeset).find("Total - it's due");

    expect(match.quote).toBe('Total — it’s due');
  });

  it('is insensitive to case and spacing', () => {
    const match = new PageIndex(page([span('Total   Due', 72, 160)])).find('total due');
    expect(match.matchKind).toBe('NORMALIZED');
  });

  it('matches a ligature against its spelled-out form', () => {
    const match = new PageIndex(page([span('Final oﬀer', 72, 160)])).find('final offer');
    expect(match.matchKind).toBe('NORMALIZED');
  });
});

describe('PageIndex.find fuzzy', () => {
  const invoice = page([span('Total due: $1,240.50', 72, 200)]);

  it('tolerates a transcription error', () => {
    // A capital O for a zero — the classic OCR and model slip.
    const match = new PageIndex(invoice).find('Total due: $1,24O.50');

    expect(match.matchKind).toBe('FUZZY');
    expect(match.matchScore).toBeGreaterThan(0.9);
    expect(match.matchScore).toBeLessThan(1);
    expect(match.box).toBeDefined();
  });

  it('rejects a quote that merely shares a word', () => {
    const match = new PageIndex(invoice).find('Total amount payable on delivery');
    expect(match.matchKind).toBe('NONE');
  });

  it('respects a raised threshold', () => {
    const match = new PageIndex(invoice).find('Total due: $1,24O.50', { fuzzyThreshold: 0.99 });
    expect(match.matchKind).toBe('NONE');
  });

  it('can be disabled entirely', () => {
    // Grounding may demand certainty for high-stakes fields, where an
    // approximate match is worse than an admission that nothing was found.
    const match = new PageIndex(invoice).find('Total due: $1,24O.50', { allowFuzzy: false });
    expect(match.matchKind).toBe('NONE');
  });

  it('finds a passage whose anchor words are intact but spacing is not', () => {
    const page1 = page([span('Payment terms: net thirty days from invoice', 72, 400)]);
    const match = new PageIndex(page1).find('Payment terms: net 30 days from invoice');

    expect(match.matchKind).toBe('FUZZY');
    expect(match.box).toBeDefined();
  });
});

describe('DocumentIndex', () => {
  const total = 'Total due: $1,240.50';

  const document = new DocumentIndex([
    page([span('Invoice 4471', 72, 160), span(total, 72, 200, 1)], 0),
    page([span('Terms and conditions', 72, 220)], 2),
    page([span(total, 72, 200)], 4),
  ]);

  it('looks pages up by their own index, not their position', () => {
    expect(document.page(4)?.pageIndex).toBe(4);
    expect(document.page(1)).toBeUndefined();
  });

  it('prefers the page the model claimed when the text appears on several', () => {
    // Taking the first textual hit would silently relocate the evidence —
    // reporting a box on page 0 for a claim about page 4 reads as confirmation
    // while hiding the error coordinate verification exists to catch.
    const match = document.find(total, 4);

    expect(match.matchKind).toBe('EXACT');
    expect(match.pageIndex).toBe(4);
  });

  it('still finds a quote when the claimed page is wrong', () => {
    const match = document.find(total, 2);

    expect(match.matchKind).toBe('EXACT');
    expect(match.pageIndex).not.toBe(2);
  });

  it('searches the whole document when no page is claimed', () => {
    const match = document.find('Terms and conditions');

    expect(match.matchKind).toBe('EXACT');
    expect(match.pageIndex).toBe(2);
  });

  it('reports a quote absent from every page as NONE', () => {
    const match = document.find('Refund issued in full', 0);

    expect(match.matchKind).toBe('NONE');
    expect(match.spanIndices).toEqual([]);
  });

  it('reports the claimed page on a miss, so the failure names the right page', () => {
    expect(document.find('Refund issued in full', 4).pageIndex).toBe(4);
  });
});
