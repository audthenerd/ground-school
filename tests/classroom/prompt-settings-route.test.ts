import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  isAdmin: vi.fn(),
  getSettings: vi.fn(),
  setSetting: vi.fn(),
  resetSetting: vi.fn(),
  refreshCache: vi.fn(),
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
vi.mock('@/lib/server/prompt-settings', async () => {
  const actual = await vi.importActual<typeof import('@/lib/server/prompt-settings')>(
    '@/lib/server/prompt-settings',
  );
  return {
    ...actual,
    getPromptSettings: mocks.getSettings,
    setPromptSetting: mocks.setSetting,
    resetPromptSetting: mocks.resetSetting,
    refreshGenerationSystemPromptCache: mocks.refreshCache,
  };
});

import { GET, PUT } from '@/app/api/admin/prompt-settings/route';
import { buildSortieRequirement } from '@/lib/ground-school/sortie-briefing';

function put(body: unknown) {
  return new NextRequest('http://localhost/api/admin/prompt-settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('admin prompt settings', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.isAdmin.mockReturnValue(true);
    mocks.getSettings.mockResolvedValue({
      brief: { id: 'generation-system-brief', text: 'brief', source: 'fallback' },
      requirements: {
        L1: { id: 'sortie-requirement:L1', text: 'l1', source: 'fallback' },
        L2: { id: 'sortie-requirement:L2', text: 'l2', source: 'fallback' },
        L3: { id: 'sortie-requirement:L3', text: 'l3', source: 'fallback' },
      },
    });
    mocks.setSetting.mockResolvedValue({
      id: 'generation-system-brief',
      text: 'Updated brief',
      source: 'admin',
    });
    mocks.resetSetting.mockResolvedValue({
      id: 'generation-system-brief',
      text: 'brief',
      source: 'fallback',
    });
    mocks.refreshCache.mockResolvedValue(undefined);
  });

  it('returns the current prompt defaults to an admin', async () => {
    const response = await GET(new NextRequest('http://localhost/api/admin/prompt-settings'));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      brief: { source: 'fallback' },
    });
  });

  it('saves a valid brief and refreshes the cache', async () => {
    const response = await PUT(put({ promptId: 'generation-system-brief', text: 'Updated brief' }));
    expect(response.status).toBe(200);
    expect(mocks.setSetting).toHaveBeenCalledWith(
      'generation-system-brief',
      'Updated brief',
      'google:admin',
    );
    expect(mocks.refreshCache).toHaveBeenCalled();
  });

  it('rejects a non-admin and an invalid sortie requirement', async () => {
    mocks.isAdmin.mockReturnValueOnce(false);
    expect((await PUT(put({ promptId: 'generation-system-brief', text: 'Updated' }))).status).toBe(
      403,
    );

    expect(
      (
        await PUT(
          put({
            promptId: 'sortie-requirement:L1',
            text: 'Teach RSAF Commands without the required marker',
          }),
        )
      ).status,
    ).toBe(400);

    const saved = await PUT(
      put({
        promptId: 'sortie-requirement:L1',
        text: buildSortieRequirement('L1'),
      }),
    );
    expect(saved.status).toBe(200);
    expect(mocks.setSetting).toHaveBeenCalled();
  });

  it('resets a prompt to the built-in default', async () => {
    const response = await PUT(put({ promptId: 'generation-system-brief', reset: true }));
    expect(response.status).toBe(200);
    expect(mocks.resetSetting).toHaveBeenCalledWith('generation-system-brief');
    expect(mocks.refreshCache).toHaveBeenCalled();
  });
});
