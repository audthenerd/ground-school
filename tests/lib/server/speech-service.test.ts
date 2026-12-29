import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), isAdmin: vi.fn(), slot: vi.fn() }));

vi.mock('@/lib/server/proxy-fetch', () => ({ proxyFetch: mocks.fetch }));
vi.mock('@/lib/server/model-config/media', () => ({ resolveMediaSlot: mocks.slot }));
vi.mock('@/lib/config/feature-flags', () => ({ isServerPersistenceConfigured: () => true }));
vi.mock('@/lib/server/identity/with-owner', () => ({
  withRequestOwner: (
    _request: unknown,
    handler: (owner: { ownerId: string }, headers: Headers) => unknown,
  ) => handler({ ownerId: 'google:someone' }, new Headers()),
}));
vi.mock('@/lib/server/identity/require-admin', () => ({
  isAdminPrincipal: mocks.isAdmin,
  adminForbiddenResponse: () => new Response(null, { status: 403 }),
}));

import { DELETE, GET, POST } from '@/app/api/admin/speech-service/route';
import {
  ensureSpeechServiceForNarration,
  getSpeechServiceStatus,
  startSpeechService,
  stopSpeechService,
} from '@/lib/server/speech-service';

const LOCAL = 'http://127.0.0.1:13305';
let folder: string;
let ran: string;

/** A start script that records its arguments and environment, then stays up. */
function script(body = 'sleep 2'): string {
  const path = join(folder, 'start.sh');
  writeFileSync(path, `#!/bin/sh\necho "args:$#" >> "${ran}"\nenv >> "${ran}"\n${body}\n`);
  chmodSync(path, 0o755);
  return path;
}

const output = () => {
  try {
    return readFileSync(ran, 'utf8');
  } catch {
    return '';
  }
};
const health = (body: unknown) => mocks.fetch.mockImplementation(async () => Response.json(body));
const nothingAnswers = () => mocks.fetch.mockRejectedValue(new Error('ECONNREFUSED'));
const request = (method: string) =>
  new NextRequest('http://localhost/api/admin/speech-service', { method });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.isAdmin.mockReturnValue(true);
  delete (globalThis as { __speechServiceLaunch?: unknown }).__speechServiceLaunch;
  folder = mkdtempSync(join(tmpdir(), 'speech-service-'));
  ran = join(folder, 'ran.txt');
  vi.stubEnv('SPEECH_SERVICE_URL', LOCAL);
  vi.stubEnv('SPEECH_SERVICE_START_SCRIPT', '');
});
afterEach(() => vi.unstubAllEnvs());

