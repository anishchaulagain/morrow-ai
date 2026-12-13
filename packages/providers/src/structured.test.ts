import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { SchemaViolationError } from './errors.js';
import { MockModel } from './mock.js';
import { extractJson, generateStructured } from './structured.js';

const invoiceSchema = z.object({
  total: z.number(),
  currency: z.string(),
});

const messages = [{ role: 'user' as const, content: 'extract the invoice' }];

describe('extractJson', () => {
  it('returns null when there is no JSON at all', () => {
    expect(extractJson('I was unable to read the document.')).toBeNull();
  });

  it('unwraps a fenced block', () => {
    expect(extractJson('```json\n{"a":1}\n```')).toBe('{"a":1}');
  });

  it('skips prose before and after', () => {
    expect(extractJson('Here you go: {"a":1} — hope that helps!')).toBe('{"a":1}');
  });

  it('handles nested objects', () => {
    expect(extractJson('{"a":{"b":[1,2]},"c":3}')).toBe('{"a":{"b":[1,2]},"c":3}');
  });

  it('does not stop at a brace inside a string value', () => {
    const text = '{"note":"closes with } here","a":1}';
    expect(extractJson(text)).toBe(text);
  });

  it('does not stop at an escaped quote inside a string value', () => {
    const text = '{"note":"he said \\"} \\" loudly","a":1}';
    expect(extractJson(text)).toBe(text);
  });

  it('extracts a top-level array', () => {
    expect(extractJson('[{"a":1}]')).toBe('[{"a":1}]');
  });

  it('returns null for an unterminated value rather than guessing', () => {
    expect(extractJson('{"a":1')).toBeNull();
  });
});

describe('generateStructured', () => {
  it('returns the parsed value on a clean first response', async () => {
    const model = new MockModel({ responses: ['{"total":1240.5,"currency":"USD"}'] });

    const result = await generateStructured({ model, schema: invoiceSchema, messages });

    expect(result.value).toEqual({ total: 1240.5, currency: 'USD' });
    expect(result.repaired).toBe(false);
    expect(result.results).toHaveLength(1);
  });

  it('repairs a schema violation and reports that it did', async () => {
    const model = new MockModel({
      responses: ['{"total":"a lot","currency":"USD"}', '{"total":1240.5,"currency":"USD"}'],
    });

    const result = await generateStructured({ model, schema: invoiceSchema, messages });

    expect(result.value.total).toBe(1240.5);
    expect(result.repaired).toBe(true);
    expect(result.results).toHaveLength(2);
  });

  it('tells the model which field was wrong, not just that it failed', async () => {
    const model = new MockModel({
      responses: ['{"total":"a lot","currency":"USD"}', '{"total":1,"currency":"USD"}'],
    });

    await generateStructured({ model, schema: invoiceSchema, messages });

    const repairPrompt = model.calls[1]!.messages.at(-1)!.content;
    expect(repairPrompt).toContain('total');
  });

  it('keeps the bad answer in context so the model can correct it', async () => {
    const model = new MockModel({
      responses: ['not json at all', '{"total":1,"currency":"USD"}'],
    });

    await generateStructured({ model, schema: invoiceSchema, messages });

    const second = model.calls[1]!.messages;
    expect(second.some((m) => m.role === 'assistant' && m.content === 'not json at all')).toBe(
      true,
    );
  });

  it('accumulates usage across the repair round', async () => {
    const model = new MockModel({
      responses: ['{"total":"nope","currency":"USD"}', '{"total":2,"currency":"USD"}'],
    });

    const result = await generateStructured({ model, schema: invoiceSchema, messages });
    const expected = result.results.reduce((sum, r) => sum + r.usage.outputTokens, 0);

    expect(result.usage.outputTokens).toBe(expected);
    expect(result.usage.outputTokens).toBeGreaterThan(0);
  });

  it('throws with the offending text once repairs are exhausted', async () => {
    const model = new MockModel({ responses: ['garbage', 'still garbage'] });

    await expect(
      generateStructured({ model, schema: invoiceSchema, messages }),
    ).rejects.toBeInstanceOf(SchemaViolationError);
  });

  it('does not retry at all when repairAttempts is 0', async () => {
    const model = new MockModel({ responses: ['garbage'] });

    await expect(
      generateStructured({ model, schema: invoiceSchema, messages, repairAttempts: 0 }),
    ).rejects.toThrow(SchemaViolationError);
    expect(model.calls).toHaveLength(1);
  });

  it('asks for json_schema decoding when a JSON Schema is supplied', async () => {
    const model = new MockModel({ responses: ['{"total":1,"currency":"USD"}'] });

    await generateStructured({
      model,
      schema: invoiceSchema,
      messages,
      schemaName: 'invoice',
      jsonSchema: { type: 'object' },
    });

    expect(model.calls[0]!.responseFormat).toEqual({
      type: 'json_schema',
      name: 'invoice',
      schema: { type: 'object' },
    });
  });

  it('falls back to json_object when no JSON Schema is supplied', async () => {
    const model = new MockModel({ responses: ['{"total":1,"currency":"USD"}'] });

    await generateStructured({ model, schema: invoiceSchema, messages });

    expect(model.calls[0]!.responseFormat).toEqual({ type: 'json_object' });
  });
});
