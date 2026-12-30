import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { PGlite } from '@electric-sql/pglite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { SharedModelConfigView } from '@/lib/model-settings/managed';

class PGlitePool {
  constructor(readonly db: PGlite) {}
  query(text: string, params?: unknown[]) {
    return this.db.query(text, params);
  }
  async connect() {
    return {
      query: (text: string, params?: unknown[]) => this.db.query(text, params),
      release() {},
    };
  }
}

const SESSION_SECRET = 'managed-config-session-secret-0123456789';
const MASTER = 'managed-config-master-key-0123456789abcdef';
const SHARED_KEY = 'sk-shared-operator-key-1111';
const PERSONAL_KEY = 'sk-personal-student-key-2222';

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

describe('app-managed model configuration', () => {
  let db: PGlite;
  let pool: PGlitePool;
  let dir: string;

  beforeEach(async () => {
    vi.resetModules();
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'managed-config-'));
    const file = path.join(dir, 'openmaic.yml');
    fs.writeFileSync(
      file,
      `providers:
  shared:
    preset: deepseek
    apiKey: ${SHARED_KEY}
  kokoro:
    preset: lemonade-tts
    baseUrl: http://127.0.0.1:13305/v1
slots:
  llm: shared:deepseek-v4-pro
  tts: kokoro
lock: [llm]
allowUserKeys: false
`,
    );
    vi.stubEnv('OPENMAIC_CONFIG', file);
    vi.stubEnv('DATABASE_URL', `postgres://managed-${randomUUID()}`);
    vi.stubEnv('ASSET_S3_BUCKET', '');
    vi.stubEnv('PERSISTENCE_SHARED_OWNER_ID', '');
    vi.stubEnv('ACCESS_CODE', '');
    vi.stubEnv('OPENMAIC_SECRET_KEY', MASTER);
    vi.stubEnv('OPENMAIC_SECRET_KEY_PREVIOUS', '');
    vi.stubEnv('GOOGLE_OAUTH_CLIENT_ID', 'test-client');
    vi.stubEnv('GOOGLE_OAUTH_CLIENT_SECRET', 'test-secret');
    vi.stubEnv('AUTH_SESSION_SECRET', SESSION_SECRET);
    vi.stubEnv('AUTH_PUBLIC_ORIGIN', 'http://localhost');
    vi.stubEnv('ADMIN_EMAILS', 'admin@test.dev');
    vi.stubEnv('SPEECH_SERVICE_URL', '');
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    db = new PGlite();
    await db.waitReady;
    pool = new PGlitePool(db);
    const { getServerPersistenceProvider } = await import('@/lib/persistence/server-provider');
    await getServerPersistenceProvider(process.env.DATABASE_URL!, () => pool as never);
    const { configureOwnerAuthentication } = await import('@/lib/server/identity');
    const { googleSessionAuthMethod } = await import('@/lib/server/identity/host/google-session');
    configureOwnerAuthentication({ methods: [googleSessionAuthMethod] });
    (await import('@/lib/server/secret-box')).resetInstanceKeyForTests();
  });

  afterEach(async () => {
    (await import('@/lib/server/identity/registry')).resetOwnerAuthenticationForTests();
    await db.close();
    fs.rmSync(dir, { recursive: true, force: true });
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  async function request(
    user: 'admin' | 'student',
    url: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ) {
    const { createGoogleSessionToken } = await import('@/lib/server/identity/host/google-session');
    const token = createGoogleSessionToken(
      { sub: user, email: `${user}@test.dev`, name: user, givenName: user, picture: '' },
      SESSION_SECRET,
    );
    return new Request(`http://localhost${url}`, {
      method: body === undefined ? 'GET' : 'PUT',
      headers: {
        cookie: `gs_google_session=${token}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...headers,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }) as never;
  }

  async function adminView(): Promise<SharedModelConfigView> {
    const { GET } = await import('@/app/api/admin/model-config/route');
    const response = await GET(await request('admin', '/api/admin/model-config'));
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    return response.json();
  }

  async function adminChange(change: unknown, user: 'admin' | 'student' = 'admin') {
    const { revision } = await adminView();
    const { PUT } = await import('@/app/api/admin/model-config/route');
    return PUT(await request(user, '/api/admin/model-config', { revision, change }));
  }

  async function userView(user: 'admin' | 'student' = 'student') {
    const { GET } = await import('@/app/api/model-config/route');
    return (await GET(await request(user, '/api/model-config'))).json();
  }

  async function userChange(change: unknown, headers?: Record<string, string>) {
    const { revision } = await userView();
    const { PUT } = await import('@/app/api/model-config/route');
    return PUT(await request('student', '/api/model-config', { revision, change }, headers));
  }

  async function enablePersonal(presets = ['nvidia']) {
    expect((await adminChange({ kind: 'import' })).status).toBe(200);
    expect((await adminChange({ kind: 'policy', policy: { enabled: true, presets } })).status).toBe(
      200,
    );
  }

  const personalProvider = {
    kind: 'provider',
    id: 'my-nvidia',
    preset: 'nvidia',
    apiKey: PERSONAL_KEY,
    models: ['nvidia/a', 'nvidia/b'],
  };

  it('refuses students on the admin API', async () => {
    const { GET } = await import('@/app/api/admin/model-config/route');
    expect((await GET(await request('student', '/api/admin/model-config'))).status).toBe(403);
    expect((await adminChange({ kind: 'import' }, 'student')).status).toBe(403);
  });

  it('imports the file configuration encrypted and audits without secrets', async () => {
    expect((await adminView()).managed).toBe(false);
    expect((await adminChange({ kind: 'import' })).status).toBe(200);
    const view = await adminView();
    expect(view.managed).toBe(true);
    expect(JSON.stringify(view)).not.toContain(SHARED_KEY);
    const shared = view.providers.find((provider) => provider.id === 'shared')!;
    expect(shared.models).toEqual(['deepseek-v4-pro']);
    expect(shared.key.mask).toBe('…1111');
    expect(view.providers.find((provider) => provider.id === 'kokoro')?.operatorManaged).toBe(true);
    expect(view.audit[0]).toMatchObject({ actor: 'admin@test.dev', action: 'import' });
    const rows = await db.query('SELECT * FROM deployment_model_config');
    expect(JSON.stringify(rows.rows)).not.toContain(SHARED_KEY);

    const runtime = await import('@/lib/server/model-config/runtime');
    const llm = await runtime.lookupSlot('llm', null);
    expect(llm).toMatchObject({ status: 'assigned', apiKey: SHARED_KEY, appManaged: true });
    const tts = await runtime.lookupSlot('tts', null);
    expect(tts).toMatchObject({ status: 'assigned', providerId: 'kokoro' });
    expect('appManaged' in tts).toBe(false);
    const { getServerProviders } = await import('@/lib/server/provider-config');
    expect(getServerProviders()).toEqual({});
  });

  it('imports the legacy environment configuration', async () => {
    vi.stubEnv('OPENMAIC_CONFIG', '');
    vi.stubEnv('OPENAI_API_KEY', 'sk-legacy-openai-key-0000');
    vi.stubEnv('DEFAULT_MODEL', 'openai:gpt-4o');
    vi.stubEnv('TTS_ELEVENLABS_API_KEY', 'sk-legacy-eleven-key-0000');
    vi.resetModules();
    const { loadDeploymentLayer } = await import('@/lib/server/model-config/deployment-layer');
    const { applySharedConfigChange } = await import('@/lib/server/model-config/shared-config');
    const cwd = vi.spyOn(process, 'cwd').mockReturnValue(dir);
    fs.rmSync(path.join(dir, 'openmaic.yml'));
    const legacy = loadDeploymentLayer();
    cwd.mockRestore();
    expect(legacy.legacy).toBe(true);
    const update = await applySharedConfigChange(null, legacy.layer, { kind: 'import' });
    expect(update.config.providers?.openai.models).toContain('gpt-4o');
    expect(update.config.providers?.['elevenlabs-tts'].apiKey).toBe('sk-legacy-eleven-key-0000');
  });

  it('needs a strong master key to store keys', async () => {
    vi.stubEnv('OPENMAIC_SECRET_KEY', 'short');
    expect((await adminView()).secret).toEqual({ ready: false, problem: 'weak' });
    expect((await adminChange({ kind: 'import' })).status).toBe(409);
  });

  it('makes its own key when none is configured, and creates it only on the first save', async () => {
    vi.stubEnv('OPENMAIC_SECRET_KEY', '');
    vi.spyOn(process, 'cwd').mockReturnValue(dir);
    const file = path.join(dir, 'data', 'instance-secret.key');
    expect((await adminView()).secret).toEqual({ ready: true, source: 'file', file });
    expect(fs.existsSync(file)).toBe(false);
    expect((await adminChange({ kind: 'import' })).status).toBe(200);
    const view = await adminView();
    expect(view.secret).toMatchObject({ ready: true, source: 'file', kid: expect.any(String) });
    expect(JSON.stringify(view)).not.toContain(fs.readFileSync(file, 'utf8').trim());
    expect(view.providers.find(({ id }) => id === 'shared')?.key.mask).toBe('…1111');

    fs.writeFileSync(file, 'cut off');
    expect((await adminView()).secret).toMatchObject({ ready: false, problem: 'damaged' });
  });

  it('starts from a first provider when the server configures none', async () => {
    const { applySharedConfigChange } = await import('@/lib/server/model-config/shared-config');
    const add = {
      kind: 'provider' as const,
      id: 'deepseek',
      preset: 'deepseek',
      apiKey: SHARED_KEY,
      models: ['deepseek-v4-pro'],
    };
    const empty = { source: 'deployment' as const, config: {} };
    const update = await applySharedConfigChange(null, empty, add);
    expect(update.config.slots).toEqual({ llm: 'deepseek:deepseek-v4-pro' });
    // With services to import, adding one first would silently drop them.
    expect((await adminChange(add)).status).toBe(409);
  });

  it('uses a new provider only where nothing was chosen', async () => {
    await adminChange({ kind: 'import' });
    await adminChange({ kind: 'slot', slot: 'tts', assignment: null });
    const voice = { kind: 'provider', preset: 'elevenlabs-tts', apiKey: 'sk-voice-key-000000' };
    await adminChange({ ...voice, id: 'voice' });
    const assignment = async (slot: string) =>
      (await adminView()).slots.find((entry) => entry.slot === slot)?.assignment;
    expect(await assignment('tts')).toBeNull();
    await adminChange({ kind: 'slot', slot: 'tts' });
    await adminChange({ ...voice, id: 'voice-2' });
    expect(await assignment('tts')).toBe('voice-2');
    expect(await assignment('llm')).toBe('shared:deepseek-v4-pro');
  });

  it('reports the setup steps to admins only', async () => {
    const { GET } = await import('@/app/api/admin/setup-status/route');
    const read = async (user: 'admin' | 'student') =>
      GET(await request(user, '/api/admin/setup-status'));
    expect((await read('student')).status).toBe(403);
    const none = { model: false, voice: false, lesson: false, approved: false };
    expect(await (await read('admin')).json()).toEqual(none);
    await adminChange({ kind: 'import' });
    expect(await (await read('admin')).json()).toEqual({ ...none, model: true, voice: true });
  });

  it('validates shared providers and slots', async () => {
    await adminChange({ kind: 'import' });
    const add = (extra: object) =>
      adminChange({
        kind: 'provider',
        id: 'voice',
        preset: 'elevenlabs-tts',
        apiKey: 'sk-voice-key-000000',
        ...extra,
      });
    expect((await add({ baseUrl: 'https://example.com/v1' })).status).toBe(400);
    expect((await add({ preset: 'lemonade-tts' })).status).toBe(400);
    expect((await add({ id: 'my-voice' })).status).toBe(400);
    expect((await add({ options: { referenceAudioBase64: 'x' } })).status).toBe(400);
    expect(
      (
        await add({
          models: ['eleven_v4'],
          voices: [{ id: 'v1', name: 'One' }],
          options: { defaultVoice: 'v1' },
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await adminChange({
          kind: 'provider',
          id: 'compat',
          preset: 'openai-compatible',
          baseUrl: 'https://127.0.0.1/v1',
          models: ['m'],
        })
      ).status,
    ).toBe(400);
    expect(
      (await adminChange({ kind: 'provider', id: 'shared', preset: 'openai', models: ['x'] }))
        .status,
    ).toBe(400);
    expect(
      (await adminChange({ kind: 'slot', slot: 'llm', assignment: { model: 'shared:other' } }))
        .status,
    ).toBe(400);
    expect(
      (
        await adminChange({
          kind: 'slot',
          slot: 'tts',
          assignment: { model: 'voice:eleven_v4' },
        })
      ).status,
    ).toBe(200);
    const runtime = await import('@/lib/server/model-config/runtime');
    expect(await runtime.lookupSlot('tts', null)).toMatchObject({ providerId: 'voice' });
    expect((await adminChange({ kind: 'remove-provider', id: 'voice' })).status).toBe(200);
    expect((await runtime.lookupSlot('tts', null)).status).toBe('unassigned');
  });

  it('connects the speech service with its voices and uses it for narration', async () => {
    vi.stubEnv('SPEECH_SERVICE_URL', 'http://127.0.0.1:13305/');
    await adminChange({ kind: 'import' });
    await adminChange({ kind: 'remove-provider', id: 'kokoro' });
    expect((await adminChange({ kind: 'speech-service' })).status).toBe(200);
    const runtime = await import('@/lib/server/model-config/runtime');
    const tts = await runtime.lookupSlot('tts', null);
    expect(tts).toMatchObject({ providerId: 'kokoro', baseUrl: 'http://127.0.0.1:13305/v1' });
    expect('voices' in tts && tts.voices?.map(({ id }) => id)).toEqual(['bf_emma', 'bm_george']);
  });

  it('leaves the chosen voice service alone when connecting the speech service', async () => {
    vi.stubEnv('SPEECH_SERVICE_URL', 'http://127.0.0.1:13305');
    await adminChange({ kind: 'import' });
    await adminChange({ kind: 'remove-provider', id: 'kokoro' });
    await adminChange({ kind: 'slot', slot: 'tts', assignment: null });
    expect((await adminChange({ kind: 'speech-service' })).status).toBe(200);
    const runtime = await import('@/lib/server/model-config/runtime');
    expect((await runtime.lookupSlot('tts', null)).status).toBe('disabled');
  });

  it("takes Polly's key pair in two parts and stores it as the one key Polly signs with", async () => {
    await adminChange({ kind: 'import' });
    const polly = (extra: object) =>
      adminChange({ kind: 'provider', id: 'polly', preset: 'polly-tts', ...extra });
    const pair = { accessKeyId: 'test-key-id', accessKeySecret: 'test/key+secret' };
    expect((await polly({ apiKey: 'test-key-id' })).status).toBe(400);
    expect((await polly({ credentials: { accessKeyId: 'test-key-id' } })).status).toBe(400);
    expect((await polly({ credentials: { ...pair, accessKeyId: 'a:b' } })).status).toBe(400);
    const saved = await polly({ credentials: pair });
    expect(saved.status).toBe(200);
    expect(await saved.text()).not.toContain(pair.accessKeySecret);
    const view = await adminView();
    expect(view.presets.find(({ id }) => id === 'polly-tts')?.credentialFields).toEqual([
      'accessKeyId',
      'accessKeySecret',
    ]);
    await adminChange({ kind: 'slot', slot: 'tts', assignment: { model: 'polly' } });
    const runtime = await import('@/lib/server/model-config/runtime');
    expect(await runtime.lookupSlot('tts', null)).toMatchObject({
      providerId: 'polly',
      apiKey: 'test-key-id:test/key+secret',
    });
  });

  it('fails model calls when the stored configuration cannot be read', async () => {
    const runtime = await import('@/lib/server/model-config/runtime');
    runtime.setStoredDeploymentSourceForTests({
      revision: async () => {
        throw new Error('down');
      },
      read: async () => null,
    });
    await expect(runtime.lookupSlot('llm', null)).rejects.toThrow(
      runtime.DeploymentConfigUnavailableError,
    );
  });

  it('keeps personal LLMs off until an admin enables them', async () => {
    expect((await userView()).personal.enabled).toBe(false);
    expect((await userChange(personalProvider)).status).toBe(400);
    const runtime = await import('@/lib/server/model-config/runtime');
    expect(runtime.requestProvidersAllowed()).toBe(false);
  });

  it('uses a personal model for chat only', async () => {
    await enablePersonal();
    expect((await userChange(personalProvider)).status).toBe(200);
    const chosen = await userChange({
      kind: 'slots',
      set: { classroom: { model: 'my-nvidia:nvidia/a', fallback: 'my-nvidia:nvidia/b' } },
    });
    expect(chosen.status).toBe(200);
    const view = await chosen.json();
    expect(JSON.stringify(view)).not.toContain(PERSONAL_KEY);
    expect(view.personal).toMatchObject({
      selected: 'my-nvidia:nvidia/a',
      fallback: 'my-nvidia:nvidia/b',
    });

    const runtime = await import('@/lib/server/model-config/runtime');
    const owner = 'google:student';
    expect(await runtime.lookupStage('chat-adapter', owner)).toMatchObject({
      providerId: 'my-nvidia',
      baseUrl: 'https://integrate.api.nvidia.com/v1',
    });
    for (const stage of ['quiz-grade', 'pbl-v2-runtime:evaluate', 'scene-content'] as const) {
      expect(await runtime.lookupStage(stage, owner)).toMatchObject({ providerId: 'shared' });
    }

    await adminChange({ kind: 'policy', policy: { enabled: false, presets: ['nvidia'] } });
    expect(await runtime.lookupStage('chat-adapter', owner)).toMatchObject({
      providerId: 'shared',
    });
    expect((await userView()).personal.providers[0]).toMatchObject({ usable: false });
    expect((await userChange({ kind: 'remove-provider', id: 'my-nvidia' })).status).toBe(200);
  });

  it('enforces the personal provider rules', async () => {
    await enablePersonal();
    expect((await userChange({ ...personalProvider, preset: 'openai' })).status).toBe(400);
    expect(
      (await userChange({ ...personalProvider, baseUrl: 'https://example.com/v1' })).status,
    ).toBe(400);
    expect((await userChange({ ...personalProvider, id: 'nvidia2' })).status).toBe(400);
    expect((await userChange(personalProvider, { 'sec-fetch-site': 'cross-site' })).status).toBe(
      403,
    );
    expect((await userChange(personalProvider)).status).toBe(200);
    expect((await userChange({ kind: 'slots', set: { llm: 'my-nvidia:nvidia/a' } })).status).toBe(
      409,
    );
    expect(
      (
        await userChange({
          kind: 'slots',
          set: {
            classroom: { model: 'my-nvidia:nvidia/a', fallback: 'shared:deepseek-v4-pro' },
          },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await adminChange({
          kind: 'policy',
          policy: { enabled: true, presets: ['openai-compatible'] },
        })
      ).status,
    ).toBe(400);
  });

  it('lets only admins test shared providers and generate', async () => {
    await enablePersonal();
    const { savedLanguageModel } = await import('@/lib/server/model-config/saved-provider');
    await expect(
      savedLanguageModel(await request('student', '/api/verify-model'), 'shared:deepseek-v4-pro'),
    ).rejects.toThrow();
    const image = await import('@/app/api/generate/image/route');
    expect((await image.POST(await request('student', '/api/generate/image', {}))).status).toBe(
      403,
    );
    const runs = await import('@/app/api/generation-runs/route');
    expect((await runs.POST(await request('student', '/api/generation-runs', {}))).status).toBe(
      403,
    );
  });

  it('binds personal keys to their owner and reads keys from the previous master key', async () => {
    await enablePersonal();
    await userChange(personalProvider);
    await db.query(
      `INSERT INTO workspace_model_config (owner_id, config, secrets, revision)
       SELECT 'google:other', config, secrets, revision FROM workspace_model_config`,
    );
    const store = await import('@/lib/persistence/workspace-model-config');
    expect(
      (await store.readWorkspaceModelConfig(pool as never, 'google:other'))?.unreadableSecrets,
    ).toEqual(['my-nvidia']);

    const box = await import('@/lib/server/secret-box');
    vi.stubEnv('OPENMAIC_SECRET_KEY_PREVIOUS', MASTER);
    vi.stubEnv('OPENMAIC_SECRET_KEY', 'rotated-master-key-zyxwvutsrqponmlkjihgfedcba');
    box.resetInstanceKeyForTests();
    const read = await store.readWorkspaceModelConfig(pool as never, 'google:student');
    expect(read?.config.providers?.['my-nvidia'].apiKey).toBe(PERSONAL_KEY);
  });
});
