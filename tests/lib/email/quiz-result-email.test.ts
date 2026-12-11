import { describe, expect, it } from 'vitest';

import { computeQuizResult } from '@/lib/classroom/quiz-result';
import { buildQuizResultEmail } from '@/lib/server/email/quiz-result-email';

describe('buildQuizResultEmail', () => {
  it('describes a pass', () => {
    const email = buildQuizResultEmail({
      learnerName: 'Ada',
      quizTitle: 'Safety Quiz',
      earned: 9,
      total: 10,
      result: computeQuizResult({ earned: 9, total: 10, passPercent: 80 }),
      classroomUrl: 'https://example.com/classroom/s1',
    });
    expect(email.subject).toBe('You passed: Safety Quiz (90%)');
    expect(email.text).toContain('Hi Ada,');
    expect(email.text).toContain('Score: 9 / 10 (90%)');
    expect(email.text).toContain('Required to pass: 80%');
    expect(email.text).toContain('Result: PASSED');
    expect(email.text).toContain('https://example.com/classroom/s1');
    expect(email.html).toContain('PASSED');
  });

  it('describes a fail and suggests a retry', () => {
    const email = buildQuizResultEmail({
      quizTitle: 'Safety Quiz',
      earned: 5,
      total: 10,
      result: computeQuizResult({ earned: 5, total: 10, passPercent: 80 }),
    });
    expect(email.subject).toBe('Your result for Safety Quiz: not passed (50%)');
    expect(email.text).toContain('Result: NOT PASSED');
    expect(email.text).toContain('retry');
    expect(email.text).not.toContain('Back to the classroom:');
  });

  it('falls back when name and title are missing and escapes html', () => {
    const email = buildQuizResultEmail({
      learnerName: '<b>Eve</b>',
      quizTitle: null,
      earned: 1,
      total: 2,
      result: computeQuizResult({ earned: 1, total: 2, passPercent: 50 }),
    });
    expect(email.text).toContain('your quiz');
    expect(email.html).toContain('&lt;b&gt;Eve&lt;/b&gt;');
    expect(email.html).not.toContain('<b>Eve</b>');
  });
});
