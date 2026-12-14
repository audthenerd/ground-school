import { describe, expect, it } from 'vitest';

import { quizResultEmailStatus } from '@/lib/admin/learner-timeline';

describe('quizResultEmailStatus', () => {
  it('treats a sent log as sent', () => {
    expect(quizResultEmailStatus({ emailSentAt: null, latestStatus: 'sent' })).toBe('sent');
  });

  it('falls back to the claim timestamp for scores from before the log', () => {
    expect(
      quizResultEmailStatus({ emailSentAt: new Date('2026-01-01T00:00:00Z'), latestStatus: null }),
    ).toBe('sent');
  });

  it('is pending when nothing has been sent', () => {
    expect(quizResultEmailStatus({ emailSentAt: null, latestStatus: null })).toBe('pending');
    expect(quizResultEmailStatus({ emailSentAt: null, latestStatus: 'failed' })).toBe('failed');
  });
});
