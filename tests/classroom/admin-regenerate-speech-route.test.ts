import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  isAdmin: vi.fn(),
  regenerateStageSpeech: vi.fn(),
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
vi.mock('@/lib/ground-school/regenerate-stage-speech', () => ({
  CurriculumRegenerateSpeechError: class CurriculumRegenerateSpeechError extends Error {
    code: string;
    constructor(code: string, message: string) {
      super(message);
      this.code = code;
      this.name = 'CurriculumRegenerateSpeechError';
    }
  },
  regenerateStageSpeech: mocks.regenerateStageSpeech,
}));
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }),
}));

import { POST } from '@/app/api/admin/curriculum/rsaf-commands/regenerate-speech/route';
import { CurriculumRegenerateSpeechError } from '@/lib/ground-school/regenerate-stage-speech';

function post(body: unknown) {
  return new NextRequest('http://localhost/api/admin/curriculum/rsaf-commands/regenerate-speech', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('admin regenerate-speech route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.isAdmin.mockReturnValue(true);
  });

  it('rejects a non-admin', async () => {
    mocks.isAdmin.mockReturnValue(false);
    expect((await POST(post({ candidateId: 'c1' }))).status).toBe(403);
    expect(mocks.regenerateStageSpeech).not.toHaveBeenCalled();
  });

  it('requires candidateId', async () => {
    const response = await POST(post({}));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'missing_candidate_id' });
    expect(mocks.regenerateStageSpeech).not.toHaveBeenCalled();
  });

  it('returns the regenerate summary for an admin', async () => {
    mocks.regenerateStageSpeech.mockResolvedValue({
      stageId: 'stage-1',
      pages: 2,
      generated: 3,
      skipped: 0,
      failed: 0,
      failures: [],
      available: true,
    });
    const response = await POST(post({ candidateId: 'c1' }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ stageId: 'stage-1', generated: 3 });
    expect(mocks.regenerateStageSpeech).toHaveBeenCalledWith(
      expect.objectContaining({ candidateId: 'c1' }),
    );
  });

  it('maps tts_unavailable to 503', async () => {
    mocks.regenerateStageSpeech.mockRejectedValue(
      new CurriculumRegenerateSpeechError('tts_unavailable', 'No TTS'),
    );
    const response = await POST(post({ candidateId: 'c1' }));
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ error: 'tts_unavailable' });
  });
});
