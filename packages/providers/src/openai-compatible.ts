import { ProviderError, isRetryableStatus } from './errors.js';
import { withRetry, type RetryOptions } from './retry.js';
import type { FinishReason, GenerateRequest, GenerateResult, LanguageModel } from './types.js';

export interface OpenAICompatibleConfig {
  /** Base URL including the version segment, e.g. "http://localhost:11434/v1". */
  baseUrl: string;
  model: string;
  /** Omitted for local hosts such as Ollama, which require no key. */
  apiKey?: string;
  /** Per-request ceiling. A hung model host must not hang the whole run. */
  timeoutMs?: number;
  retry?: RetryOptions;
  defaultTemperature?: number;
  headers?: Record<string, string>;
  /** Injectable for tests; defaults to the global fetch. */
  fetchImpl?: typeof fetch;
  /** Injectable so latency assertions are deterministic under test. */
  now?: () => number;
}

interface ChatCompletionChoice {
  message?: { content?: string | null };
  finish_reason?: string | null;
}

interface ChatCompletionResponse {
  model?: string;
  choices?: ChatCompletionChoice[];
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
  };
}

const FINISH_REASONS: ReadonlySet<FinishReason> = new Set<FinishReason>([
  'stop',
  'length',
  'content_filter',
  'tool_calls',
]);

function toFinishReason(value: string | null | undefined): FinishReason {
  return value != null && FINISH_REASONS.has(value as FinishReason)
    ? (value as FinishReason)
    : 'unknown';
}

/**
 * Rough token count for hosts that return no usage block — Ollama and several
 * self-hosted servers omit it. Four characters per token is the usual English
 * approximation; it is clearly labelled as an estimate rather than silently
 * reported as fact, because cost dashboards built on fake numbers are worse
 * than cost dashboards with gaps.
 */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

/**
 * Adapter for any host speaking the OpenAI chat-completions dialect: Ollama,
 * vLLM, LM Studio, Together, Groq, OpenRouter and OpenAI itself.
 */
export class OpenAICompatibleModel implements LanguageModel {
  readonly provider = 'openai-compatible';
  readonly id: string;

  readonly #config: Required<
    Pick<OpenAICompatibleConfig, 'baseUrl' | 'model' | 'timeoutMs' | 'defaultTemperature'>
  > & {
    apiKey: string | undefined;
    headers: Record<string, string>;
    fetchImpl: typeof fetch;
    now: () => number;
    retry: RetryOptions;
  };

  constructor(config: OpenAICompatibleConfig) {
    this.id = config.model;
    this.#config = {
      baseUrl: config.baseUrl.replace(/\/+$/, ''),
      model: config.model,
      apiKey: config.apiKey,
      timeoutMs: config.timeoutMs ?? 120_000,
      defaultTemperature: config.defaultTemperature ?? 0,
      headers: config.headers ?? {},
      fetchImpl: config.fetchImpl ?? globalThis.fetch,
      now: config.now ?? (() => Date.now()),
      retry: config.retry ?? {},
    };
  }

  async generate(request: GenerateRequest): Promise<GenerateResult> {
    return withRetry(() => this.#generateOnce(request), this.#config.retry);
  }

  async #generateOnce(request: GenerateRequest): Promise<GenerateResult> {
    const { baseUrl, model, apiKey, timeoutMs, defaultTemperature, headers, fetchImpl, now } =
      this.#config;

    const body: Record<string, unknown> = {
      model,
      messages: request.messages,
      temperature: request.temperature ?? defaultTemperature,
    };
    if (request.maxTokens !== undefined) body['max_tokens'] = request.maxTokens;
    if (request.stop !== undefined) body['stop'] = request.stop;
    if (request.responseFormat !== undefined) {
      body['response_format'] = toResponseFormat(request.responseFormat);
    }

    const timeout = AbortSignal.timeout(timeoutMs);
    const signal =
      request.signal === undefined ? timeout : AbortSignal.any([request.signal, timeout]);

    const startedAt = now();
    let response: Response;

    try {
      response = await fetchImpl(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
          ...headers,
        },
        body: JSON.stringify(body),
        signal,
      });
    } catch (error) {
      // A caller-initiated abort is deliberate and must not be retried; a
      // timeout or dropped connection is transient and should be.
      const aborted = request.signal?.aborted === true;
      throw new ProviderError(
        aborted ? 'request aborted by caller' : `request to ${baseUrl} failed`,
        { provider: this.provider, retryable: !aborted, cause: error },
      );
    }

    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new ProviderError(
        `${model} returned ${response.status}${detail ? `: ${detail.slice(0, 500)}` : ''}`,
        {
          provider: this.provider,
          retryable: isRetryableStatus(response.status),
          status: response.status,
        },
      );
    }

    const payload = (await response.json()) as ChatCompletionResponse;
    const choice = payload.choices?.[0];
    const text = choice?.message?.content ?? '';

    if (choice === undefined) {
      throw new ProviderError(`${model} returned no choices`, {
        provider: this.provider,
        // A well-formed empty response will be empty again next time.
        retryable: false,
      });
    }

    const promptText = request.messages.map((m) => m.content).join('\n');

    return {
      text,
      model: payload.model ?? model,
      finishReason: toFinishReason(choice.finish_reason),
      latencyMs: now() - startedAt,
      usage: {
        inputTokens: payload.usage?.prompt_tokens ?? estimateTokens(promptText),
        outputTokens: payload.usage?.completion_tokens ?? estimateTokens(text),
      },
      raw: payload,
    };
  }
}

function toResponseFormat(format: NonNullable<GenerateRequest['responseFormat']>): unknown {
  if (format.type === 'json_schema') {
    return {
      type: 'json_schema',
      json_schema: { name: format.name, schema: format.schema, strict: true },
    };
  }
  return { type: format.type };
}
