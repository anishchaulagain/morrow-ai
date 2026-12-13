import { describe, expect, it } from 'vitest';
import { createModelsFromEnv } from './factory.js';

describe('createModelsFromEnv', () => {
  it('builds mock models when the provider is mock', () => {
    const { generator, judge } = createModelsFromEnv({
      MORROW_PROVIDER: 'mock',
      MORROW_MODEL: 'mock-model',
    });

    expect(generator.provider).toBe('mock');
    expect(judge.provider).toBe('mock');
  });

  it('reuses one instance when generator and judge are the same model', () => {
    const { generator, judge } = createModelsFromEnv({
      MORROW_PROVIDER: 'mock',
      MORROW_MODEL: 'same',
      MORROW_JUDGE_MODEL: 'same',
    });

    expect(judge).toBe(generator);
  });

  it('builds a separate judge when a different model is configured', () => {
    const { generator, judge } = createModelsFromEnv({
      MORROW_PROVIDER: 'mock',
      MORROW_MODEL: 'generator',
      MORROW_JUDGE_MODEL: 'judge',
    });

    expect(judge).not.toBe(generator);
    expect(judge.id).toBe('judge');
  });

  it('defaults the judge to the generator when none is configured', () => {
    const { generator, judge } = createModelsFromEnv({
      MORROW_PROVIDER: 'mock',
      MORROW_MODEL: 'only',
    });

    expect(judge).toBe(generator);
  });

  it('requires a base URL for a real provider', () => {
    expect(() => createModelsFromEnv({ MORROW_MODEL: 'qwen' })).toThrow(/MORROW_BASE_URL/);
  });

  it('requires a model id', () => {
    expect(() => createModelsFromEnv({ MORROW_BASE_URL: 'http://host/v1' })).toThrow(
      /MORROW_MODEL/,
    );
  });

  it('builds an openai-compatible model when a base URL is present', () => {
    const { generator } = createModelsFromEnv({
      MORROW_BASE_URL: 'http://localhost:11434/v1',
      MORROW_MODEL: 'qwen2.5:14b-instruct',
    });

    expect(generator.provider).toBe('openai-compatible');
    expect(generator.id).toBe('qwen2.5:14b-instruct');
  });
});
