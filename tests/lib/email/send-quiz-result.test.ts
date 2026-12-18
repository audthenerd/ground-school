import { beforeEach, describe, expect, it, vi } from 'vitest';

const claimQuizScoreEmail = vi.fn();
const releaseQuizScoreEmailClaim = vi.fn();
const sendMail = vi.fn();
const isEmailConfigured = vi.fn();
const readGoogleSession = vi.fn();
const getQuizPassPercent = vi.fn();
const insertClassroomEmailNotification = vi.fn();

vi.mock('@/lib/persistence/classroom-quiz-scores', () => ({
  claimQuizScoreEmail: (...args: unknown[]) => claimQuizScoreEmail(...args),
  releaseQuizScoreEmailClaim: (...args: unknown[]) => releaseQuizScoreEmailClaim(...args),
  getClassroomQuizScore: vi.fn(),
}));
vi.mock('@/lib/persistence/classroom-email-notifications', () => ({
  insertClassroomEmailNotification: (...args: unknown[]) =>
    insertClassroomEmailNotification(...args),
}));
vi.mock('@/lib/persistence/classroom-learner-profiles', () => ({
  listClassroomLearnerProfiles: vi.fn(),
}));
vi.mock('@/lib/server/email/mailer', () => ({
  isEmailConfigured: () => isEmailConfigured(),
  sendMail: (...args: unknown[]) => sendMail(...args),
}));
vi.mock('@/lib/server/identity/host/google-session', () => ({
  readGoogleSession: (...args: unknown[]) => readGoogleSession(...args),
}));
vi.mock('@/lib/server/admin/release-scenes', () => ({
  loadReleaseScenes: async () => [{ id: 'quiz-1', type: 'quiz', title: 'Safety Quiz' }],
}));
vi.mock('@/lib/server/quiz-pass-settings', () => ({
  getQuizPassPercent: () => getQuizPassPercent(),
}));

import { sendQuizResultEmail } from '@/lib/server/email/send-quiz-result';
import type { OwnerPrincipal } from '@/lib/server/identity/types';

const input = {
  headers: new Headers(),
  principal: { ownerId: 'google:1' } as OwnerPrincipal,
  scoreId: 'score-1',
  stageId: 'stage-1',
  sceneId: 'quiz-1',
  earned: 9,
  total: 10,
};

beforeEach(() => {
  vi.clearAllMocks();
  isEmailConfigured.mockReturnValue(true);
  readGoogleSession.mockReturnValue({ email: 'ada@gmail.com', name: 'Ada L', givenName: 'Ada' });
  claimQuizScoreEmail.mockResolvedValue(true);
  releaseQuizScoreEmailClaim.mockResolvedValue(undefined);
  sendMail.mockResolvedValue(true);
  getQuizPassPercent.mockResolvedValue(80);
  insertClassroomEmailNotification.mockResolvedValue({});
});

describe('sendQuizResultEmail', () => {
  it('sends one email to the session address', async () => {
    await expect(sendQuizResultEmail(input)).resolves.toBe(true);
    expect(sendMail).toHaveBeenCalledTimes(1);
    const message = sendMail.mock.calls[0]![0] as { to: string; subject: string };
    expect(message.to).toBe('ada@gmail.com');
    expect(message.subject).toContain('Safety Quiz');
    expect(insertClassroomEmailNotification).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'quiz_result', status: 'sent', scoreId: 'score-1' }),
    );
  });

  it('does not send when the score email was already claimed', async () => {
    claimQuizScoreEmail.mockResolvedValue(false);
    await expect(sendQuizResultEmail(input)).resolves.toBe(false);
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('skips when email is not configured', async () => {
    isEmailConfigured.mockReturnValue(false);
    await expect(sendQuizResultEmail(input)).resolves.toBe(false);
    expect(claimQuizScoreEmail).not.toHaveBeenCalled();
  });

  it('skips learners without a Google session', async () => {
    readGoogleSession.mockReturnValue(undefined);
    await expect(sendQuizResultEmail(input)).resolves.toBe(false);
    expect(claimQuizScoreEmail).not.toHaveBeenCalled();
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('releases the claim and does not throw when sending fails', async () => {
    sendMail.mockRejectedValue(new Error('smtp down'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await expect(sendQuizResultEmail(input)).resolves.toBe(false);
    expect(releaseQuizScoreEmailClaim).toHaveBeenCalledWith('score-1');
    warn.mockRestore();
  });
});
