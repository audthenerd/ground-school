import type { Page, Route } from '@playwright/test';
import { mockOutlines } from './test-data/scene-outlines';
import { seedServerDocument, uniqueStageId } from './server-seed';
import { createMockScene } from './test-data/generated-scene';
import {
  createModelSettingsView,
  DEFAULT_MODEL_SETTINGS,
  type ModelSettingsOptions,
} from './test-data/model-settings';

/**
 * Wraps Playwright's page.route() to mock Ground School API endpoints.
 * Supports both JSON and SSE (text/event-stream) responses.
 */
export class MockApi {
  constructor(private page: Page) {}

  /**
   * Answer the workspace model settings (`/api/model-config`): the view the
   * app reads, and a PUT that sets the course model (the toolbar picker). The
   * one-time import of browser settings finds nothing to do (404).
   */
  async mockModelSettings(options: ModelSettingsOptions = DEFAULT_MODEL_SETTINGS) {
    let current = { ...options };
    await this.page.route('**/api/model-config/import', (route) =>
      route.fulfill({ status: 404, body: 'Not found' }),
    );
    await this.page.route('**/api/model-config', async (route) => {
      if (route.request().method() === 'PUT') {
        const body = route.request().postDataJSON() as {
          change?: { kind?: string; set?: Record<string, unknown> };
        };
        const llm = body.change?.kind === 'slots' ? body.change.set?.llm : undefined;
        if (typeof llm === 'string') current = { ...current, llm };
      }
      await route.fulfill({ json: createModelSettingsView(current) });
    });
  }

  /**
   * A scripted server-side generation run behind `/api/generation-runs/**`
   * (see {@link MockGenerationRun}).
   */
  async mockGenerationRun(options: MockRunOptions = {}): Promise<MockGenerationRun> {
    const run = new MockGenerationRun(this.page, options);
    await run.install();
    return run;
  }

