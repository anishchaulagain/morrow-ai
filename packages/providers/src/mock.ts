import { estimateTokens } from './openai-compatible.js';
import type { GenerateRequest, GenerateResult, LanguageModel } from './types.js';

export interface MockReply {
  text: string;
  finishReason?: GenerateResult['finishReason'];
  /** Throw instead of answering, to exercise error paths. */
  error?: Error;
}

export type MockResponder = (request: GenerateRequest, callIndex: number) => string | MockReply;

export interface MockModelConfig {
  id?: string;
  /** Replies handed out in order, one per call. */
  responses?: readonly (string | MockReply)[];
  /** Consulted when `responses` is exhausted or absent. */
  responder?: MockResponder;
  /** Fixed latency reported on every result, so assertions stay stable. */
  latencyMs?: number;
}

/** FNV-1a. Small, dependency-free, and stable across runs and platforms. */
export function hashString(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/**
 * A model that never touches the network.
 *
 * Every test and every CI run uses this, which is what lets the suite assert on
 * exact verdicts: a real model would make the same tests flaky and turn CI into
 * a weather report. Error paths are exercised by scripting an `error` reply
 * rather than by waiting for a real endpoint to misbehave.
 */
export class MockModel implements LanguageModel {
  readonly provider = 'mock';
  readonly id: string;

  /** Every request received, in order — assert against this in tests. */
  readonly calls: GenerateRequest[] = [];

  readonly #responses: (string | MockReply)[];
  readonly #responder: MockResponder | undefined;
  readonly #latencyMs: number;

  constructor(config: MockModelConfig = {}) {
    this.id = config.id ?? 'mock-model';
    this.#responses = [...(config.responses ?? [])];
    this.#responder = config.responder;
    this.#latencyMs = config.latencyMs ?? 1;
  }

  /** Append replies after construction, for multi-stage test scenarios. */
  queue(...replies: (string | MockReply)[]): this {
    this.#responses.push(...replies);
    return this;
  }

  async generate(request: GenerateRequest): Promise<GenerateResult> {
    const callIndex = this.calls.length;
    this.calls.push(request);

    const scripted = this.#responses.shift();
    const reply =
      scripted ?? this.#responder?.(request, callIndex) ?? this.#defaultReply(request);
    const normalised: MockReply = typeof reply === 'string' ? { text: reply } : reply;

    if (normalised.error) throw normalised.error;

    const promptText = request.messages.map((m) => m.content).join('\n');

    return {
      text: normalised.text,
      model: this.id,
      finishReason: normalised.finishReason ?? 'stop',
      latencyMs: this.#latencyMs,
      usage: {
        inputTokens: estimateTokens(promptText),
        outputTokens: estimateTokens(normalised.text),
      },
      raw: { mock: true, callIndex },
    };
  }

  /**
   * With no script, return something stable and obviously synthetic. Derived
   * from the prompt so repeated runs agree, and prefixed so a mock reply can
   * never be mistaken for real model output in a trace.
   */
  #defaultReply(request: GenerateRequest): string {
    const promptText = request.messages.map((m) => `${m.role}:${m.content}`).join('\n');
    return `mock-response:${hashString(promptText).toString(16)}`;
  }
}
