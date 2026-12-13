import { describe, expect, it } from 'vitest';
import {
  hasFailingVerdict,
  isFabricatedCitation,
  isFailingOutcome,
  verifiedClaimSchema,
  type VerifiedClaim,
} from './verification.js';

function claim(overrides: Partial<VerifiedClaim> = {}): VerifiedClaim {
  return verifiedClaimSchema.parse({
    path: 'invoice.total',
    value: 1240.5,
    valueText: '1240.50',
    sourceQuote: 'Total due: $1,240.50',
    ...overrides,
  });
}

describe('isFailingOutcome', () => {
  it('treats WARN as non-failing so a soft signal cannot block a run on its own', () => {
    expect(isFailingOutcome('WARN')).toBe(false);
  });

  it.each(['FAIL', 'CONTRADICTED', 'UNSUPPORTED'] as const)('treats %s as failing', (outcome) => {
    expect(isFailingOutcome(outcome)).toBe(true);
  });
});

describe('hasFailingVerdict', () => {
  it('is false when every stage passed', () => {
    expect(
      hasFailingVerdict([
        { stage: 'DETERMINISTIC', outcome: 'PASS' },
        { stage: 'JUDGE', outcome: 'SUPPORTED' },
      ]),
    ).toBe(false);
  });

  it('is true when any single stage failed', () => {
    expect(
      hasFailingVerdict([
        { stage: 'DETERMINISTIC', outcome: 'PASS' },
        { stage: 'JUDGE', outcome: 'CONTRADICTED' },
      ]),
    ).toBe(true);
  });
});

describe('isFabricatedCitation', () => {
  it('flags a quote that matched nothing in the document', () => {
    expect(isFabricatedCitation(claim({ evidence: [{ matchKind: 'NONE', matchScore: 0 }] }))).toBe(
      true,
    );
  });

  it('flags a quote that produced no evidence at all', () => {
    expect(isFabricatedCitation(claim({ evidence: [] }))).toBe(true);
  });

  it('does not flag a fuzzy but real match', () => {
    expect(
      isFabricatedCitation(
        claim({ evidence: [{ matchKind: 'FUZZY', matchScore: 0.82, pageIndex: 0 }] }),
      ),
    ).toBe(false);
  });

  it('does not flag a claim that never cited a source', () => {
    const noQuote = verifiedClaimSchema.parse({ path: 'invoice.currency', value: 'USD' });
    expect(isFabricatedCitation(noQuote)).toBe(false);
  });
});