  /**
   * The owner's material library (`/api/materials/**`) and the material
   * policy: an upload answers `extracting`, and a material is `ready` after
   * `pollsUntilReady` reads (or `failed` with `failWith`).
   */
  async mockMaterials(options: { pollsUntilReady?: number; failWith?: string } = {}) {
    const materials = new Map<
      string,
      { name: string; mime: string; bytes: number; polls: number }
    >();
    const deleted: string[] = [];
    const view = (id: string) => {
      const material = materials.get(id)!;
      const settled = material.polls >= (options.pollsUntilReady ?? 2);
      return {
        materialId: id,
        originalName: material.name,
        bytes: material.bytes,
        mime: material.mime,
        mediaKind: 'document',
        extraction: !settled
          ? { status: 'extracting' }
          : options.failWith
            ? { status: 'failed', error: options.failWith, errorCode: 'EXTRACTION_FAILED' }
            : { status: 'ready', textChars: 1200, pageCount: 3, imageCount: 0 },
      };
    };
    await this.page.route('**/api/generate-classroom/capabilities', (route) =>
      route.fulfill({
        json: {
          success: true,
          materials: {
            formats: [
              { mime: 'text/plain', extensions: ['.txt'] },
              { mime: 'application/pdf', extensions: ['.pdf'] },
            ],
            maxCount: 5,
            maxTotalBytes: 150 * 1024 * 1024,
            maxDocumentBytes: 50 * 1024 * 1024,
            maxMediaBytes: 200 * 1024 * 1024,
          },
        },
      }),
    );
    await this.page.route('**/api/materials**', async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path === '/api/materials' && request.method() === 'POST') {
        const id = `mat_${Array.from({ length: 26 }, () => 'abcdefghjkmnpqrstvwxyz0123456789'[Math.floor(Math.random() * 32)]).join('')}`;
        materials.set(id, {
          name: decodeURIComponent(request.headers()['x-material-filename'] ?? 'file'),
          mime: request.headers()['content-type'] ?? 'application/octet-stream',
          bytes: request.postDataBuffer()?.byteLength ?? 0,
          polls: 0,
        });
        return route.fulfill({ status: 201, json: view(id) });
      }
      const id = path.split('/')[3] ?? '';
      if (!materials.has(id)) return route.fulfill({ status: 404, body: 'Not found' });
      if (request.method() === 'DELETE') {
        materials.delete(id);
        deleted.push(id);
        return route.fulfill({ json: { materialId: id, deleted: true } });
      }
      materials.get(id)!.polls += 1;
      return route.fulfill({ json: { material: view(id) } });
    });
    return { materials, deleted };
  }

  /** Set up API mocks for the generation flow. Note: model settings are already mocked by the base fixture. */
  async setupGenerationMocks(options: MockRunOptions = {}) {
    return this.mockGenerationRun(options);
  }

  /**
   * Student home reads the live RSAF Commands release from
   * `GET /api/curriculum/rsaf-commands` before opening a classroom.
   */
  async mockCurriculumRelease(
    release: { available: true; stageId: string } | { available: false; stageId?: null } = {
      available: false,
      stageId: null,
    },
  ) {
    await this.page.route('**/api/curriculum/rsaf-commands', (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      return route.fulfill({
        json: release.available
          ? { available: true, stageId: release.stageId }
          : { available: false, stageId: null },
      });
    });
  }

  /**
   * Override `GET /api/auth/session` so admin/student UI can be exercised
   * without a real Google cookie.
   */
  async mockAuthSession(
    session:
      | {
          authenticated: true;
          isAdmin?: boolean;
          email?: string;
          name?: string;
          givenName?: string;
          picture?: string;
          sub?: string;
        }
      | { authenticated: false; configured?: boolean } = {
      authenticated: false,
      configured: false,
    },
  ) {
    await this.page.route('**/api/auth/session', (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      if (session.authenticated) {
        return route.fulfill({
          json: {
            authenticated: true,
            configured: true,
            sub: session.sub ?? 'e2e-admin',
            email: session.email ?? 'admin@example.com',
            name: session.name ?? 'E2E Admin',
            givenName: session.givenName ?? 'E2E',
            picture: session.picture ?? '',
            isAdmin: session.isAdmin === true,
          },
        });
      }
      return route.fulfill({
        json: { authenticated: false, configured: session.configured === true },
      });
    });
  }

  /**
   * Admin curriculum overview + prompts + generate/approve mutations.
   * Mutating calls update the in-memory overview returned on the next GET.
   */
  async mockAdminCurriculum(
    options: {
      release?: {
        stageId: string;
        candidateId: string;
        approvedBy?: string;
        approvedAt?: string;
      } | null;
      candidates?: Array<{
        id: string;
        stageId: string | null;
        runId?: string;
        label?: string | null;
        status: 'generating' | 'ready' | 'failed' | 'superseded';
        runState?: string | null;
        step?: string | null;
        scenesCompleted?: number | null;
        scenesTotal?: number | null;
        outlineTitle?: string | null;
        errorMessage?: string | null;
        errorStep?: string | null;
        errorCode?: string | null;
        failedScene?: { index: number; title: string; type: string } | null;
        attempts?: number | null;
        model?: string | null;
        createdAt?: string;
        runUpdatedAt?: string | null;
        activity?: Array<{ ts: string; type: string; summary: string }>;
      }>;
      generatedStageIds?: readonly string[];
      issues?: Record<string, unknown[]>;
      extraModels?: string[];
      prompts?: Array<{
        id: string;
        ownerId: string;
        sceneId: string | null;
        promptText: string;
        createdAt: string;
      }>;
    } = {},
  ) {
    let release = options.release ?? null;
    let candidates = [...(options.candidates ?? [])];
    const prompts = [...(options.prompts ?? [])];
    const generateCalls: unknown[] = [];
    const approveCalls: unknown[] = [];
    const deleteCalls: unknown[] = [];
    const resumeCalls: unknown[] = [];
    const repairCalls: unknown[] = [];
    const issues = { ...options.issues };
    const repairs = new Map<string, Record<string, unknown>>();

    const overview = () => ({
      release: release
        ? {
            stageId: release.stageId,
            candidateId: release.candidateId,
            approvedBy: release.approvedBy ?? 'admin@example.com',
            approvedAt: release.approvedAt ?? new Date(0).toISOString(),
          }
        : null,
      candidates: candidates.map((c) => ({
        id: c.id,
        stageId: c.stageId,
        runId: c.runId ?? `run-${c.id}`,
        label: c.label ?? null,
        status: c.status,
        runState: c.runState ?? null,
        step: c.step ?? null,
        scenesCompleted: c.scenesCompleted ?? null,
        scenesTotal: c.scenesTotal ?? null,
        outlineTitle: c.outlineTitle ?? null,
        errorMessage: c.errorMessage ?? null,
        errorStep: c.errorStep ?? null,
        errorCode: c.errorCode ?? null,
        failedScene: c.failedScene ?? null,
        attempts: c.attempts ?? null,
        model: c.model ?? null,
        createdAt: c.createdAt ?? new Date(0).toISOString(),
        runUpdatedAt: c.runUpdatedAt ?? c.createdAt ?? new Date(0).toISOString(),
        activity: c.activity ?? [],
      })),
      models: [
        {
          id: 'google:gemini-3.5-flash-lite',
          providerId: 'google',
          modelId: 'gemini-3.5-flash-lite',
          label: 'google / gemini-3.5-flash-lite',
        },
        ...(options.extraModels ?? []).map((id) => {
          const [providerId, modelId] = id.split(':');
          return { id, providerId, modelId, label: `${providerId} / ${modelId}` };
        }),
      ],
      currentModel: 'google:gemini-3.5-flash-lite',
    });

    await this.page.route('**/api/admin/curriculum/rsaf-commands**', async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      const method = request.method();

      if (path === '/api/admin/curriculum/rsaf-commands' && method === 'GET') {
        return route.fulfill({ json: overview() });
      }
      if (path === '/api/admin/curriculum/rsaf-commands/prompts' && method === 'GET') {
        return route.fulfill({ json: { prompts } });
      }
      if (path === '/api/admin/curriculum/rsaf-commands/candidates' && method === 'POST') {
        const body = request.postDataJSON() as Record<string, unknown>;
        generateCalls.push(body);
        const count = typeof body.count === 'number' ? body.count : 1;
        const created = Array.from({ length: count }, (_, index) => {
          const sequence = generateCalls.length + '-' + (index + 1);
          const stageId = options.generatedStageIds?.[index] ?? null;
          return {
            id: 'cand-' + sequence,
            stageId,
            runId: 'run-cand-' + sequence,
            label: 'Candidate ' + (index + 1),
            status: stageId ? ('ready' as const) : ('generating' as const),
            runState: stageId ? 'completed' : 'preparing',
            scenesCompleted: stageId ? 11 : 0,
            scenesTotal: 11,
            outlineTitle: stageId ? 'Synthetic study lesson' : null,
            createdAt: new Date().toISOString(),
          };
        });
        candidates = [...created, ...candidates];
        return route.fulfill({ status: 202, json: { candidates: created } });
      }
      if (path === '/api/admin/curriculum/rsaf-commands/approve' && method === 'POST') {
        const body = request.postDataJSON() as { candidateId?: string };
        approveCalls.push(body);
        const candidate = candidates.find((c) => c.id === body.candidateId);
        if (!candidate?.stageId) {
          return route.fulfill({
            status: 400,
            json: { message: 'Candidate is not ready' },
          });
        }
        release = {
          stageId: candidate.stageId,
          candidateId: candidate.id,
          approvedBy: 'admin@example.com',
          approvedAt: new Date().toISOString(),
        };
        return route.fulfill({ json: { release } });
      }
      const issuesMatch = path.match(
        /^\/api\/admin\/curriculum\/rsaf-commands\/candidates\/([^/]+)\/issues$/,
      );
      if (issuesMatch && method === 'GET') {
        const candidateId = decodeURIComponent(issuesMatch[1]!);
        return route.fulfill({
          json: {
            issues: issues[candidateId] ?? [],
            narrationLines: 4,
            voicedLines: issues[candidateId]?.length ? 2 : 4,
            repair: repairs.get(candidateId) ?? null,
          },
        });
      }
      const repairsMatch = path.match(
        /^\/api\/admin\/curriculum\/rsaf-commands\/candidates\/([^/]+)\/repairs$/,
      );
      if (repairsMatch && method === 'POST') {
        const candidateId = decodeURIComponent(repairsMatch[1]!);
        const body = request.postDataJSON() as { kind: string; model?: string };
        repairCalls.push(body);
        const repair = {
          id: `repair-${repairCalls.length}`,
          kind: body.kind,
          status: 'running',
          done: 0,
          total: 2,
          model: body.model ?? null,
          error: null,
          startedAt: new Date().toISOString(),
          finishedAt: null,
        };
        repairs.set(candidateId, repair);
        return route.fulfill({ status: 202, json: { repair } });
      }
      if (repairsMatch && method === 'GET') {
        return route.fulfill({
          json: { repair: repairs.get(decodeURIComponent(repairsMatch[1]!)) ?? null },
        });
      }
      const resumeMatch = path.match(
        /^\/api\/admin\/curriculum\/rsaf-commands\/candidates\/([^/]+)\/resume$/,
      );
      if (resumeMatch && method === 'POST') {
        const candidateId = decodeURIComponent(resumeMatch[1]!);
        const index = candidates.findIndex((c) => c.id === candidateId);
        if (index < 0) {
          return route.fulfill({ status: 404, json: { error: 'not_found' } });
        }
        const current = candidates[index]!;
        if (current.status !== 'failed') {
          return route.fulfill({
            status: 409,
            json: { error: 'not_paused', message: 'Run is not paused' },
          });
        }
        resumeCalls.push(request.postData() ? request.postDataJSON() : {});
        const resumed = {
          ...current,
          status: 'generating' as const,
          runState: 'generating',
          errorMessage: null,
          errorStep: null,
        };
        candidates = [...candidates.slice(0, index), resumed, ...candidates.slice(index + 1)];
        return route.fulfill({ json: { ok: true, candidate: resumed } });
      }
      const deleteMatch = path.match(
        /^\/api\/admin\/curriculum\/rsaf-commands\/candidates\/([^/]+)$/,
      );
      if (deleteMatch && method === 'DELETE') {
        const candidateId = decodeURIComponent(deleteMatch[1]!);
        deleteCalls.push({ candidateId });
        const clearedRelease = release?.candidateId === candidateId;
        if (clearedRelease) release = null;
        candidates = candidates.filter((c) => c.id !== candidateId);
        return route.fulfill({
          json: { ok: true, clearedRelease, stageId: null },
        });
      }
      return route.fulfill({ status: 404, body: 'Not found' });
    });

    const finishRepair = (candidateId: string, error?: string) => {
      const repair = repairs.get(candidateId)!;
      if (!error) issues[candidateId] = [];
      repairs.set(candidateId, {
        ...repair,
        status: error ? 'failed' : 'succeeded',
        done: 2,
        error: error ?? null,
        finishedAt: new Date().toISOString(),
      });
    };

    return {
      generateCalls,
      approveCalls,
      deleteCalls,
      resumeCalls,
      repairCalls,
      finishRepair,
      overview,
    };
  }
}

