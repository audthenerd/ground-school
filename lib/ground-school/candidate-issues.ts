/**
 * The issues an admin sees on a finished candidate, and the plain-language
 * account of a failed generation run. Pure, so the server and the page share it.
 */
import { formatSlideRanges, providerName, type CandidateAudit } from './narration-audit';
import { isSkippableScene } from './skippable-scene';

export const CANDIDATE_REPAIR_KINDS = [
  'audio',
  'narration-script',
  'flashcards',
  'voices',
] as const;
export type CandidateRepairKind = (typeof CANDIDATE_REPAIR_KINDS)[number];

export function isCandidateRepairKind(value: unknown): value is CandidateRepairKind {
  return (CANDIDATE_REPAIR_KINDS as readonly unknown[]).includes(value);
}

export interface CandidateIssueSlide {
  /** 1-based position in the classroom (in the original outline for a skipped scene). */
  slide: number;
  title: string;
}

export interface CandidateIssue {
  kind: CandidateRepairKind | 'skipped-scene';
  title: string;
  slides: CandidateIssueSlide[];
  /** Where the affected slides are, as an admin reads it. */
  where: string | null;
  /** What learners experience while this stays open. */
  effect: string;
  /** Extra context, such as why generation stopped recording. */
  detail?: string;
  /** How many lines, slides or decks the fix covers. */
  count: number;
  /** The one fix for this issue; skipped scenes can only be regenerated as a new candidate. */
  fix: { action: CandidateRepairKind; label: string } | null;
}

function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

function slideWhere(slides: readonly number[]): string {
  return `${slides.length === 1 ? 'Slide' : 'Slides'} ${formatSlideRanges(slides)}`;
}

function affected(audit: CandidateAudit, slides: readonly number[]): CandidateIssueSlide[] {
  return slides.map((slide) => ({ slide, title: audit.slides[slide - 1]?.title ?? '' }));
}

export function candidateIssues(audit: CandidateAudit): CandidateIssue[] {
  const issues: CandidateIssue[] = [];

  if (audit.unscriptedSlides.length) {
    const count = audit.unscriptedSlides.length;
    issues.push({
      kind: 'narration-script',
      title: `No narration script on ${plural(count, 'slide')}`,
      slides: affected(audit, audit.unscriptedSlides),
      where: slideWhere(audit.unscriptedSlides),
      effect: 'Learners see the slide without any spoken explanation.',
      count,
      fix: { action: 'narration-script', label: 'Write narration' },
    });
  }

  if (audit.silentLines > 0) {
    const notes: string[] = [];
    if (audit.missingClips > 0) {
      notes.push(
        `${plural(audit.missingClips, 'recorded clip')} ${audit.missingClips === 1 ? 'is' : 'are'} missing from storage.`,
      );
    }
    if (audit.voiceRefusal) {
      notes.push(`The voice provider stopped during generation: ${audit.voiceRefusal}`);
    }
    issues.push({
      kind: 'audio',
      title: `Missing audio on ${audit.silentLines} of ${plural(audit.narrationLines, 'line')}`,
      slides: affected(audit, audit.silentSlides),
      where: slideWhere(audit.silentSlides),
      effect: "Learners hear the browser's own voice on these lines.",
      ...(notes.length ? { detail: notes.join(' ') } : {}),
      count: audit.silentLines,
      fix: { action: 'audio', label: 'Record missing audio' },
    });
  }

  if (audit.otherVoiceSlides.length && audit.mainProvider) {
    const main = audit.mainProvider;
    const count = Object.entries(audit.providers)
      .filter(([id]) => id !== main)
      .reduce((sum, [, n]) => sum + n, 0);
    issues.push({
      kind: 'voices',
      title: `Mixed voices on ${plural(count, 'line')}`,
      slides: affected(audit, audit.otherVoiceSlides),
      where: slideWhere(audit.otherVoiceSlides),
      effect: "The narrator's voice changes partway through the lesson.",
      detail: `${providerName(main)} voices most of this classroom.`,
      count,
      fix: { action: 'voices', label: 'Fix mixed voices' },
    });
  }

  if (audit.flashcardMethod === 'slide-text') {
    issues.push({
      kind: 'flashcards',
      title: 'Fallback flashcards',
      slides: [],
      where: null,
      effect: 'Learners get generic prompts built from slide text instead of study questions.',
      count: 1,
      fix: { action: 'flashcards', label: 'Regenerate flashcards' },
    });
  }

  if (audit.skippedScenes.length) {
    const count = audit.skippedScenes.length;
    issues.push({
      kind: 'skipped-scene',
      title: `${plural(count, 'scene')} skipped during generation`,
      slides: audit.skippedScenes.map(({ position, title }) => ({ slide: position, title })),
      where: audit.skippedScenes.map(({ title }) => title).join(', '),
      effect: 'Learners will not see this content. Generate a new candidate to include it.',
      count,
      fix: null,
    });
  }

  return issues;
}

