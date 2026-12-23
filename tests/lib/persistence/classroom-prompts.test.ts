import { describe, expect, it } from 'vitest';

import {
  CLASSROOM_PROMPT_MAX_CHARS,
  CLASSROOM_PROMPTS_ANSWER_MIGRATION,
  CLASSROOM_PROMPTS_MIGRATIONS,
  truncatePromptText,
} from '@/lib/persistence/classroom-prompts';

describe('truncatePromptText', () => {
  it('leaves short prompts unchanged', () => {
    expect(truncatePromptText('hello')).toBe('hello');
  });

  it('truncates long prompts to the max', () => {
    const long = 'x'.repeat(CLASSROOM_PROMPT_MAX_CHARS + 50);
    expect(truncatePromptText(long).length).toBe(CLASSROOM_PROMPT_MAX_CHARS);
  });

  it('truncates answer text with the same helper', () => {
    const long = 'a'.repeat(CLASSROOM_PROMPT_MAX_CHARS + 10);
    expect(truncatePromptText(long)).toBe('a'.repeat(CLASSROOM_PROMPT_MAX_CHARS));
  });
});

describe('classroom prompts answer audit migration', () => {
  it('ships answer columns on v2', () => {
    expect(CLASSROOM_PROMPTS_MIGRATIONS.migrations.map((m) => m.version)).toEqual([1, 2]);
    expect(CLASSROOM_PROMPTS_ANSWER_MIGRATION).toContain('answer_text');
    expect(CLASSROOM_PROMPTS_ANSWER_MIGRATION).toContain('answered_at');
    expect(CLASSROOM_PROMPTS_ANSWER_MIGRATION).toContain('session_type');
    expect(CLASSROOM_PROMPTS_ANSWER_MIGRATION).toContain('responding_agent_id');
  });
});

describe('updateClassroomPromptAnswerSafe', () => {
  it('returns a promise so chat turns can wait for the stored answer', async () => {
    const { updateClassroomPromptAnswerSafe } = await import('@/lib/persistence/classroom-prompts');
    await expect(
      updateClassroomPromptAnswerSafe({ id: 'missing', answerText: '   ' }),
    ).resolves.toBeUndefined();
  });
});
