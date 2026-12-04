/**
 * Admin curriculum candidate progress helpers: scene ratio, phase labels,
 * coarse ETA, and compact generation-run activity lines for diagnostics.
 */

/** Event types worth showing admins while a candidate generates or fails. */
const ACTIVITY_EVENT_TYPES = new Set([
  'state',
  'step_started',
  'step_retry',
  'step_completed',
  'step_failed',
  'outline_reset',
  'outline_course_title',
  'outline_ready',
  'outline_confirmed',
  'research_sources',
  'agents',
  'course_created',
  'scene_ready',
  'completed',
  'ended',
]);

export interface CandidateActivityLine {
  ts: string;
  type: string;
  summary: string;
}

export type CandidateProgressPhase =
  | 'preparing'
  | 'outlining'
  | 'agents'
  | 'scenes'
  | 'generating';

export function candidateProgressPhase(input: {
  runState: string | null;
  step: string | null;
  scenesTotal: number | null;
}): CandidateProgressPhase {
  const state = input.runState;
  if (state === 'preparing') return 'preparing';
  if (state === 'outlining' || state === 'awaiting_outline_confirmation') return 'outlining';
  if (input.step === 'agents') return 'agents';
  if ((input.scenesTotal ?? 0) > 0) return 'scenes';
  return 'generating';
}

/**
 * 1-based scene currently being generated (same rules as course-card status),
 * or null before the outline is known.
 */
export function candidateCurrentScene(input: {
  step: string | null;
  scenesCompleted: number | null;
  scenesTotal: number | null;
}): { current: number; total: number } | null {
  const total = input.scenesTotal ?? 0;
  if (total <= 0) return null;
  const stepMatch = typeof input.step === 'string' ? /^scene:(\d+):/.exec(input.step) : null;
  const current = stepMatch
    ? Math.min(Math.max(1, Number(stepMatch[1]) + 1), total)
    : Math.min((input.scenesCompleted ?? 0) + 1, total);
  return { current, total };
}

/** Percent for the determinate bar; null means show an indeterminate pulse. */
export function candidateProgressPercent(input: {
  scenesCompleted: number | null;
  scenesTotal: number | null;
}): number | null {
  const total = input.scenesTotal ?? 0;
  if (total <= 0) return null;
  const completed = Math.max(0, Math.min(input.scenesCompleted ?? 0, total));
  if (completed === 0) return 4;
  return Math.min(100, Math.round((completed / total) * 100));
}

/**
 * Rough remaining time from average ms/scene so far. Returns null until at
 * least one scene is done and enough wall time has passed to avoid noise.
 */
export function estimateGenerationRemainingMs(input: {
  createdAt: string;
  scenesCompleted: number | null;
  scenesTotal: number | null;
  nowMs?: number;
  minElapsedMs?: number;
}): number | null {
  const completed = input.scenesCompleted ?? 0;
  const total = input.scenesTotal ?? 0;
  if (completed < 1 || total <= completed) return null;

  const started = Date.parse(input.createdAt);
  if (!Number.isFinite(started)) return null;

  const now = input.nowMs ?? Date.now();
  const elapsed = Math.max(0, now - started);
  const minElapsed = input.minElapsedMs ?? 8_000;
  if (elapsed < minElapsed) return null;

  const msPerScene = elapsed / completed;
  return Math.max(0, Math.round(msPerScene * (total - completed)));
}

/** Compact remaining-time label: "45s", "3m", "3m 20s", "1h 5m". */
export function formatRemainingDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  if (totalSeconds < 60) return `${Math.max(1, totalSeconds)}s`;

  const totalMinutes = Math.floor(totalSeconds / 60);
  const remSeconds = totalSeconds % 60;
  if (totalMinutes < 60) {
    return remSeconds === 0 ? `${totalMinutes}m` : `${totalMinutes}m ${remSeconds}s`;
  }

  const hours = Math.floor(totalMinutes / 60);
  const remMinutes = totalMinutes % 60;
  return remMinutes === 0 ? `${hours}h` : `${hours}h ${remMinutes}m`;
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function asNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function summarizeActivityEvent(event: {
  type: string;
  data: Record<string, unknown>;
}): string | null {
  const step = asString(event.data.step);
  switch (event.type) {
    case 'state': {
      const state = asString(event.data.state);
      return state ? `State → ${state}${step ? ` (${step})` : ''}` : null;
    }
    case 'step_started':
      return step ? `Started ${step}` : 'Step started';
    case 'step_completed':
      return step ? `Completed ${step}` : 'Step completed';
    case 'step_retry': {
      const attempt = asNumber(event.data.attempt);
      const maxAttempts = asNumber(event.data.maxAttempts);
      const cause =
        asString(event.data.cause) ?? asString(event.data.reason) ?? asString(event.data.message);
      const attemptLabel =
        attempt !== null && maxAttempts !== null ? ` ${attempt}/${maxAttempts}` : '';
      return `Retry${step ? ` ${step}` : ''}${attemptLabel}${cause ? `: ${cause}` : ''}`;
    }
    case 'step_failed': {
      const message = asString(event.data.message) ?? asString(event.data.cause);
      return `Failed${step ? ` ${step}` : ''}${message ? `: ${message}` : ''}`;
    }
    case 'outline_reset':
      return 'Outline stream restarted';
    case 'outline_course_title': {
      const title =
        asString(event.data.data) ??
        (event.data.data && typeof event.data.data === 'object'
          ? asString((event.data.data as Record<string, unknown>).title)
          : null);
      return title ? `Course title: ${title}` : 'Course title received';
    }
    case 'outline_ready':
      return 'Outline ready';
    case 'outline_confirmed':
      return event.data.automatic === true ? 'Outline auto-confirmed' : 'Outline confirmed';
    case 'research_sources':
      return 'Research finished';
    case 'agents':
      return 'Cast ready';
    case 'course_created':
      return 'Classroom document created';
    case 'scene_ready': {
      const index = asNumber(event.data.index);
      return index !== null ? `Scene ${index + 1} ready` : 'Scene ready';
    }
    case 'completed':
      return 'Generation completed';
    case 'ended':
      return 'Run ended';
    default:
      return null;
  }
}

/**
 * Compact recent run-event lines for the admin curriculum diagnostics panel.
 * Keeps the newest `limit` interesting events (retries, failures, step changes).
 */
export function summarizeCandidateActivity(
  events: ReadonlyArray<{ ts: number; type: string; data: Record<string, unknown> }>,
  limit = 12,
): CandidateActivityLine[] {
  const lines: CandidateActivityLine[] = [];
  for (const event of events) {
    if (!ACTIVITY_EVENT_TYPES.has(event.type)) continue;
    const summary = summarizeActivityEvent(event);
    if (!summary) continue;
    lines.push({
      ts: new Date(event.ts).toISOString(),
      type: event.type,
      summary,
    });
  }
  return lines.slice(-Math.max(1, limit));
}
