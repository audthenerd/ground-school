/**
 * Classify TTS provider failures so generation can leave a clip silent
 * (and keep going) instead of pausing the whole run — e.g. ElevenLabs
 * `paid_plan_required` on free accounts.
 */

const PERMANENT_TTS_MARKERS = [
  'paid_plan_required',
  'payment_required',
  'insufficient_quota',
  'credit_balance_exhausted',
  'invalid_api_key',
  'missing_api_key',
  'unauthorized',
  'permission_denied',
  'free users cannot use library voices',
  'please upgrade your subscription',
] as const;

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  return typeof error === 'string' ? error : '';
}

function statusOf(error: unknown): number | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const record = error as { statusCode?: unknown; status?: unknown; httpStatus?: unknown };
  for (const value of [record.statusCode, record.status, record.httpStatus]) {
    if (typeof value === 'number' && value >= 400 && value <= 599) return value;
  }
  return undefined;
}

/**
 * Failures that will not recover by retrying the same TTS provider/account
 * (billing, auth, forbidden voices). Transient 429/5xx are not permanent.
 */
export function isPermanentTtsFailure(error: unknown): boolean {
  const status = statusOf(error);
  if (status === 401 || status === 402 || status === 403) return true;

  const haystack = messageOf(error).toLowerCase();
  if (!haystack) return false;
  return PERMANENT_TTS_MARKERS.some((marker) => haystack.includes(marker));
}
