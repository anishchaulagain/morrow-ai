import { MockModel } from './mock.js';
import { OpenAICompatibleModel } from './openai-compatible.js';
import type { LanguageModel } from './types.js';

export type ProviderKind = 'openai-compatible' | 'mock';

export interface ModelEnv {
  MORROW_PROVIDER?: string | undefined;
  MORROW_BASE_URL?: string | undefined;
  MORROW_API_KEY?: string | undefined;
  MORROW_MODEL?: string | undefined;
  MORROW_JUDGE_MODEL?: string | undefined;
}

export interface ResolvedModels {
  /** Performs extraction and generation. */
  generator: LanguageModel;
  /** Verifies the generator's output. */
  judge: LanguageModel;
}

function buildModel(kind: ProviderKind, modelId: string, env: ModelEnv): LanguageModel {
  if (kind === 'mock') return new MockModel({ id: modelId });

  const baseUrl = env.MORROW_BASE_URL;
  if (!baseUrl) {
    throw new Error('MORROW_BASE_URL is required when MORROW_PROVIDER is openai-compatible');
  }

  return new OpenAICompatibleModel({
    baseUrl,
    model: modelId,
    ...(env.MORROW_API_KEY ? { apiKey: env.MORROW_API_KEY } : {}),
  });
}

/**
 * Build the generator and judge from environment configuration.
 *
 * The judge defaults to the generator when MORROW_JUDGE_MODEL is unset, but
 * that is a fallback, not a recommendation: a judge sharing the generator's
 * weights shares its blind spots and will happily confirm its mistakes.
 */
export function createModelsFromEnv(env: ModelEnv = process.env): ResolvedModels {
  const kind: ProviderKind = env.MORROW_PROVIDER === 'mock' ? 'mock' : 'openai-compatible';
  const modelId = env.MORROW_MODEL ?? (kind === 'mock' ? 'mock-model' : '');

  if (!modelId) throw new Error('MORROW_MODEL is required');

  const generator = buildModel(kind, modelId, env);
  const judgeId = env.MORROW_JUDGE_MODEL ?? modelId;
  const judge = judgeId === modelId ? generator : buildModel(kind, judgeId, env);

  return { generator, judge };
}
