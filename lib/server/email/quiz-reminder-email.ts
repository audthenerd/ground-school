/**
 * Builds the quiz reminder email an admin can send to a learner.
 */

export type QuizReminderType = 'incomplete' | 'individual';

export interface QuizReminderEmailInput {
  reminderType?: QuizReminderType;
  learnerName?: string | null;
  /** Titles of quizzes the learner still needs to complete, when known. */
  remainingQuizTitles?: readonly string[];
  /** Absolute URL back to the classroom, when known. */
  classroomUrl?: string | null;
}

export interface QuizReminderEmail {
  subject: string;
  text: string;
  html: string;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function buildQuizReminderEmail(input: QuizReminderEmailInput): QuizReminderEmail {
  const reminderType = input.reminderType ?? 'incomplete';
  const name = input.learnerName?.trim();
  const remaining = (input.remainingQuizTitles ?? [])
    .map((title) => title.trim())
    .filter((title) => title.length > 0);
  const greeting = name ? `Hi ${name},` : 'Hi,';

  const unfinished = remaining.length > 0 || reminderType === 'incomplete';
  const subject = unfinished
    ? remaining.length === 1
      ? `Reminder: please complete ${remaining[0]}`
      : remaining.length > 1
        ? `Reminder: please complete your remaining quizzes`
        : `Reminder: please complete your Ground School quizzes`
    : `Reminder: Ground School classroom`;

  const remainingLine = unfinished
    ? remaining.length === 0
      ? 'Please return to the classroom and finish any quizzes you have not completed yet.'
      : remaining.length === 1
        ? `You still need to complete: ${remaining[0]}.`
        : `You still need to complete: ${remaining.join(', ')}.`
    : 'This is a reminder to return to the Ground School classroom. You have already completed the quizzes.';

  const textLines = [greeting, '', remainingLine];
  if (input.classroomUrl) textLines.push('', `Back to the classroom: ${input.classroomUrl}`);

  const remainingHtml = unfinished
    ? remaining.length === 0
      ? `<p>${escapeHtml(remainingLine)}</p>`
      : `<p>You still need to complete:</p><ul>${remaining
          .map((title) => `<li>${escapeHtml(title)}</li>`)
          .join('')}</ul>`
    : `<p>${escapeHtml(remainingLine)}</p>`;
  const link = input.classroomUrl
    ? `<p><a href="${escapeHtml(input.classroomUrl)}">Back to the classroom</a></p>`
    : '';
  const html = [
    '<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;color:#111827;line-height:1.5">',
    `<p>${escapeHtml(greeting)}</p>`,
    remainingHtml,
    link,
    '</div>',
  ].join('');

  return { subject, text: textLines.join('\n'), html };
}
