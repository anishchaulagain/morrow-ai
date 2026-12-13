import type { TokenUsage } from '@morrow/core';

export type Role = 'system' | 'user' | 'assistant';

export interface Message {
  role: Role;
  content: string;
}

/**
 * How the response should be shaped. `json_schema` is the strongest guarantee
 * but not every OpenAI-compatible host implements it, so the adapter degrades
 * to `json_object` and then to plain text — and @morrow/providers validates the
 * result itself regardless. Never trust the host to have enforced the schema.
 */
export type ResponseFormat =
  | { type: 'text' }
  | { type: 'json_object' }
  | { type: 'json_schema'; name: string; schema: Record<string, unknown> };

export interface GenerateRequest {
  messages: Message[];
  temperature?: number;
  maxTokens?: number;
  responseFormat?: ResponseFormat;
  stop?: string[];
  /** Caller-supplied cancellation, propagated to the underlying fetch. */
  signal?: AbortSignal;
}

export type FinishReason = 'stop' | 'length' | 'content_filter' | 'tool_calls' | 'unknown';

export interface GenerateResult {
  text: string;
  usage: TokenUsage;
  /** The model that actually answered, which can differ from the one asked for. */
  model: string;
  finishReason: FinishReason;
  latencyMs: number;
  /** Raw provider payload, kept so a trace can be replayed or audited later. */
  raw?: unknown;
}

/**
 * The only surface the rest of Morrow AI knows about. Swapping Ollama for vLLM
 * or a hosted endpoint must not require a change anywhere above this line.
 */
export interface LanguageModel {
  /** Model identifier, e.g. "qwen2.5:14b-instruct". */
  readonly id: string;
  /** Adapter name, e.g. "openai-compatible" or "mock". */
  readonly provider: string;
  generate(request: GenerateRequest): Promise<GenerateResult>;
}
