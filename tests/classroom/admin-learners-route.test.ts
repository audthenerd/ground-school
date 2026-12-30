import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  isAdmin: vi.fn(),
  getRelease: vi.fn(),
  loadScenes: vi.fn(),
  visitSummaries: vi.fn(),
  scoreSummaries: vi.fn(),
  promptSummaries: vi.fn(),
  sceneVisits: vi.fn(),
  quizResults: vi.fn(),
  profiles: vi.fn(),
  emailSummaries: vi.fn(),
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
vi.mock('@/lib/persistence/curriculum', () => ({
  CURRICULUM_SLOT_RSAF_COMMANDS: 'rsaf-commands',
  getCurriculumRelease: mocks.getRelease,
}));
vi.mock('@/lib/server/admin/release-scenes', () => ({
  loadReleaseScenes: mocks.loadScenes,
}));
vi.mock('@/lib/persistence/classroom-scene-visits', () => ({
  summarizeClassroomSceneVisits: mocks.visitSummaries,
  summarizeClassroomSceneVisitsByScene: mocks.sceneVisits,
  listClassroomSceneVisits: vi.fn(),
}));
vi.mock('@/lib/persistence/classroom-quiz-scores', () => ({
  summarizeClassroomQuizScores: mocks.scoreSummaries,
  listClassroomQuizSceneResults: mocks.quizResults,
  listClassroomQuizScores: vi.fn(),
}));
vi.mock('@/lib/persistence/classroom-prompts', () => ({
  summarizeClassroomPrompts: mocks.promptSummaries,
  listClassroomPrompts: vi.fn(),
}));
vi.mock('@/lib/persistence/classroom-learner-profiles', () => ({
  listClassroomLearnerProfiles: mocks.profiles,
}));
vi.mock('@/lib/persistence/classroom-email-notifications', () => ({
  summarizeClassroomLearnerEmails: mocks.emailSummaries,
  listClassroomEmailNotifications: vi.fn(),
  listLatestQuizResultNotifications: vi.fn(),
}));
vi.mock('@/lib/persistence/classroom-probe-results', () => ({
  listClassroomProbeResultsForLearner: vi.fn(),
}));
vi.mock('@/lib/server/email/mailer', () => ({
  isEmailConfigured: mocks.emailConfigured,
}));
vi.mock('@/lib/server/identity/admin-emails', () => ({
  isAdminEmail: () => false,
}));

import { GET } from '@/app/api/admin/learners/route';

describe('admin learners list', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.isAdmin.mockReturnValue(true);
    mocks.emailConfigured.mockReturnValue(true);
    mocks.getRelease.mockResolvedValue({ stageId: 'stage-1' });
    mocks.loadScenes.mockResolvedValue([{ id: 'quiz-1', type: 'quiz', title: 'Safety Quiz' }]);
    mocks.visitSummaries.mockResolvedValue([
      {
        ownerId: 'google:learner',
        visitCount: 1,
        totalDwellMs: 1000,
        lastEnteredAt: new Date('2026-01-01T10:00:00Z'),
      },
    ]);
    mocks.scoreSummaries.mockResolvedValue([]);
    mocks.promptSummaries.mockResolvedValue([]);
    mocks.sceneVisits.mockResolvedValue([]);
    mocks.quizResults.mockResolvedValue([]);
    mocks.profiles.mockResolvedValue([
      { ownerId: 'google:learner', name: 'Ada', email: 'ada@gmail.com' },
    ]);
    mocks.emailSummaries.mockResolvedValue(
      new Map([
        [
          'google:learner',
          {
            reminderLastSentAt: '2026-01-02T10:00:00.000Z',
            reminderLastStatus: 'sent',
            reminderLastKind: 'quiz_reminder_incomplete',
            resultEmailsSent: 0,
            resultEmailsPending: 1,
          },
        ],
      ]),
    );
  });

  it('includes reminder and result email status on each learner', async () => {
    const response = await GET(new NextRequest('http://localhost/api/admin/learners'));
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      emailConfigured: boolean;
      learners: Array<{
        ownerId: string;
        reminderLastSentAt: string | null;
        reminderLastStatus: string | null;
        resultEmailsPending: number;
      }>;
    };
    expect(body.emailConfigured).toBe(true);
    expect(body.learners[0]).toMatchObject({
      ownerId: 'google:learner',
      reminderLastSentAt: '2026-01-02T10:00:00.000Z',
      reminderLastStatus: 'sent',
      reminderLastKind: 'quiz_reminder_incomplete',
      resultEmailsPending: 1,
    });
  });

  it.each([
    ['', 'L1'],
    ['?level=L2', 'L2'],
    ['?level=L3', 'L3'],
    ['?level=nope', 'L1'],
  ])('reads only the live classroom of the level asked for (%j)', async (query, level) => {
    mocks.getRelease.mockImplementation(async (_slot: string, asked: string) => ({
      stageId: `stage-${asked}`,
    }));
    const response = await GET(new NextRequest(`http://localhost/api/admin/learners${query}`));
    const stageId = `stage-${level}`;
    expect(await response.json()).toMatchObject({ stageId, level });
    expect(mocks.visitSummaries).toHaveBeenCalledWith({ stageId });
    expect(mocks.scoreSummaries).toHaveBeenCalledWith({ stageId });
    expect(mocks.promptSummaries).toHaveBeenCalledWith({ stageIds: [stageId] });
  });

  it('answers an empty list for a level with no live classroom', async () => {
    mocks.getRelease.mockResolvedValue(null);
    const response = await GET(new NextRequest('http://localhost/api/admin/learners?level=L3'));
    expect(await response.json()).toMatchObject({ stageId: null, level: 'L3', learners: [] });
  });
});
