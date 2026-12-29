/**
 * Status and start control for the self-hosted narration service
 * (`speech-service/`), used by the admin page.
 *
 * Starting it means one of two things, and the caller never chooses which:
 * - The service answers but its voice model is not loaded: ask it to load.
 *   This is the hosted case, where the service runs as its own container.
 * - Nothing answers and the operator set `SPEECH_SERVICE_START_SCRIPT`: run
 *   that script on this machine. This is the local case.
 *
 * Both settings are operator configuration. Nothing from a request reaches
 * the address, the script path, its arguments or its environment.
 */
import { spawn } from 'node:child_process';
import { closeSync, openSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';

import { createLogger } from '@/lib/logger';
import { resolveMediaSlot } from '@/lib/server/model-config/media';
import { proxyFetch } from '@/lib/server/proxy-fetch';

const log = createLogger('SpeechService');

/** How long a launched script may take to answer before it counts as failed. */
const LAUNCH_TIMEOUT_MS = 90_000;
/** How long an admin's request waits for the voice before it goes on without it. */
const ENSURE_WAIT_MS = 30_000;
const ENSURE_POLL_MS = 500;

export type SpeechServiceState = 'unconfigured' | 'stopped' | 'starting' | 'running' | 'failed';

export interface SpeechServiceStatus {
  state: SpeechServiceState;
  /** Whether the start button can do anything. */
  canStart: boolean;
  /** Whether the voice is on and can be turned off from here. */
  canStop?: boolean;
}

interface Launch {
  startedAt: number;
  failed: boolean;
}

// On globalThis: a route module can be instantiated more than once, and two
// instances must not each launch a copy.
const shared = globalThis as typeof globalThis & { __speechServiceLaunch?: Launch };

function serviceUrl(): string | null {
  return process.env.SPEECH_SERVICE_URL?.trim().replace(/\/+$/, '') || null;
}

function isLoopback(url: URL): boolean {
  return ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
}

/** The start script, only for a service on this machine. */
function startScript(url: string): string | null {
  const script = process.env.SPEECH_SERVICE_START_SCRIPT?.trim();
  if (!script || !isAbsolute(script)) return null;
  try {
    return isLoopback(new URL(url)) ? script : null;
  } catch {
    return null;
  }
}

interface Health {
  ready?: unknown;
  loading?: unknown;
  error?: unknown;
}

/** The service's health report, or null when nothing answers. */
async function fetchHealth(url: string): Promise<Health | null> {
  try {
    const res = await proxyFetch(`${url}/health`, { signal: AbortSignal.timeout(3000) });
    if (!res.ok) return null;
    return ((await res.json().catch(() => null)) as Health | null) ?? {};
  } catch {
    return null;
  }
}

function launchState(): 'starting' | 'failed' | null {
  const launch = shared.__speechServiceLaunch;
  if (!launch) return null;
  return launch.failed || Date.now() - launch.startedAt > LAUNCH_TIMEOUT_MS ? 'failed' : 'starting';
}

async function inspect(url: string): Promise<SpeechServiceStatus & { answering: boolean }> {
  const health = await fetchHealth(url);
  if (health) {
    shared.__speechServiceLaunch = undefined;
    if (health.loading === true) return { state: 'starting', canStart: false, answering: true };
    // A server that does not report `ready` keeps its model loaded and has no
    // way to drop it.
    if (health.ready === true) {
      return { state: 'running', canStart: false, canStop: true, answering: true };
    }
    if (health.ready !== false) return { state: 'running', canStart: false, answering: true };
    return { state: health.error ? 'failed' : 'stopped', canStart: true, answering: true };
  }
  const launch = launchState();
  if (launch === 'starting') return { state: 'starting', canStart: false, answering: false };
  return {
    state: launch ?? 'stopped',
    canStart: startScript(url) !== null,
    answering: false,
  };
}

export async function getSpeechServiceStatus(): Promise<SpeechServiceStatus> {
  const url = serviceUrl();
  if (!url) return { state: 'unconfigured', canStart: false };
  const { answering: _answering, ...status } = await inspect(url);
  return status;
}

function launch(script: string): void {
  const current: Launch = { startedAt: Date.now(), failed: false };
  shared.__speechServiceLaunch = current;
  const fail = (reason: string) => {
    current.failed = true;
    log.error(`The speech service did not start: ${reason}`);
  };
  let output: number | undefined;
  try {
    output = openSync(join(tmpdir(), 'ground-school-speech-service.log'), 'a', 0o600);
    // The script gets no app secrets: only what a shell needs to find Python.
    const { PATH, HOME, LANG, TMPDIR } = process.env;
    const child = spawn(script, [], {
      cwd: dirname(script),
      env: { PATH, HOME, LANG, TMPDIR } as unknown as NodeJS.ProcessEnv,
      // Its own process group, so restarting the app leaves it running.
      detached: true,
      stdio: ['ignore', output, output],
    });
    child.once('error', (error) => fail(error.message));
    child.once('exit', (code, signal) => fail(`exited with ${signal ?? code}`));
    child.unref();
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
  } finally {
    if (output !== undefined) closeSync(output);
  }
}

/** Start the service if it is stopped. Safe to call twice. */
export async function startSpeechService(): Promise<SpeechServiceStatus> {
  const url = serviceUrl();
  if (!url) return { state: 'unconfigured', canStart: false };
  const { answering, ...status } = await inspect(url);
  if (!status.canStart) return status;

  if (answering) {
    try {
      const res = await proxyFetch(`${url}/start`, {
        method: 'POST',
        signal: AbortSignal.timeout(5000),
      });
      if (res.ok) return { state: 'starting', canStart: false };
      log.error(`The speech service refused to start: HTTP ${res.status}`);
    } catch (error) {
      log.error('The speech service refused to start:', error);
    }
    return { state: 'failed', canStart: true };
  }

  const script = startScript(url);
  // Checked again without awaiting: another admin may have pressed it meanwhile.
  if (script && launchState() !== 'starting') launch(script);
  return { state: 'starting', canStart: false };
}

/**
 * Turn the voice off: the service drops its voice model, which frees
 * its memory, but keeps answering. A lesson that is still being narrated loads
 * it again with its next line, so stopping never leaves lines unvoiced.
 */
export async function stopSpeechService(): Promise<SpeechServiceStatus> {
  const url = serviceUrl();
  if (!url) return { state: 'unconfigured', canStart: false };
  const { answering: _answering, ...status } = await inspect(url);
  if (!status.canStop) return status;
  try {
    // The service finishes the line it is speaking first.
    const res = await proxyFetch(`${url}/stop`, {
      method: 'POST',
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) log.error(`The speech service refused to stop: HTTP ${res.status}`);
  } catch (error) {
    log.error('The speech service refused to stop:', error);
  }
  return getSpeechServiceStatus();
}

/** Whether the owner's narration goes to this service rather than another provider. */
async function narratesThroughService(ownerId: string, url: string): Promise<boolean> {
  const { baseUrl } = await resolveMediaSlot('tts', { workspaceId: ownerId });
  if (!baseUrl) return false;
  const [service, voice] = [new URL(url), new URL(baseUrl)];
  if (isLoopback(service) && isLoopback(voice)) return service.port === voice.port;
  return service.host === voice.host;
}

/**
 * Start the service for an admin action that is about to narrate, and wait
 * until it can speak. Called from admin routes only, so a learner's request
 * never starts it. Never throws: a lesson without narration can be repaired,
 * so a voice that does not start must not stop the lesson.
 */
export async function ensureSpeechServiceForNarration(
  ownerId: string,
  signal?: AbortSignal,
): Promise<void> {
  const url = serviceUrl();
  if (!url) return;
  try {
    if (!(await narratesThroughService(ownerId, url))) return;
    let { state } = await startSpeechService();
    const deadline = Date.now() + ENSURE_WAIT_MS;
    while (state === 'starting' && Date.now() < deadline && !signal?.aborted) {
      await new Promise((resolve) => setTimeout(resolve, ENSURE_POLL_MS));
      ({ state } = await getSpeechServiceStatus());
    }
    if (state !== 'running') log.warn(`Narrating without the speech service ready: ${state}`);
  } catch (error) {
    log.warn('Could not start the speech service before narrating:', error);
  }
}
