import { sumUsage, type TokenUsage } from '@morrow/core';
import type { z } from 'zod';
import { SchemaViolationError } from './errors.js';
import type { GenerateRequest, GenerateResult, LanguageModel, Message } from './types.js';

/**
 * Pull the first complete JSON value out of model output.
 *
 * Even with response_format set, hosts wrap JSON in fences or prefix it with
 * "Here is the extraction:". Scanning for a balanced value is more reliable
 * than stripping known decorations, because the decorations vary by model and
 * the balance rule does not. String contents are skipped so a brace inside a
 * quoted value cannot end the scan early.
 */
export function extractJson(text: string): string | null {
  const start = text.search(/[[{]/);
  if (start === -1) return null;

  const open = text[start];
  const close = open === '{' ? '}' : ']';
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < text.length; i++) {
    const char = text[i];

    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }

    if (char === '"') inString = true;
    else if (char === open) depth++;
    else if (char === close) {
      depth--;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }

  return null;
}

export interface StructuredRequest<T extends z.ZodTypeAny> extends Omit<
  GenerateRequest,
  'messages'
> {
  model: LanguageModel;
  schema: T;
  messages: Message[];
  /** JSON Schema handed to the host, when it supports constrained decoding. */
  jsonSchema?: Record<string, unknown>;
  schemaName?: string;
  /** Extra attempts allowed after a malformed response. 0 disables repair. */
  repairAttempts?: number;
}

export interface StructuredResult<T> {
  value: T;
  /** Every model call made, including repairs — all of it belongs in the trace. */
  results: GenerateResult[];
  usage: TokenUsage;
  /** True when the first response failed and a repair round rescued it. */
  repaired: boolean;
}

function describeIssues(error: z.ZodError): string[] {
  return error.issues.map((issue) => {
    const path = issue.path.join('.');
    return path ? `${path}: ${issue.message}` : issue.message;
  });
}

/**
 * Ask a model for JSON and return it validated, or throw.
 *
 * The schema is enforced here rather than trusted to the host. Many
 * OpenAI-compatible servers accept `response_format` and ignore it, and an
 * unvalidated extraction would hand malformed claims straight to the
 * verification layer, which is exactly the class of silent failure this
 * project exists to prevent.
 */
export async function generateStructured<T extends z.ZodTypeAny>(
  request: StructuredRequest<T>,
): Promise<StructuredResult<z.infer<T>>> {
  const {
    model,
    schema,
    messages,
    jsonSchema,
    schemaName = 'response',
    repairAttempts = 1,
    ...generateOptions
  } = request;

  const responseFormat: GenerateRequest['responseFormat'] = jsonSchema
    ? { type: 'json_schema', name: schemaName, schema: jsonSchema }
    : { type: 'json_object' };

  const results: GenerateResult[] = [];
  let conversation: Message[] = messages;
  let lastIssues: string[] = [];
  let lastText = '';

  for (let attempt = 0; attempt <= repairAttempts; attempt++) {
    const result = await model.generate({
      ...generateOptions,
      messages: conversation,
      responseFormat,
    });
    results.push(result);
    lastText = result.text;

    const json = extractJson(result.text);
    if (json !== null) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(json);
      } catch {
        lastIssues = ['response was not valid JSON'];
        conversation = repairConversation(conversation, result.text, lastIssues);
        continue;
      }

      const validated = schema.safeParse(parsed);
      if (validated.success) {
        return {
          value: validated.data as z.infer<T>,
          results,
          usage: sumUsage(results.map((r) => r.usage)),
          repaired: attempt > 0,
        };
      }

      lastIssues = describeIssues(validated.error);
    } else {
      lastIssues = ['no JSON value found in the response'];
    }

    conversation = repairConversation(conversation, result.text, lastIssues);
  }

  throw new SchemaViolationError(
    `model ${model.id} did not produce output matching ${schemaName} after ${
      repairAttempts + 1
    } attempt(s)`,
    { rawText: lastText, issues: lastIssues },
  );
}

/**
 * Feed the failure back as a turn in the conversation rather than restarting.
 * Keeping the bad answer in context is what lets the model correct the specific
 * field it got wrong instead of rolling the dice again.
 */
function repairConversation(
  conversation: Message[],
  badResponse: string,
  issues: readonly string[],
): Message[] {
  return [
    ...conversation,
    { role: 'assistant', content: badResponse },
    {
      role: 'user',
      content: [
        'That response did not match the required schema:',
        ...issues.map((issue) => `- ${issue}`),
        '',
        'Reply with corrected JSON only. No prose, no code fences.',
      ].join('\n'),
    },
  ];
}
