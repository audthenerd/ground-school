import { describe, expect, it } from 'vitest';

import {
  candidateIssues,
  describeCandidateFailure,
  describeRepairProgress,
  issuesNeedingFix,
} from '@/lib/ground-school/candidate-issues';
import { auditCandidate } from '@/lib/ground-school/narration-audit';

const speech = (text: string, audioId?: string, audioProvider?: string) => ({
  type: 'speech',
  text,
  ...(audioId ? { audioId, audioProvider } : {}),
});
const slide = (order: number, actions: unknown[], type = 'slide') => ({
  id: `s${order}`,
  title: `Slide ${order}`,
  type,
  order,
  actions,
});
const check = async (id: string) => (id === 'gone' ? ('missing' as const) : ('present' as const));

describe('candidate issues', () => {
  it('finds nothing to fix on a finished, fully voiced classroom', async () => {
    const audit = await auditCandidate(
      'stage',
      [
        slide(1, [speech('Hello', 'a', 'meralion-tts')]),
        slide(2, [], 'quiz'),
        slide(3, [], 'probe_pack'),
      ],
      check,
      { flashcardMethod: 'ai' },
    );
    expect(candidateIssues(audit)).toEqual([]);
  });

  it('lists each problem with its slides and one fix', async () => {
    const audit = await auditCandidate(
      'stage',
      [
        slide(1, [speech('One', 'a', 'meralion-tts'), speech('Two', 'b', 'meralion-tts')]),
        slide(2, [speech('Three'), speech('Four', 'gone', 'meralion-tts')]),
        slide(3, [speech('Five', 'c', 'elevenlabs-tts')]),
        slide(4, []),
      ],
      check,
      {
        flashcardMethod: 'slide-text',
        runInput: {
          voiceRefusal: 'quota exceeded',
          skippedScenes: [{ index: 7, title: 'Ops game', type: 'interactive' }],
        },
      },
    );
    const issues = candidateIssues(audit);
    expect(issues.map(({ kind, count }) => [kind, count])).toEqual([
      ['narration-script', 1],
      ['audio', 2],
      ['voices', 1],
      ['flashcards', 1],
      ['skipped-scene', 1],
    ]);
    const [script, audio] = issues;
    expect(script!.slides).toEqual([{ slide: 4, title: 'Slide 4' }]);
    expect(audio!.where).toBe('Slide 2');
    expect(audio!.detail).toContain('1 recorded clip is missing');
    expect(audio!.detail).toContain('quota exceeded');
    expect(issuesNeedingFix(issues)).toHaveLength(4);
    expect(issues.at(-1)!.fix).toBeNull();
  });

  it('counts repair progress from one', () => {
    expect(describeRepairProgress({ kind: 'audio', done: 12, total: 87 })).toBe(
      'Recording 13 of 87',
    );
    expect(describeRepairProgress({ kind: 'audio', done: 87, total: 87 })).toBe(
      'Recording 87 of 87',
    );
  });
});

describe('candidate failure wording', () => {
  const base = { scenesCompleted: 7, scenesTotal: 11 };

  it('names the failed activity and suggests another model for rejected content', () => {
    const described = describeCandidateFailure({
      ...base,
      errorCode: 'GENERATION_FAILED',
      errorStep: 'scene:7:content',
      attempts: 6,
      failedScene: { index: 7, title: 'Command match', type: 'interactive' },
    });
    expect(described).toEqual({
      headline: 'Could not generate the activity “Command match” (scene 8)',
      explanation:
        'The AI model kept returning content that could not be used. It was tried 6 times.',
      saved: '7 of 11 scenes are saved.',
      preferOtherModel: true,
      canSkip: true,
    });
  });

  it('keeps Try again first for a passing provider error and never skips a quiz', () => {
    const described = describeCandidateFailure({
      ...base,
      errorCode: 'UPSTREAM_ERROR',
      errorMessage: 'scene:9:content did not finish within 300s',
      failedScene: { index: 9, title: 'Quiz', type: 'quiz' },
    });
    expect(described.explanation).toBe('The AI provider took too long to respond.');
    expect(described.preferOtherModel).toBe(false);
    expect(described.canSkip).toBe(false);
  });

  it('describes a failure before any scene exists', () => {
    const described = describeCandidateFailure({
      scenesCompleted: 0,
      scenesTotal: 0,
      errorCode: 'PROVIDER_QUOTA_EXHAUSTED',
      errorStep: 'outline',
    });
    expect(described.headline).toBe('Could not generate the course outline');
    expect(described.saved).toBe('No scenes have been saved yet.');
    expect(described.preferOtherModel).toBe(true);
  });
});
