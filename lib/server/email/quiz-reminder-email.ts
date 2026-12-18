/**
 * Builds the quiz reminder email an admin can send to a learner.
 */
import {
  EMAIL_COLORS as C,
  EMAIL_FONT as FONT,
  escapeHtml,
  paragraphHtml,
  renderEmailShell,
} from './email-layout';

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

  const count = remaining.length;
  const bodyHtml =
    unfinished && count > 0
      ? paragraphHtml('You still need to complete the following before you’re done:', 16) +
        quizListHtml(remaining)
      : paragraphHtml(escapeHtml(remainingLine));

  const html = renderEmailShell({
    preheader:
      unfinished && count > 0 ? `Still to complete: ${remaining.join(', ')}` : remainingLine,
    badge: unfinished
      ? {
          label: count > 0 ? `${count} quiz${count === 1 ? '' : 'zes'} to go` : 'Quizzes pending',
          tone: 'brand',
        }
      : { label: 'All quizzes done', tone: 'success' },
    heading: unfinished ? 'You’re almost there' : 'Nice work so far',
    greeting,
    bodyHtml,
    classroomUrl: input.classroomUrl,
  });

  return { subject, text: textLines.join('\n'), html };
}

function quizListHtml(titles: readonly string[]): string {
  const rows = titles
    .map(
      (title, i) =>
        `<tr><td style="padding:12px 16px;${i > 0 ? `border-top:1px solid ${C.border};` : ''}">` +
        '<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>' +
        `<td valign="middle" style="width:22px;height:22px;border:2px solid ${C.brand};border-radius:6px;font-size:0;line-height:0">&nbsp;</td>` +
        `<td valign="middle" style="padding-left:12px;font-family:${FONT};font-size:15px;font-weight:600;color:${C.ink}">${escapeHtml(title)}</td>` +
        '</tr></table></td></tr>',
    )
    .join('');
  return (
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid ${C.border};border-radius:10px;border-collapse:separate">` +
    rows +
    '</table>'
  );
}
