import { describe, expect, it } from 'vitest';

import { isPermanentTtsFailure } from '@/lib/audio/tts-failure';

describe('isPermanentTtsFailure', () => {
  it('detects ElevenLabs paid_plan_required bodies', () => {
    expect(
      isPermanentTtsFailure(
        new Error(
          'ElevenLabs TTS API error: {"detail":{"type":"payment_required","code":"paid_plan_required","message":"Free users cannot use library voices via the API. Please upgrade your subscription to use this voice.","status":"payment_required"}}',
        ),
      ),
    ).toBe(true);
  });

  it('detects HTTP auth / payment statuses', () => {
    expect(isPermanentTtsFailure(Object.assign(new Error('nope'), { statusCode: 401 }))).toBe(
      true,
    );
    expect(isPermanentTtsFailure(Object.assign(new Error('nope'), { httpStatus: 402 }))).toBe(
      true,
    );
    expect(isPermanentTtsFailure(Object.assign(new Error('nope'), { status: 403 }))).toBe(true);
  });

  it('does not treat rate limits or timeouts as permanent', () => {
    expect(isPermanentTtsFailure(Object.assign(new Error('slow down'), { statusCode: 429 }))).toBe(
      false,
    );
    expect(isPermanentTtsFailure(new Error('outline did not finish within 300 s'))).toBe(false);
    expect(isPermanentTtsFailure(new Error('upstream 503'))).toBe(false);
  });
});