describe('speech service status', () => {
  it('is unconfigured without an address', async () => {
    vi.stubEnv('SPEECH_SERVICE_URL', '');
    expect(await getSpeechServiceStatus()).toEqual({ state: 'unconfigured', canStart: false });
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it.each([
    [{ ready: true }, { state: 'running', canStart: false, canStop: true }],
    [{}, { state: 'running', canStart: false }],
    [
      { ready: false, loading: true },
      { state: 'starting', canStart: false },
    ],
    [{ ready: false }, { state: 'stopped', canStart: true }],
    [
      { ready: false, error: 'no model' },
      { state: 'failed', canStart: true },
    ],
  ])('reads health %j', async (body, expected) => {
    health(body);
    expect(await getSpeechServiceStatus()).toEqual(expected);
  });

  it('cannot start a service that does not answer when there is no script', async () => {
    nothingAnswers();
    expect(await getSpeechServiceStatus()).toEqual({ state: 'stopped', canStart: false });
  });

  it('never runs a script for a service on another machine', async () => {
    nothingAnswers();
    vi.stubEnv('SPEECH_SERVICE_URL', 'http://speech-service:13305');
    vi.stubEnv('SPEECH_SERVICE_START_SCRIPT', script());
    expect(await startSpeechService()).toEqual({ state: 'stopped', canStart: false });
    expect(output()).toBe('');
  });
});

describe('starting the speech service', () => {
  it('asks a running service to load its model', async () => {
    health({ ready: false });
    vi.stubEnv('SPEECH_SERVICE_START_SCRIPT', script());
    expect(await startSpeechService()).toEqual({ state: 'starting', canStart: false });
    expect(mocks.fetch).toHaveBeenLastCalledWith(
      `${LOCAL}/start`,
      expect.objectContaining({ method: 'POST' }),
    );
    expect(output()).toBe('');
  });

  it('runs the script once, without arguments or app secrets', async () => {
    nothingAnswers();
    vi.stubEnv('SPEECH_SERVICE_START_SCRIPT', script());
    vi.stubEnv('AUTH_SESSION_SECRET', 'do-not-leak');
    await Promise.all([startSpeechService(), startSpeechService()]);
    await vi.waitFor(() => expect(output()).toContain('PATH='));
    expect(output().match(/args:/g)).toHaveLength(1);
    expect(output()).toContain('args:0');
    expect(output()).not.toContain('do-not-leak');
    expect(await getSpeechServiceStatus()).toEqual({ state: 'starting', canStart: false });
  });

  it('reports a script that exits, and allows another try', async () => {
    nothingAnswers();
    vi.stubEnv('SPEECH_SERVICE_START_SCRIPT', script('exit 1'));
    await startSpeechService();
    await vi.waitFor(async () =>
      expect(await getSpeechServiceStatus()).toEqual({ state: 'failed', canStart: true }),
    );
  });

  it('reports a script that does not exist', async () => {
    nothingAnswers();
    vi.stubEnv('SPEECH_SERVICE_START_SCRIPT', join(folder, 'missing.sh'));
    await startSpeechService();
    await vi.waitFor(async () =>
      expect(await getSpeechServiceStatus()).toEqual({ state: 'failed', canStart: true }),
    );
  });
});

describe('stopping the speech service', () => {
  const stopCalls = () => mocks.fetch.mock.calls.filter(([url]) => url === `${LOCAL}/stop`);

  it('unloads the voice and reports it as stopped', async () => {
    mocks.fetch.mockImplementation(async () =>
      Response.json({ ready: stopCalls().length === 0, loading: false }),
    );
    expect(await stopSpeechService()).toEqual({ state: 'stopped', canStart: true });
    expect(stopCalls()).toEqual([[`${LOCAL}/stop`, expect.objectContaining({ method: 'POST' })]]);
  });

  it.each([[{}], [{ ready: false }], [{ ready: false, loading: true }]])(
    'does not ask a service that reports %j',
    async (body) => {
      health(body);
      expect((await stopSpeechService()).canStop).toBeUndefined();
      expect(stopCalls()).toHaveLength(0);
    },
  );

  it('still reports the voice as on when the service refuses', async () => {
    mocks.fetch.mockImplementation(async (url: string) =>
      url.endsWith('/stop') ? new Response(null, { status: 404 }) : Response.json({ ready: true }),
    );
    expect(await stopSpeechService()).toEqual({
      state: 'running',
      canStart: false,
      canStop: true,
    });
  });
});

describe('starting it for a lesson', () => {
  const started = () => mocks.fetch.mock.calls.some(([url]) => url === `${LOCAL}/start`);

  it('starts the voice and waits until it can speak', async () => {
    mocks.slot.mockResolvedValue({ baseUrl: 'http://localhost:13305/v1' });
    let checks = 0;
    mocks.fetch.mockImplementation(async (url: string) =>
      Response.json(url.endsWith('/health') ? { ready: started() && ++checks > 1 } : {}),
    );
    await ensureSpeechServiceForNarration('google:admin');
    expect(started()).toBe(true);
    expect((await getSpeechServiceStatus()).state).toBe('running');
  });

  it('leaves it alone when lessons use another voice', async () => {
    health({ ready: false });
    mocks.slot.mockResolvedValue({ baseUrl: 'https://voice.example.com/v1' });
    await ensureSpeechServiceForNarration('google:admin');
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it('never fails the lesson', async () => {
    mocks.slot.mockRejectedValue(new Error('the tts slot is off'));
    await expect(ensureSpeechServiceForNarration('google:admin')).resolves.toBeUndefined();
    nothingAnswers();
    mocks.slot.mockResolvedValue({ baseUrl: `${LOCAL}/v1` });
    vi.stubEnv('SPEECH_SERVICE_START_SCRIPT', script('exit 1'));
    await expect(ensureSpeechServiceForNarration('google:admin')).resolves.toBeUndefined();
  });
});

describe('/api/admin/speech-service', () => {
  it('refuses anyone who is not an admin, and starts nothing', async () => {
    mocks.isAdmin.mockReturnValue(false);
    nothingAnswers();
    vi.stubEnv('SPEECH_SERVICE_START_SCRIPT', script());
    expect((await GET(request('GET'))).status).toBe(403);
    expect((await POST(request('POST'))).status).toBe(403);
    expect((await DELETE(request('DELETE'))).status).toBe(403);
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(output()).toBe('');
  });

  it('starts it for an admin', async () => {
    health({ ready: false });
    const response = await POST(request('POST'));
    expect(await response.json()).toEqual({ state: 'starting', canStart: false });
  });
});
