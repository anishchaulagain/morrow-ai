import { describe, expect, it } from 'vitest';
import { normalizeText, toSourceRange, tokenize } from './text.js';

describe('normalizeText', () => {
  it('collapses whitespace runs and lowercases', () => {
    const result = normalizeText('Total   Due\n\tNow');
    expect(result.text).toBe('total due now');
  });

  it('drops leading and trailing whitespace', () => {
    expect(normalizeText('   padded   ').text).toBe('padded');
  });

  it('folds ligatures into their component letters', () => {
    expect(normalizeText('ﬁnal oﬀer').text).toBe('final offer');
  });

  it('folds typographic quotes and dashes to ASCII', () => {
    expect(normalizeText('“quoted” — it’s').text).toBe('"quoted" - it\'s');
  });

  it('drops soft hyphens and zero-width characters', () => {
    // A soft hyphen is a line-break hint. Treating it as a real hyphen would
    // make a word broken across lines fail to match its unbroken form.
    expect(normalizeText('in­v​oice').text).toBe('invoice');
  });

  it('emits one source index per normalised character', () => {
    const result = normalizeText('  The ﬁnal  total—due­  ');

    expect(result.text).toBe('the final total-due');
    expect(result.sourceIndex).toHaveLength(result.text.length);
  });

  it('points both halves of a ligature at the single source glyph', () => {
    const result = normalizeText('ﬁn');

    expect(result.text).toBe('fin');
    expect(result.sourceIndex).toEqual([0, 0, 1]);
  });

  it('keeps source indices non-decreasing', () => {
    const result = normalizeText('A “ﬁne”  —  day​ here');

    for (let i = 1; i < result.sourceIndex.length; i++) {
      expect(result.sourceIndex[i]).toBeGreaterThanOrEqual(result.sourceIndex[i - 1] ?? 0);
    }
  });

  it('handles an empty and whitespace-only string', () => {
    expect(normalizeText('').text).toBe('');
    expect(normalizeText('   \n ').text).toBe('');
  });

  it('preserves characters outside the fold table', () => {
    expect(normalizeText('€1.240,50').text).toBe('€1.240,50');
  });
});

describe('toSourceRange', () => {
  it('maps a normalised range back onto the original text', () => {
    const original = '  The ﬁnal  total—due­  ';
    const normalized = normalizeText(original);

    const start = normalized.text.indexOf('final');
    const range = toSourceRange(normalized, start, start + 'final'.length);

    expect(range).not.toBeNull();
    // Spans the ligature, so the original slice is one character shorter.
    expect(original.slice(range!.start, range!.end)).toBe('ﬁnal');
  });

  it('recovers text that whitespace collapse shortened', () => {
    const original = 'Total   Due';
    const normalized = normalizeText(original);

    const range = toSourceRange(normalized, 0, normalized.text.length);
    expect(original.slice(range!.start, range!.end)).toBe('Total   Due');
  });

  it('returns null for an empty range', () => {
    expect(toSourceRange(normalizeText('abc'), 1, 1)).toBeNull();
    expect(toSourceRange(normalizeText('abc'), 2, 1)).toBeNull();
  });
});

describe('tokenize', () => {
  it('returns tokens with their offsets', () => {
    expect(tokenize('total due now')).toEqual([
      { token: 'total', offset: 0 },
      { token: 'due', offset: 6 },
      { token: 'now', offset: 10 },
    ]);
  });

  it('returns nothing for blank input', () => {
    expect(tokenize('   ')).toEqual([]);
  });
});
