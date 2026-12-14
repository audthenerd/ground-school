import { beforeEach, describe, expect, it, vi } from 'vitest';

const listClassroomLearnerProfiles = vi.fn();
const insertClassroomEmailNotification = vi.fn();
const sendMail = vi.fn();
const isEmailConfigured = vi.fn();

vi.mock('@/lib/persistence/classroom-learner-profiles', () => ({
  listClassroomLearnerProfiles: (...args: unknown[]) => listClassroomLearnerProfiles(...args),
}));
vi.mock('@/lib/persistence/classroom-email-notifications', () => ({
  insertClassroomEmailNotification: (...args: unknown[]) =>
    insertClassroomEmailNotification(...args),
}));
vi.mock('@/lib/server/email/mailer', () => ({
  isEmailConfigured: () => isEmailConfigured(),
  sendMail: (...args: unknown[]) => sendMail(...args),
}));

import { sendQuizReminder } from '@/lib/server/email/send-quiz-reminder';

const input = {
  ownerId: 'google:1',
  stageId: 'stage-1',
  triggeredBy: 'google:admin',
  reminderType: 'incomplete' as const,
  remainingQuizTitles: ['Safety Quiz'],
};

beforeEach(() => {
  vi.clearAllMocks();
  isEmailConfigured.mockReturnValue(true);
  listClassroomLearnerProfiles.mockResolvedValue([
    { ownerId: 'google:1', email: 'ada@gmail.com', name: 'Ada' },
  ]);
  insertClassroomEmailNotification.mockResolvedValue({});
  sendMail.mockResolvedValue(true);
});

describe('sendQuizReminder', () => {
  it('sends to the stored profile email and logs the send', async () => {
    await expect(sendQuizReminder(input)).resolves.toEqual({
      ownerId: 'google:1',
      status: 'sent',
    });
    expect(sendMail).toHaveBeenCalledTimes(1);
    const message = sendMail.mock.calls[0]![0] as { to: string; subject: string };
    expect(message.to).toBe('ada@gmail.com');
    expect(message.subject).toContain('Safety Quiz');
    expect(insertClassroomEmailNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'quiz_reminder_incomplete',
        status: 'sent',
        ownerId: 'google:1',
      }),
    );
  });

  it('skips learners without a stored email', async () => {
    listClassroomLearnerProfiles.mockResolvedValue([
      { ownerId: 'google:1', email: null, name: 'Ada' },
    ]);
    await expect(sendQuizReminder(input)).resolves.toMatchObject({
      status: 'skipped',
      reason: 'no_email',
    });
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('skips when email is not configured', async () => {
    isEmailConfigured.mockReturnValue(false);
    await expect(sendQuizReminder(input)).resolves.toMatchObject({
      status: 'skipped',
      reason: 'smtp_unconfigured',
    });
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('logs a failure when SMTP throws', async () => {
    sendMail.mockRejectedValue(new Error('smtp down'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await expect(sendQuizReminder(input)).resolves.toMatchObject({
      status: 'failed',
      reason: 'smtp down',
    });
    expect(insertClassroomEmailNotification).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'failed', error: 'smtp down' }),
    );
    warn.mockRestore();
  });
});
