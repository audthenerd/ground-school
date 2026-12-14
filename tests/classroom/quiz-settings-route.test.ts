import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  isAdmin: vi.fn(),
  getSettings: vi.fn(),
  setPass: vi.fn(),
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
vi.mock('@/lib/server/quiz-pass-settings', () => ({
  getQuizPassSettings: mocks.getSettings,
  setQuizPassPercent: mocks.setPass,
}));

import { GET, PUT } from '@/app/api/admin/quiz-settings/route';

function put(body: unknown) {
  return new NextRequest('http://localhost/api/admin/quiz-settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('admin quiz settings', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.isAdmin.mockReturnValue(true);
    mocks.getSettings.mockResolvedValue({ passPercent: 80, source: 'fallback' });
    mocks.setPass.mockResolvedValue(undefined);
  });

  it('returns the current pass mark to an admin', async () => {
    const response = await GET(new NextRequest('http://localhost/api/admin/quiz-settings'));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ passPercent: 80, source: 'fallback' });
  });

  it('saves a valid pass mark', async () => {
    const response = await PUT(put({ passPercent: 70 }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ passPercent: 70, source: 'admin' });
    expect(mocks.setPass).toHaveBeenCalledWith(70, 'google:admin');
  });

  it('rejects a non-admin and an out-of-range mark', async () => {
    mocks.isAdmin.mockReturnValueOnce(false);
    expect((await PUT(put({ passPercent: 70 }))).status).toBe(403);
    expect((await PUT(put({ passPercent: 140 }))).status).toBe(400);
    expect(mocks.setPass).not.toHaveBeenCalled();
  });
});
