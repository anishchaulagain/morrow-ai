import { z } from 'zod';

/** Token counts for a single model call. */
export const tokenUsageSchema = z.object({
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
});

export type TokenUsage = z.infer<typeof tokenUsageSchema>;

/** Price per one million tokens, the unit every provider publishes. */
export const modelPricingSchema = z.object({
  inputPerMillion: z.number().nonnegative(),
  outputPerMillion: z.number().nonnegative(),
});

export type ModelPricing = z.infer<typeof modelPricingSchema>;

export const ZERO_USAGE: TokenUsage = { inputTokens: 0, outputTokens: 0 };

export function addUsage(a: TokenUsage, b: TokenUsage): TokenUsage {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
  };
}

export function sumUsage(usages: readonly TokenUsage[]): TokenUsage {
  return usages.reduce(addUsage, ZERO_USAGE);
}

/**
 * Cost in USD. Self-hosted open-source models have no per-token price, so
 * pricing is optional throughout and a missing entry costs zero rather than
 * silently guessing a number the dashboard would then report as fact.
 */
export function costUsd(usage: TokenUsage, pricing: ModelPricing | undefined): number {
  if (!pricing) return 0;
  const input = (usage.inputTokens / 1_000_000) * pricing.inputPerMillion;
  const output = (usage.outputTokens / 1_000_000) * pricing.outputPerMillion;
  return input + output;
}