type RunEventFrame = { seq: number; type: string; data: Record<string, unknown> };

export interface MockRunOptions {
  outlines?: typeof mockOutlines;
  /** The first scene fails after confirmation: the run pauses until Retry. */
  failFirstScene?: boolean;
  /** The owner is at the limit on active runs: a start is refused. */
  atRunLimit?: boolean;
  /** How long the run takes between its scripted steps (ms). */
  stepMs?: number;
  /** How long a `countdown` run's outline waits before the run confirms it (ms). */
  countdownMs?: number;
}

/** The body of the start request a run was created from. */
export type MockRunInput = Record<string, unknown>;

/**
 * A run as the server keeps it, scripted: starting it streams the outline
 * item by item after the page attached and waits for confirmation;
 * confirming (checked against the outline revision, idempotent by
 * `commandId`) writes the first scene's course (produced by the run, so the
 * classroom follows it), then the second scene while the classroom is open,
 * then completes. The event stream answers from its cursor (`after` /
 * `Last-Event-ID`) and the owner list and stream show the run while it is
 * active.
 */
export class MockGenerationRun {
  readonly id = `run-${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  readonly stageId = uniqueStageId('e2e-run');
  started = false;
  confirmations: Array<Record<string, unknown>> = [];
  retries: Array<Record<string, unknown>> = [];
  holds: Array<Record<string, unknown>> = [];
  private autoConfirmAt: string | null = null;
  private autoConfirmTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly answered = new Map<string, { status: number; body: unknown }>();
  private events: RunEventFrame[] = [];
  private state = 'preparing';
  private step: string | null = null;
  private outline: Record<string, unknown> | null = null;
  private revision = 0;
  private courseStageId: string | null = null;
  private scenesDone = 0;
  private error: Record<string, unknown> | null = null;
  input: MockRunInput = {};
  private readonly outlines: typeof mockOutlines;
  private readonly stepMs: number;

  constructor(
    private readonly page: Page,
    private readonly options: MockRunOptions = {},
  ) {
    this.outlines = options.outlines ?? mockOutlines;
    this.stepMs = options.stepMs ?? 150;
  }

  private push(type: string, data: Record<string, unknown> = {}) {
    this.events.push({ seq: this.events.length + 1, type, data });
    if (type === 'state') {
      this.state = data.state as string;
      this.step = (data.step as string | null) ?? null;
    }
    if (type === 'step_started') this.step = data.step as string;
  }

  private later(steps: Array<() => void | Promise<void>>) {
    void (async () => {
      for (const step of steps) {
        await new Promise((resolve) => setTimeout(resolve, this.stepMs));
        // The test is over: its run stops with it.
        if (this.page.isClosed()) return;
        try {
          await step();
        } catch (error) {
          if (this.page.isClosed()) return;
          throw error;
        }
      }
    })().catch((error) => {
      console.error('Scripted run step failed:', error);
    });
  }

  /** The run confirms its outline itself at the deadline, unless held first. */
  private startCountdown() {
    const delay = this.options.countdownMs ?? 2500;
    this.autoConfirmAt = new Date(Date.now() + delay).toISOString();
    this.push('outline_review', { outlineReview: 'countdown', autoConfirmAt: this.autoConfirmAt });
    this.autoConfirmTimer = setTimeout(() => {
      this.autoConfirmTimer = null;
      if (this.page.isClosed() || this.state !== 'awaiting_outline_confirmation') return;
      this.autoConfirmAt = null;
      this.autoConfirmations += 1;
      this.push('outline_confirmed', { revision: this.revision, edited: false, automatic: true });
      this.generate();
    }, delay);
  }

  /** Confirmations the run made itself. */
  autoConfirmations = 0;

  private hold(body: Record<string, unknown>) {
    this.holds.push(body);
    const before =
      this.state === 'awaiting_outline_confirmation' ||
      (!this.outline && ['preparing', 'outlining'].includes(this.state));
    if (!before)
      return this.conflict(`The run is ${this.state}: its outline was already confirmed`);
    if (this.input.outlineReview === 'countdown') {
      this.input = { ...this.input, outlineReview: 'wait' };
      if (this.autoConfirmTimer) clearTimeout(this.autoConfirmTimer);
      this.autoConfirmTimer = null;
      this.autoConfirmAt = null;
      this.push('outline_review', { outlineReview: 'wait', autoConfirmAt: null });
    }
    return { status: 200, body: { success: true, state: this.state, seq: this.events.length } };
  }

  /** Move the outline to a new revision, as an edit confirmed in another tab would. */
  confirmElsewhere() {
    this.revision += 1;
    this.push('outline_confirmed', { revision: this.revision, edited: true });
    this.push('state', { state: 'generating', step: null });
  }

  snapshot() {
    return {
      id: this.id,
      state: this.state,
      step: this.step,
      seq: this.events.length,
      input: this.input,
      outline: this.outline ? { ...this.outline, revision: this.revision } : null,
      agents: null,
      stageId: this.courseStageId,
      progress: {
        scenesTotal: this.outline ? this.outlines.length : 0,
        scenesCompleted: this.scenesDone,
      },
      error: this.error,
      ...(this.autoConfirmAt ? { outlineAutoConfirmAt: this.autoConfirmAt } : {}),
      createdAt: new Date(0).toISOString(),
      updatedAt: new Date(0).toISOString(),
      media: {},
    };
  }

  private active() {
    return this.started && this.state !== 'completed' && this.state !== 'ended';
  }

  async install() {
    await this.attach(this.page);
  }

  /** Serve this run to another page too (a second tab of the same owner). */
  async attach(page: Page) {
    await page.route('**/api/generation-runs**', (route) => this.handle(route));
  }

  private async handle(route: Route) {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    const sse = (body: string) =>
      route.fulfill({
        status: 200,
        headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' },
        body,
      });
    const limits = { maxActive: 2, maxWaiting: 10 };

    if (path === '/api/generation-runs' && method === 'POST') {
      if (this.options.atRunLimit) {
        return json(
          {
            success: false,
            errorCode: 'ACTIVE_RUN_LIMIT',
            error: 'At most 2 courses may be generated at once',
          },
          429,
        );
      }
      // Defaults as lib/server/generation/run/input.ts applies them.
      this.input = {
        outlineReview: 'wait',
        agents: { mode: 'auto' },
        ...(request.postDataJSON() as Record<string, unknown>),
      };
      this.started = true;
      this.push('state', { state: 'preparing', step: null });
      // The outline streams after the page attached, item by item.
      this.later([
        () => {
          this.push('state', { state: 'outlining', step: 'outline' });
          this.push('step_started', { step: 'outline' });
        },
        ...this.outlines.map((outline, index) => () => {
          this.push('outline_item', { index, outline });
        }),
        () => {
          this.revision = 1;
          this.outline = {
            outlines: this.outlines,
            languageDirective: 'Use Chinese for the generated course.',
            courseTitle: 'Mock Course',
            taskEngineMode: false,
          };
          this.push('step_completed', { step: 'outline' });
          this.push('outline_ready', { revision: 1, outline: { ...this.outline, revision: 1 } });
          this.push('state', { state: 'awaiting_outline_confirmation', step: null });
          if (this.input.outlineReview === 'countdown') this.startCountdown();
        },
      ]);
      return json({ success: true, run: this.snapshot() }, 202);
    }
    if (path === '/api/generation-runs' && method === 'GET') {
      return json({ success: true, runs: this.active() ? [this.snapshot()] : [], limits });
    }
    if (path === '/api/generation-runs/events') {
      const frame = `event: runs\ndata: ${JSON.stringify({ type: 'runs', runs: this.active() ? [this.snapshot()] : [] })}\n\n`;
      return sse(`retry: 1000\n${frame}`);
    }
    if (
      path !== `/api/generation-runs/${this.id}` &&
      !path.startsWith(`/api/generation-runs/${this.id}/`)
    ) {
      return route.fulfill({ status: 404, body: 'Not found' });
    }
    if (path.endsWith('/events')) {
      const cursor = Number(
        request.headers()['last-event-id'] ?? url.searchParams.get('after') ?? 0,
      );
      const frames = this.events
        .filter((event) => event.seq > cursor)
        .map(
          (event) =>
            `id: ${event.seq}\nevent: ${event.type}\ndata: ${JSON.stringify({ runId: this.id, ts: 0, ...event })}\n\n`,
        )
        .join('');
      const caughtUp = `event: caught_up\ndata: ${JSON.stringify({ type: 'caught_up', seq: this.events.length })}\n\n`;
      return sse(`retry: 200\n${frames}${caughtUp}`);
    }
    if (method === 'POST') {
      const body = request.postDataJSON() as Record<string, unknown>;
      const commandId = String(body.commandId ?? '');
      const repeated = this.answered.get(commandId);
      if (repeated) return json(repeated.body, repeated.status);
      const answer = path.endsWith('/confirm-outline')
        ? await this.confirm(body)
        : path.endsWith('/hold-outline')
          ? this.hold(body)
          : path.endsWith('/retry')
            ? this.retry(body)
            : { status: 404, body: 'Not found' };
      this.answered.set(commandId, answer);
      return json(answer.body, answer.status);
    }
    if (method === 'GET') return json({ success: true, run: this.snapshot() });
    return route.fulfill({ status: 404, body: 'Not found' });
  }

  private conflict(message: string) {
    return {
      status: 409,
      body: { success: false, errorCode: 'RUN_STATE_CONFLICT', error: message },
    };
  }

  private async confirm(body: Record<string, unknown>) {
    this.confirmations.push(body);
    if (this.state !== 'awaiting_outline_confirmation') {
      return this.conflict(`The run is ${this.state}, not waiting for its outline`);
    }
    if (body.outlineRevision !== this.revision) {
      return this.conflict(`The outline is at revision ${this.revision}`);
    }
    const outlines = (body.outlines as typeof mockOutlines | undefined) ?? this.outlines;
    if (body.outlines) this.revision += 1;
    this.outline = { ...this.outline!, outlines };
    if (this.autoConfirmTimer) clearTimeout(this.autoConfirmTimer);
    this.autoConfirmTimer = null;
    this.autoConfirmAt = null;
    this.push('outline_confirmed', { revision: this.revision, edited: !!body.outlines });
    this.generate();
    return {
      status: 200,
      body: {
        success: true,
        state: this.state,
        seq: this.events.length,
        outlineRevision: this.revision,
      },
    };
  }

  /** The confirmed outline goes on to the scenes. */
  private generate() {
    this.push('state', { state: 'generating', step: null });
    this.push('step_started', { step: 'scene:0:content' });
    if (this.options.failFirstScene) {
      this.later([() => this.pause('scene:0:content')]);
    } else {
      this.later(this.sceneSteps());
    }
  }

  private pause(step: string) {
    this.error = {
      step,
      message: 'injected',
      errorCode: 'UPSTREAM_ERROR',
      statusCode: 503,
      failureSeq: this.events.length + 1,
    };
    this.push('step_failed', {
      step,
      message: 'injected',
      errorCode: 'UPSTREAM_ERROR',
      statusCode: 503,
    });
    this.push('state', { state: 'paused', step });
  }

  private retry(body: Record<string, unknown>) {
    this.retries.push(body);
    if (this.state !== 'paused') return this.conflict(`The run is ${this.state}, not paused`);
    this.error = null;
    this.push('state', { state: 'generating', step: this.step });
    this.later([
      () => this.push('step_started', { step: 'scene:0:content' }),
      ...this.sceneSteps(),
    ]);
    return { status: 200, body: { success: true, state: this.state, seq: this.events.length } };
  }

  /** The first scene's course, then the second scene while the classroom is open, then completion. */
  private sceneSteps(): Array<() => Promise<void> | void> {
    return [
      async () => {
        await this.storeCourse(1);
        this.push('course_created', { stageId: this.stageId });
        this.push('scene_ready', { index: 0, sceneId: 'scene-0', order: 0 });
      },
      // Long enough for the classroom to mount while the run still generates.
      () => new Promise((resolve) => setTimeout(resolve, 1_500)),
      async () => {
        this.push('step_started', { step: 'scene:1:content' });
        await this.storeCourse(2);
        this.push('scene_ready', { index: 1, sceneId: 'scene-1', order: 1 });
      },
      () => new Promise((resolve) => setTimeout(resolve, 500)),
      () => {
        this.push('completed', { stageId: this.stageId });
        this.push('state', { state: 'completed', step: null });
      },
    ];
  }

  /** The course as the run writes it: produced by the run, growing scene by scene. */
  private async storeCourse(sceneCount: number) {
    const scene = createMockScene(this.stageId);
    const scenes = Array.from({ length: sceneCount }, (_, index) => ({
      ...scene,
      id: `scene-${index}`,
      order: index,
      title: index === 0 ? scene.title : `${scene.title} (${index + 1})`,
    }));
    await seedServerDocument(this.page, {
      stage: {
        id: this.stageId,
        name: 'Mock Course',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
      scenes,
      outline: {
        outlines: this.outline?.outlines ?? this.outlines,
        generationComplete: false,
        producer: 'server-job',
        producerRef: this.id,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
    });
    this.courseStageId = this.stageId;
    this.scenesDone = sceneCount;
  }
}
