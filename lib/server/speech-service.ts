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
import { proxyFetch } from '@/lib/server/proxy-fetch';

const log = createLogger('SpeechService');

/** How long a launched script may take to answer before it counts as failed. */
const LAUNCH_TIMEOUT_MS = 90_000;

export type SpeechServiceState = 'unconfigured' | 'stopped' | 'starting' | 'running' | 'failed';

export interface SpeechServiceStatus {
  state: SpeechServiceState;
  /** Whether the start button can do anything. */
  canStart: boolean;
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

/** The start script, only for a service on this machine. */
function startScript(url: string): string | null {
  const script = process.env.SPEECH_SERVICE_START_SCRIPT?.trim();
  if (!script || !isAbsolute(script)) return null;
  try {
    const host = new URL(url).hostname;
    return ['localhost', '127.0.0.1', '[::1]'].includes(host) ? script : null;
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
    // A server that does not report `ready` keeps its model loaded.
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
  const { state, canStart } = await inspect(url);
  return { state, canStart };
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
