import { describe, expect, it, vi } from 'vitest';
import { ProviderError } from './errors.js';
import { OpenAICompatibleModel, estimateTokens } from './openai-compatible.js';

type FetchMock = ReturnType<typeof fetchMock>;

function fetchMock(handler: () => Promise<Response>) {
  return vi.fn<typeof fetch>(async () => handler());
}

function initOf(fetchImpl: FetchMock, index = 0): RequestInit {
  const init = fetchImpl.mock.calls[index]?.[1];
  if (!init) throw new Error('fetch was called without an init object');
  return init;
}

function urlOf(fetchImpl: FetchMock, index = 0): string {
  return String(fetchImpl.mock.calls[index]?.[0]);
}

function headersOf(fetchImpl: FetchMock, index = 0): Record<string, string> {
  return initOf(fetchImpl, index).headers as Record<string, string>;
}

function bodyOf(fetchImpl: FetchMock, index = 0): Record<string, unknown> {
  return JSON.parse(initOf(fetchImpl, index).body as string) as Record<string, unknown>;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function completion(content: string, usage?: { prompt_tokens: number; completion_tokens: number }) {
  return {
    model: 'served-model',
    choices: [{ message: { content }, finish_reason: 'stop' }],
    ...(usage ? { usage } : {}),
  };
}

const messages = [{ role: 'user' as const, content: 'hello' }];

function model(fetchImpl: FetchMock, overrides: Record<string, unknown> = {}) {
  return new OpenAICompatibleModel({
    baseUrl: 'http://host:1234/v1/',
    model: 'test-model',
    fetchImpl,
    retry: { attempts: 1 },
    ...overrides,
  });
}

describe('OpenAICompatibleModel', () => {
  it('posts to /chat/completions with the trailing slash normalised away', async () => {
    const fetchImpl = fetchMock(async () => jsonResponse(completion('hi')));

    await model(fetchImpl).generate({ messages });

    expect(urlOf(fetchImpl)).toBe('http://host:1234/v1/chat/completions');
  });

  it('omits the authorization header when no key is configured', async () => {
    const fetchImpl = fetchMock(async () => jsonResponse(completion('hi')));

    await model(fetchImpl).generate({ messages });

    expect(Object.keys(headersOf(fetchImpl))).not.toContain('authorization');
  });

  it('sends a bearer token when one is configured', async () => {
    const fetchImpl = fetchMock(async () => jsonResponse(completion('hi')));

    await model(fetchImpl, { apiKey: 'secret' }).generate({ messages });

    expect(headersOf(fetchImpl)['authorization']).toBe('Bearer secret');
  });

  it('reports the model that actually answered, not the one requested', async () => {
    const fetchImpl = fetchMock(async () => jsonResponse(completion('hi')));

    const result = await model(fetchImpl).generate({ messages });

    expect(result.model).toBe('served-model');
  });

  it('uses the usage block when the host provides one', async () => {
    const fetchImpl = fetchMock(async () =>
      jsonResponse(completion('hi', { prompt_tokens: 11, completion_tokens: 7 })),
    );

    const result = await model(fetchImpl).generate({ messages });

    expect(result.usage).toEqual({ inputTokens: 11, outputTokens: 7 });
  });

  it('estimates usage for hosts that omit it, such as Ollama', async () => {
    const fetchImpl = fetchMock(async () => jsonResponse(completion('hello there')));

    const result = await model(fetchImpl).generate({ messages });

    expect(result.usage.outputTokens).toBe(estimateTokens('hello there'));
    expect(result.usage.inputTokens).toBe(estimateTokens('hello'));
  });

  it('maps an unrecognised finish reason to "unknown" rather than passing it through', async () => {
    const fetchImpl = fetchMock(async () =>
      jsonResponse({ choices: [{ message: { content: 'hi' }, finish_reason: 'something_new' }] }),
    );

    const result = await model(fetchImpl).generate({ messages });

    expect(result.finishReason).toBe('unknown');
  });

  it('marks a 500 as retryable', async () => {
    const fetchImpl = fetchMock(async () => new Response('boom', { status: 500 }));

    const error = await model(fetchImpl)
      .generate({ messages })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ProviderError);
    expect((error as ProviderError).retryable).toBe(true);
    expect((error as ProviderError).status).toBe(500);
  });

  it('marks a 400 as not retryable, since the request will fail identically next time', async () => {
    const fetchImpl = fetchMock(async () => new Response('bad model', { status: 400 }));

    const error = await model(fetchImpl)
      .generate({ messages })
      .catch((e: unknown) => e);

    expect((error as ProviderError).retryable).toBe(false);
  });

  it('marks a 429 as retryable', async () => {
    const fetchImpl = fetchMock(async () => new Response('slow down', { status: 429 }));

    const error = await model(fetchImpl)
      .generate({ messages })
      .catch((e: unknown) => e);

    expect((error as ProviderError).retryable).toBe(true);
  });

  it('includes the host error body in the message, truncated', async () => {
    const fetchImpl = fetchMock(async () => new Response('model not found', { status: 404 }));

    const error = await model(fetchImpl)
      .generate({ messages })
      .catch((e: unknown) => e);

    expect((error as ProviderError).message).toContain('model not found');
  });

  it('treats a dropped connection as retryable', async () => {
    const fetchImpl = fetchMock(async () => {
      throw new TypeError('fetch failed');
    });

    const error = await model(fetchImpl)
      .generate({ messages })
      .catch((e: unknown) => e);

    expect((error as ProviderError).retryable).toBe(true);
  });

  it('treats a caller abort as deliberate and not retryable', async () => {
    const controller = new AbortController();
    controller.abort();
    const fetchImpl = fetchMock(async () => {
      throw Object.assign(new Error('aborted'), { name: 'AbortError' });
    });

    const error = await model(fetchImpl)
      .generate({ messages, signal: controller.signal })
      .catch((e: unknown) => e);

    expect((error as ProviderError).retryable).toBe(false);
  });

  it('rejects a well-formed response with no choices without retrying', async () => {
    const fetchImpl = fetchMock(async () => jsonResponse({ choices: [] }));

    const error = await model(fetchImpl)
      .generate({ messages })
      .catch((e: unknown) => e);

    expect((error as ProviderError).retryable).toBe(false);
  });

  it('translates a json_schema response format into the OpenAI wire shape', async () => {
    const fetchImpl = fetchMock(async () => jsonResponse(completion('hi')));

    await model(fetchImpl).generate({
      messages,
      responseFormat: { type: 'json_schema', name: 'invoice', schema: { type: 'object' } },
    });

    expect(bodyOf(fetchImpl)['response_format']).toEqual({
      type: 'json_schema',
      json_schema: { name: 'invoice', schema: { type: 'object' }, strict: true },
    });
  });

  it('defaults temperature to 0, because verification should not be creative', async () => {
    const fetchImpl = fetchMock(async () => jsonResponse(completion('hi')));

    await model(fetchImpl).generate({ messages });

    expect(bodyOf(fetchImpl)['temperature']).toBe(0);
  });

  it('omits max_tokens entirely when unset rather than sending null', async () => {
    const fetchImpl = fetchMock(async () => jsonResponse(completion('hi')));

    await model(fetchImpl).generate({ messages });

    expect('max_tokens' in bodyOf(fetchImpl)).toBe(false);
  });

  it('retries a transient failure when retrying is enabled', async () => {
    let calls = 0;
    const fetchImpl = fetchMock(async () => {
      calls++;
      return calls === 1
        ? new Response('boom', { status: 503 })
        : jsonResponse(completion('recovered'));
    });

    const result = await model(fetchImpl, {
      retry: { attempts: 3, sleep: async () => {}, random: () => 0 },
    }).generate({ messages });

    expect(result.text).toBe('recovered');
    expect(calls).toBe(2);
  });
});
