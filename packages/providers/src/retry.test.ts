import { describe, expect, it, vi } from 'vitest';
import { ProviderError } from './errors.js';
import { backoffDelay, withRetry } from './retry.js';

const retryable = () =>
  new ProviderError('transient', { provider: 'test', retryable: true, status: 503 });
const permanent = () =>
  new ProviderError('bad request', { provider: 'test', retryable: false, status: 400 });

const noSleep = async () => {};

describe('backoffDelay', () => {
  it('grows exponentially before jitter is applied', () => {
    const full = () => 1;
    expect(backoffDelay(1, 100, 10_000, full)).toBe(100);
    expect(backoffDelay(2, 100, 10_000, full)).toBe(200);
    expect(backoffDelay(3, 100, 10_000, full)).toBe(400);
  });

  it('respects the ceiling', () => {
    expect(backoffDelay(20, 100, 5_000, () => 1)).toBe(5_000);
  });

  it('applies full jitter, so simultaneous callers do not retry in lockstep', () => {
    expect(backoffDelay(3, 100, 10_000, () => 0.25)).toBe(100);
    expect(backoffDelay(3, 100, 10_000, () => 0)).toBe(0);
  });
});

describe('withRetry', () => {
  it('returns the first successful result without sleeping', async () => {
    const fn = vi.fn(async () => 'ok');
    const sleep = vi.fn(noSleep);

    await expect(withRetry(fn, { sleep })).resolves.toBe('ok');
    expect(fn).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it('retries a retryable failure and succeeds', async () => {
    const fn = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(retryable())
      .mockResolvedValue('ok');

    await expect(withRetry(fn, { sleep: noSleep, random: () => 0 })).resolves.toBe('ok');
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('gives up after the configured number of attempts', async () => {
    const fn = vi.fn(async () => {
      throw retryable();
    });

    await expect(withRetry(fn, { attempts: 3, sleep: noSleep, random: () => 0 })).rejects.toThrow(
      'transient',
    );
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it('does not retry a non-retryable failure', async () => {
    const fn = vi.fn(async () => {
      throw permanent();
    });

    await expect(withRetry(fn, { sleep: noSleep })).rejects.toThrow('bad request');
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('does not retry an unrecognised error, rather than assuming it is transient', async () => {
    const fn = vi.fn(async () => {
      throw new Error('something else');
    });

    await expect(withRetry(fn, { sleep: noSleep })).rejects.toThrow('something else');
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('does not retry a deliberate abort', async () => {
    const fn = vi.fn(async () => {
      throw Object.assign(new Error('aborted'), { name: 'AbortError' });
    });

    await expect(withRetry(fn, { sleep: noSleep })).rejects.toThrow('aborted');
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('reports each retry so the trace can record the delay', async () => {
    const onRetry = vi.fn();
    const fn = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(retryable())
      .mockResolvedValue('ok');

    await withRetry(fn, { sleep: noSleep, random: () => 1, baseDelayMs: 100, onRetry });

    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(onRetry.mock.calls[0]![0]).toMatchObject({ attempt: 1, delayMs: 100 });
  });

  it('attempts exactly once when attempts is 1', async () => {
    const fn = vi.fn(async () => {
      throw retryable();
    });

    await expect(withRetry(fn, { attempts: 1, sleep: noSleep })).rejects.toThrow();
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
