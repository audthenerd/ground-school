import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  isAdmin: vi.fn(),
  getScore: vi.fn(),
  latest: vi.fn(),
  resend: vi.fn(),
  emailConfigured: vi.fn(),
}));

vi.mock('@/lib/config/feature-flags', () => ({
  isServerPersistenceConfigured: () => true,
}));
vi.mock('@/lib/server/identity/with-owner', () => ({
  withRequestOwner: (
    _request: unknown,
    handler: (owner: { ownerId: string }, headers: Headers) => unknown,
  ) => handler({ ownerId: 'google:admin' }, new Headers()),
}));
vi.mock('@/lib/server/identity/require-admin', () => ({
  isAdminPrincipal: mocks.isAdmin,
  adminForbiddenResponse: (headers: Headers) => new Response(null, { status: 403, headers }),
}));
vi.mock('@/lib/persistence/classroom-quiz-scores', () => ({
  getClassroomQuizScore: mocks.getScore,
}));
vi.mock('@/lib/persistence/classroom-email-notifications', () => ({
  listLatestQuizResultNotifications: mocks.latest,
}));
vi.mock('@/lib/server/email/send-quiz-result', () => ({
  resendQuizResultEmail: mocks.resend,
}));
vi.mock('@/lib/server/email/mailer', () => ({
  isEmailConfigured: mocks.emailConfigured,
}));

import { POST } from '@/app/api/admin/emails/quiz-results/route';

function post(body: unknown) {
  return new NextRequest('http://localhost/api/admin/emails/quiz-results', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('admin quiz result resend', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.isAdmin.mockReturnValue(true);
    mocks.emailConfigured.mockReturnValue(true);
    mocks.getScore.mockResolvedValue({
      id: 'score-1',
      stageId: 'stage-1',
      ownerId: 'google:learner',
    });
    mocks.latest.mockResolvedValue([{ scoreId: 'score-1', status: 'failed' }]);
    mocks.resend.mockResolvedValue({ status: 'sent' });
  });

  it('resends an unsent result email', async () => {
    const response = await POST(post({ scoreId: 'score-1' }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ sent: 1 });
    expect(mocks.resend).toHaveBeenCalledWith(
      expect.objectContaining({ scoreId: 'score-1', latestStatus: 'failed' }),
    );
  });

  it('rejects a non-admin', async () => {
    mocks.isAdmin.mockReturnValueOnce(false);
    expect((await POST(post({ scoreId: 'score-1' }))).status).toBe(403);
    expect(mocks.resend).not.toHaveBeenCalled();
  });
});
