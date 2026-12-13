import { z } from 'zod';
import { boundingBoxSchema } from './geometry.js';

/**
 * The vocabulary the verification layer speaks. These mirror the Prisma enums
 * in @morrow/db, but live here so the engine, the API and the dashboard can
 * agree on terms without any of them depending on the database.
 */

export const verdictStageSchema = z.enum(['DETERMINISTIC', 'GROUNDING', 'COORDINATE', 'JUDGE']);
export type VerdictStage = z.infer<typeof verdictStageSchema>;

export const verdictOutcomeSchema = z.enum([
  'PASS',
  'WARN',
  'FAIL',
  'SUPPORTED',
  'CONTRADICTED',
  'UNSUPPORTED',
]);
export type VerdictOutcome = z.infer<typeof verdictOutcomeSchema>;

export const evidenceMatchSchema = z.enum(['EXACT', 'NORMALIZED', 'FUZZY', 'NONE']);
export type EvidenceMatch = z.infer<typeof evidenceMatchSchema>;

export const decisionActionSchema = z.enum([
  'ACCEPT',
  'CORRECT',
  'REGENERATE',
  'ESCALATE',
  'REJECT',
]);
export type DecisionAction = z.infer<typeof decisionActionSchema>;

/**
 * One claim a model made: a value, plus where it says that value came from.
 *
 * Requiring a source quote is what makes verification possible at all. A model
 * that returns a bare value can only be second-guessed by another model; one
 * that must point at a passage can be checked against the document itself.
 */
export const claimSchema = z.object({
  /** Dotted path into the extraction schema, e.g. "lineItems.3.amount". */
  path: z.string().min(1),
  value: z.unknown(),
  /** Normalised string form used for grounding comparisons. */
  valueText: z.string().optional(),
  /** The passage the model claims supports this value. */
  sourceQuote: z.string().optional(),
  /** Zero-based page the model claims the value came from. */
  claimedPage: z.number().int().nonnegative().optional(),
  /** Confidence as stated by the model, before calibration. */
  rawConfidence: z.number().min(0).max(1).optional(),
});
export type Claim = z.infer<typeof claimSchema>;

/** Where a claim's quote was actually found in the document. */
export const evidenceSchema = z.object({
  matchKind: evidenceMatchSchema,
  /** 0..1 similarity between the claimed quote and the matched document text. */
  matchScore: z.number().min(0).max(1),
  /** Page the text was really found on, which may differ from claimedPage. */
  pageIndex: z.number().int().nonnegative().optional(),
  /** Text as it appears in the document, not as the model reported it. */
  quote: z.string().optional(),
  box: boundingBoxSchema.optional(),
});
export type Evidence = z.infer<typeof evidenceSchema>;

export const verdictSchema = z.object({
  stage: verdictStageSchema,
  outcome: verdictOutcomeSchema,
  /** 0..1 strength of this stage's judgement. */
  score: z.number().min(0).max(1).optional(),
  /** Human-readable justification, surfaced directly in the dashboard. */
  reason: z.string().optional(),
  /** Set when a judge model produced the verdict; absent for deterministic ones. */
  model: z.string().optional(),
  detail: z.record(z.unknown()).optional(),
});
export type Verdict = z.infer<typeof verdictSchema>;

export const decisionSchema = z.object({
  action: decisionActionSchema,
  confidence: z.number().min(0).max(1).optional(),
  reason: z.string().optional(),
  policyVersion: z.string().optional(),
  attempt: z.number().int().nonnegative().default(0),
});
export type Decision = z.infer<typeof decisionSchema>;

/** A claim once every verification stage has had its say. */
export const verifiedClaimSchema = claimSchema.extend({
  evidence: z.array(evidenceSchema).default([]),
  verdicts: z.array(verdictSchema).default([]),
  calibratedConfidence: z.number().min(0).max(1).optional(),
  decision: decisionSchema.optional(),
});
export type VerifiedClaim = z.infer<typeof verifiedClaimSchema>;

/** Outcomes that mean the claim failed its stage. */
const FAILING_OUTCOMES: ReadonlySet<VerdictOutcome> = new Set([
  'FAIL',
  'CONTRADICTED',
  'UNSUPPORTED',
]);

export function isFailingOutcome(outcome: VerdictOutcome): boolean {
  return FAILING_OUTCOMES.has(outcome);
}

export function hasFailingVerdict(verdicts: readonly Verdict[]): boolean {
  return verdicts.some((v) => isFailingOutcome(v.outcome));
}

/**
 * A fabricated citation: the model supplied a source quote that does not
 * appear in the document at all. This is the cleanest hallucination signal
 * available, and it costs nothing — no judge model is involved.
 */
export function isFabricatedCitation(claim: VerifiedClaim): boolean {
  if (!claim.sourceQuote) return false;
  if (claim.evidence.length === 0) return true;
  return claim.evidence.every((e) => e.matchKind === 'NONE');
}
