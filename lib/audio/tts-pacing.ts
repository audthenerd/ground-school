/**
 * Paces requests to a TTS provider that allows only so many per minute.
 *
 * MERaLiON answers 429 past five requests a minute and names no wait, so
 * sending every line at once loses most of them. Each caller waits here for a
 * free slot instead. One pacer per provider account serves the whole process:
 * generation, "Regenerate lesson audio" and live chat replies share the limit.
 */

const WINDOW_MS = 60_000;
/** A provider's minute and ours do not line up exactly. */
const MARGIN_MS = 1_500;
/** After a 429 that names no wait: another process used the same account. */
const DEFAULT_COOLDOWN_MS = 15_000;

export interface PaceOptions {
  /** Give up at once when the wait would be longer than this. */
  maxWaitMs?: number;
  /** Go before callers that are not urgent (a learner is listening). */
  urgent?: boolean;
  signal?: AbortSignal;
}

/** The wait for a slot is longer than the caller allows. */
export class PaceWaitExceededError extends Error {
  constructor(readonly waitMs: number) {
    super(`The provider's request limit leaves a wait of ${Math.ceil(waitMs / 1000)} s`);
    this.name = 'PaceWaitExceededError';
  }
}

interface Waiter {
  urgent: boolean;
  start: () => void;
}

export class RequestPacer {
  /** When the latest requests started, oldest first; at most `perMinute`. */
  private readonly started: number[] = [];
  private readonly waiting: Waiter[] = [];
  private notBefore = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly perMinute: number) {}

  /** Resolves when the caller may send its request, which then counts. */
  acquire({ maxWaitMs = Infinity, urgent = false, signal }: PaceOptions = {}): Promise<void> {
    if (signal?.aborted) return Promise.reject(abortReason(signal));
    const ahead = urgent ? this.waiting.filter((w) => w.urgent).length : this.waiting.length;
    const wait = this.waitAfter(ahead);
    if (wait > maxWaitMs) return Promise.reject(new PaceWaitExceededError(wait));
    return new Promise((resolve, reject) => {
      const waiter: Waiter = {
        urgent,
        start: () => {
          signal?.removeEventListener('abort', onAbort);
          resolve();
        },
      };
      const onAbort = () => {
        const index = this.waiting.indexOf(waiter);
        if (index >= 0) this.waiting.splice(index, 1);
        reject(abortReason(signal!));
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      this.waiting.splice(ahead, 0, waiter);
      this.pump();
    });
  }

  /** The provider refused a request for its rate: hold the next ones back. */
  coolDown(retryAfterMs = DEFAULT_COOLDOWN_MS): void {
    this.notBefore = Math.max(this.notBefore, Date.now() + Math.min(retryAfterMs, WINDOW_MS));
  }

  /** Milliseconds until a request may start once `ahead` others have. */
  private waitAfter(ahead: number): number {
    const now = Date.now();
    const starts = [...this.started];
    let at = now;
    for (let i = 0; i <= ahead; i++) {
      const oldest = starts.length >= this.perMinute ? starts.shift()! : undefined;
      at = Math.max(at, this.notBefore, oldest === undefined ? 0 : oldest + WINDOW_MS + MARGIN_MS);
      starts.push(at);
    }
    return at - now;
  }

  private pump(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    while (this.waiting.length > 0) {
      const wait = this.waitAfter(0);
      if (wait > 0) {
        this.timer = setTimeout(() => this.pump(), wait);
        return;
      }
      this.started.push(Date.now());
      if (this.started.length > this.perMinute) this.started.shift();
      this.waiting.shift()!.start();
    }
  }
}

function abortReason(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException('Aborted', 'AbortError');
}

// Next.js bundles route handlers and the background runner separately, so the
// pacers live on globalThis: both must count against the same limit.
const shared = globalThis as { __ttsPacers?: Map<string, RequestPacer> };

/** The pacer of one provider account, or undefined when it has no known limit. */
export function ttsPacer(
  account: string,
  requestsPerMinute: number | undefined,
): RequestPacer | undefined {
  if (!requestsPerMinute || !(requestsPerMinute > 0)) return undefined;
  const pacers = (shared.__ttsPacers ??= new Map());
  let pacer = pacers.get(account);
  if (!pacer) {
    pacer = new RequestPacer(Math.floor(Math.max(1, requestsPerMinute)));
    pacers.set(account, pacer);
  }
  return pacer;
}

export function resetTtsPacersForTests(): void {
  shared.__ttsPacers?.clear();
}
