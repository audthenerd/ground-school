import { describe, expect, it } from 'vitest';

import { buildQuizReminderEmail } from '@/lib/server/email/quiz-reminder-email';

describe('buildQuizReminderEmail', () => {
  it('names the remaining quiz and includes the classroom link', () => {
    const email = buildQuizReminderEmail({
      learnerName: 'Ada',
      remainingQuizTitles: ['Safety Quiz'],
      classroomUrl: 'https://example.com/classroom/s1',
    });
    expect(email.subject).toBe('Reminder: please complete Safety Quiz');
    expect(email.text).toContain('Hi Ada,');
    expect(email.text).toContain('You still need to complete: Safety Quiz.');
    expect(email.text).toContain('https://example.com/classroom/s1');
    expect(email.html).toContain('Safety Quiz');
  });

  it('escapes html and falls back when details are missing', () => {
    const email = buildQuizReminderEmail({
      learnerName: '<b>Eve</b>',
      remainingQuizTitles: [],
    });
    expect(email.subject).toContain('Ground School quizzes');
    expect(email.html).toContain('&lt;b&gt;Eve&lt;/b&gt;');
    expect(email.html).not.toContain('<b>Eve</b>');
    expect(email.text).not.toContain('Back to the classroom:');
  });

  it('uses a classroom reminder when an individual learner has finished every quiz', () => {
    const email = buildQuizReminderEmail({
      reminderType: 'individual',
      learnerName: 'Ada',
      remainingQuizTitles: [],
    });
    expect(email.subject).toBe('Reminder: Ground School classroom');
    expect(email.text).toContain('already completed the quizzes');
    expect(email.text).not.toContain('You still need to complete');
  });
});
