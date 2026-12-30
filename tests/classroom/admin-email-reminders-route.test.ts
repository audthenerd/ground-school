import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  isAdmin: vi.fn(),
  loadRoster: vi.fn(),
  sendReminder: vi.fn(),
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
vi.mock('@/lib/server/admin/learner-roster', () => ({
  loadAdminLearnerRoster: mocks.loadRoster,
}));
vi.mock('@/lib/server/email/send-quiz-reminder', () => ({
  sendQuizReminder: mocks.sendReminder,
}));
vi.mock('@/lib/server/email/mailer', () => ({
  isEmailConfigured: mocks.emailConfigured,
}));

import { POST } from '@/app/api/admin/emails/reminders/route';

function post(body: unknown) {
  return new NextRequest('http://localhost/api/admin/emails/reminders', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('admin quiz reminder emails', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.isAdmin.mockReturnValue(true);
    mocks.emailConfigured.mockReturnValue(true);
    mocks.loadRoster.mockResolvedValue({
      stageId: 'stage-1',
      learners: [
        {
          ownerId: 'google:learner',
          name: 'Ada',
          email: 'ada@gmail.com',
          isAdmin: false,
          quizzesCompleted: 0,
          quizzesTotal: 1,
          remainingQuizTitles: ['Safety Quiz'],
        },
        {
          ownerId: 'google:admin-learner',
          name: 'Admin',
          email: 'admin@gmail.com',
          isAdmin: true,
          quizzesCompleted: 0,
          quizzesTotal: 1,
          remainingQuizTitles: ['Safety Quiz'],
        },
        {
          ownerId: 'google:done',
          name: 'Done',
          email: 'done@gmail.com',
          isAdmin: false,
          quizzesCompleted: 1,
          quizzesTotal: 1,
          remainingQuizTitles: [],
        },
      ],
    });
    mocks.sendReminder.mockImplementation(async (input: { ownerId: string }) => ({
      ownerId: input.ownerId,
      status: 'sent',
    }));
  });

  it('sends bulk reminders only to incomplete non-admin learners', async () => {
    const response = await POST(post({ audience: 'incomplete' }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ sent: 1, skipped: 0, failed: 0 });
    expect(mocks.sendReminder).toHaveBeenCalledTimes(1);
    expect(mocks.sendReminder).toHaveBeenCalledWith(
      expect.objectContaining({ ownerId: 'google:learner', reminderType: 'incomplete' }),
    );
  });

  it('sends to a selected learner even if they already finished', async () => {
    const response = await POST(post({ ownerIds: ['google:done'] }));
    expect(response.status).toBe(200);
    expect(mocks.sendReminder).toHaveBeenCalledWith(
      expect.objectContaining({ ownerId: 'google:done', reminderType: 'individual' }),
    );
  });

  it('uses the roster of the level asked for, L1 by default', async () => {
    await POST(post({ audience: 'incomplete', level: 'L2' }));
    expect(mocks.loadRoster).toHaveBeenLastCalledWith(expect.anything(), 'L2');
    await POST(post({ audience: 'incomplete' }));
    expect(mocks.loadRoster).toHaveBeenLastCalledWith(expect.anything(), 'L1');
  });

  it('refuses an unknown level instead of emailing another one', async () => {
    const response = await POST(post({ audience: 'incomplete', level: 'L9' }));
    expect(response.status).toBe(400);
    expect(mocks.sendReminder).not.toHaveBeenCalled();
  });

  it('rejects a non-admin', async () => {
    mocks.isAdmin.mockReturnValueOnce(false);
    expect((await POST(post({ audience: 'incomplete' }))).status).toBe(403);
    expect(mocks.sendReminder).not.toHaveBeenCalled();
  });
});
