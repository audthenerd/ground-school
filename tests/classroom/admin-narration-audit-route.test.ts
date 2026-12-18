import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  isAdmin: vi.fn(),
  getCandidate: vi.fn(),
  audit: vi.fn(),
}));

vi.mock('@/lib/config/feature-flags', () => ({ isServerPersistenceConfigured: () => true }));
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
vi.mock('@/lib/persistence/curriculum', () => ({ getCurriculumCandidate: mocks.getCandidate }));
vi.mock('@/lib/server/admin/narration-audit', () => ({
  auditStoredClassroomNarration: mocks.audit,
}));
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));

import { GET } from '@/app/api/admin/curriculum/rsaf-commands/candidates/[id]/narration/route';
import { auditNarration } from '@/lib/ground-school/narration-audit';

const get = (id: string) =>
  GET(
    new NextRequest(
      `http://localhost/api/admin/curriculum/rsaf-commands/candidates/${id}/narration`,
    ),
    { params: Promise.resolve({ id }) },
  );

describe('admin narration audit route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.isAdmin.mockReturnValue(true);
    mocks.getCandidate.mockResolvedValue({ id: 'c1', stageId: 'stage-1' });
  });

  it('rejects a non-admin before reading anything', async () => {
    mocks.isAdmin.mockReturnValue(false);
    expect((await get('c1')).status).toBe(403);
    expect(mocks.getCandidate).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it('answers 404 for an unknown candidate or a missing classroom', async () => {
    mocks.getCandidate.mockResolvedValueOnce(null);
    expect((await get('nope')).status).toBe(404);
    mocks.audit.mockResolvedValueOnce(null);
    expect((await get('c1')).status).toBe(404);
  });

  it('returns the audit and the admin warning', async () => {
    mocks.audit.mockResolvedValue(
      await auditNarration('stage-1', [
        { id: 'a', order: 0, actions: [{ type: 'speech', text: 'Hi', audioId: 'clip' }] },
        { id: 'b', order: 1, actions: [{ type: 'speech', text: 'Bye' }] },
      ]),
    );
    const response = await get('c1');
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.audit).toMatchObject({ narrationLines: 2, voicedLines: 1, silentSlides: [2] });
    expect(body.warning).toMatch(/^Slide 2: 1 of 2 narration lines have no audio/);
    expect(body.summary).toBe('No audio on slide 2 (1 of 2 lines)');
    expect(body.voicesSummary).toBeNull();
    expect(mocks.audit).toHaveBeenCalledWith({ ownerId: 'google:admin' }, 'stage-1');
  });
});
