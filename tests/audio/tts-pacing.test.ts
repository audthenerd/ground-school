import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PaceWaitExceededError, RequestPacer } from '@/lib/audio/tts-pacing';

describe('RequestPacer', () => {
  beforeEach(() => void vi.useFakeTimers({ now: 1_000_000 }));
  afterEach(() => void vi.useRealTimers());

  /** Queue `count` requests and record when each may start, in seconds. */
  function queue(pacer: RequestPacer, count: number, label = '', options = {}) {
    const t0 = Date.now();
    const starts: string[] = [];
    for (let i = 0; i < count; i++) {
      void pacer
        .acquire(options)
        .then(() => starts.push(`${label}${i}@${Math.floor((Date.now() - t0) / 1000)}`));
    }
    return starts;
  }

  it('never starts more than the limit in any minute, in order', async () => {
    const starts = queue(new RequestPacer(5), 12);
    await vi.advanceTimersByTimeAsync(200_000);
    expect(starts.map((s) => Number(s.split('@')[1]))).toEqual([
      0, 0, 0, 0, 0, 61, 61, 61, 61, 61, 123, 123,
    ]);
    expect(starts.map((s) => s.split('@')[0])).toEqual([...Array(12).keys()].map(String));
  });

  it('refuses at once a wait longer than the caller allows', async () => {
    const pacer = new RequestPacer(1);
    await pacer.acquire();
    await expect(pacer.acquire({ maxWaitMs: 5_000 })).rejects.toBeInstanceOf(PaceWaitExceededError);
  });

  it('lets an urgent request go before a queued run', async () => {
    const pacer = new RequestPacer(1);
    const order: string[] = [];
    await pacer.acquire();
    void pacer.acquire().then(() => order.push('run'));
    void pacer.acquire({ urgent: true }).then(() => order.push('chat'));
    await vi.advanceTimersByTimeAsync(200_000);
    expect(order).toEqual(['chat', 'run']);
  });

  it('drops a cancelled wait and gives its slot to the next', async () => {
    const pacer = new RequestPacer(1);
    await pacer.acquire();
    const cancel = new AbortController();
    const cancelled = pacer.acquire({ signal: cancel.signal });
    const starts = queue(pacer, 1);
    cancel.abort();
    await expect(cancelled).rejects.toMatchObject({ name: 'AbortError' });
    await vi.advanceTimersByTimeAsync(62_000);
    expect(starts).toEqual(['0@61']);
  });

  it('holds back after a refusal', async () => {
    const pacer = new RequestPacer(5);
    pacer.coolDown(20_000);
    const starts = queue(pacer, 1);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(starts).toEqual(['0@20']);
  });
});