export function issuesNeedingFix(issues: readonly CandidateIssue[]): CandidateIssue[] {
  return issues.filter((issue) => issue.fix);
}

/** A repair job's progress, as the repairs endpoint reports it. */
export interface CandidateRepairJob {
  id: string;
  kind: CandidateRepairKind;
  status: 'running' | 'succeeded' | 'failed';
  done: number;
  total: number;
  model: string | null;
  error: string | null;
  startedAt: string;
  finishedAt: string | null;
}

export function describeRepairProgress(job: Pick<CandidateRepairJob, 'kind' | 'done' | 'total'>) {
  const of = job.total > 0 ? ` ${Math.min(job.done + 1, job.total)} of ${job.total}` : '';
  switch (job.kind) {
    case 'audio':
      return of ? `Recording${of}` : 'Preparing to record…';
    case 'voices':
      return of ? `Re-recording${of}` : 'Preparing to re-record…';
    case 'narration-script':
      return of ? `Writing narration${of}` : 'Preparing narration…';
    case 'flashcards':
      return 'Regenerating flashcards…';
  }
}

export interface FailedScene {
  /** 0-based index in the run's outline. */
  index: number;
  title: string;
  type: string;
}

export interface CandidateFailureInput {
  errorCode?: string | null;
  errorStep?: string | null;
  errorMessage?: string | null;
  failedScene?: FailedScene | null;
  attempts?: number | null;
  scenesCompleted: number | null;
  scenesTotal: number | null;
}

export interface CandidateFailureDescription {
  headline: string;
  explanation: string;
  saved: string;
  /** Whether choosing another model is the better first option. */
  preferOtherModel: boolean;
  canSkip: boolean;
}

function sceneNoun(type: string): string {
  switch (type) {
    case 'interactive':
      return 'activity';
    case 'quiz':
      return 'quiz';
    case 'probe_pack':
      return 'probe pack';
    default:
      return 'slide';
  }
}

function stageNoun(step: string | null | undefined): string {
  switch (step) {
    case 'outline':
      return 'the course outline';
    case 'agents':
      return 'the classroom characters';
    case 'research':
      return 'the background research';
    case 'material-analysis':
      return 'the source material';
    default:
      return 'this classroom';
  }
}

function failureCause(code: string | null | undefined, message: string | null | undefined) {
  const text = message ?? '';
  if (code === 'PROVIDER_QUOTA_EXHAUSTED' || /\bquota\b/i.test(code ?? '')) {
    return {
      reason: 'The AI provider has run out of quota.',
      preferOtherModel: true,
    };
  }
  if (code === 'GENERATION_FAILED') {
    return {
      reason: 'The AI model kept returning content that could not be used.',
      preferOtherModel: true,
    };
  }
  if (code === 'RATE_LIMITED') {
    return {
      reason: 'The AI provider is limiting requests. Wait a moment, or use another model.',
      preferOtherModel: false,
    };
  }
  if (
    code === 'MISSING_API_KEY' ||
    code === 'PROVIDER_DISABLED' ||
    code === 'MODEL_CONFIG_INVALID'
  ) {
    return {
      reason: 'This AI model is not available in the current setup.',
      preferOtherModel: false,
    };
  }
  if (code === 'UPSTREAM_ERROR') {
    return {
      reason: /did not finish within|timed? ?out/i.test(text)
        ? 'The AI provider took too long to respond.'
        : 'The AI provider returned an error.',
      preferOtherModel: false,
    };
  }
  return {
    reason: 'Generation stopped because of an unexpected error.',
    preferOtherModel: false,
  };
}

export function describeCandidateFailure(
  input: CandidateFailureInput,
): CandidateFailureDescription {
  const scene = input.failedScene;
  const subject = scene
    ? `the ${sceneNoun(scene.type)} “${scene.title}” (scene ${scene.index + 1})`
    : stageNoun(input.errorStep);
  const { reason, preferOtherModel } = failureCause(input.errorCode, input.errorMessage);
  const tries =
    input.attempts && input.attempts > 1 ? ` It was tried ${input.attempts} times.` : '';
  const completed = input.scenesCompleted ?? 0;
  const total = input.scenesTotal ?? 0;
  return {
    headline: `Could not generate ${subject}`,
    explanation: `${reason}${tries}`,
    saved:
      total > 0
        ? `${completed} of ${plural(total, 'scene')} ${total === 1 ? 'is' : 'are'} saved.`
        : 'No scenes have been saved yet.',
    preferOtherModel,
    canSkip: !!scene && isSkippableScene(scene.index, scene.type),
  };
}
