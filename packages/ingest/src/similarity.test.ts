import { describe, expect, it } from 'vitest';
import { levenshtein, similarityRatio } from './similarity.js';

describe('levenshtein', () => {
  it('returns zero for identical strings', () => {
    expect(levenshtein('invoice', 'invoice')).toBe(0);
  });

  it('counts substitutions, insertions and deletions', () => {
    expect(levenshtein('kitten', 'sitting')).toBe(3);
    expect(levenshtein('total', 'totals')).toBe(1);
    expect(levenshtein('total', 'otal')).toBe(1);
  });

  it('falls back to length when one side is empty', () => {
    expect(levenshtein('', 'abc')).toBe(3);
    expect(levenshtein('abc', '')).toBe(3);
    expect(levenshtein('', '')).toBe(0);
  });

  it('is symmetric', () => {
    expect(levenshtein('receipt', 'reciept')).toBe(levenshtein('reciept', 'receipt'));
  });

  it('reports distances within the bound exactly', () => {
    expect(levenshtein('kitten', 'sitting', 5)).toBe(3);
  });

  it('abandons a comparison once it exceeds the bound', () => {
    // The exact distance is 7; bounded at 2 it only has to prove "more than 2".
    expect(levenshtein('abcdefg', 'xyz1234', 2)).toBe(3);
  });

  it('rejects on length difference alone without scanning', () => {
    expect(levenshtein('a', 'a'.repeat(50), 3)).toBe(4);
  });
});

describe('similarityRatio', () => {
  it('scores an exact match as 1', () => {
    expect(similarityRatio('total due', 'total due')).toBe(1);
  });

  it('scales the penalty by the longer string', () => {
    // One edit in five characters costs more than one in fifty.
    expect(similarityRatio('total', 'totaI')).toBeCloseTo(0.8, 5);
    expect(similarityRatio('a'.repeat(50), `${'a'.repeat(49)}b`)).toBeCloseTo(0.98, 5);
  });

  it('scores unrelated strings near zero', () => {
    expect(similarityRatio('invoice total', 'xxxxxxxxxxxxx')).toBeLessThan(0.2);
  });

  it('treats two empty strings as identical', () => {
    expect(similarityRatio('', '')).toBe(1);
  });

  it('never returns a negative ratio', () => {
    expect(similarityRatio('ab', 'wxyz')).toBeGreaterThanOrEqual(0);
  });

  it('still reports an exact ratio for candidates that clear the floor', () => {
    expect(similarityRatio('total', 'totaI', 0.5)).toBeCloseTo(0.8, 5);
  });

  it('reports a ratio below the floor for candidates that miss it', () => {
    // The precise value stops mattering once it cannot be accepted; what
    // matters is that it does not accidentally land above the threshold.
    expect(similarityRatio('invoice total', 'xxxxxxxxxxxxx', 0.9)).toBeLessThan(0.9);
  });
});
