/**
 * Builds the "your quiz result" email sent after a quiz attempt is graded.
 */
import type { QuizResult } from '@/lib/classroom/quiz-result';

export interface QuizResultEmailInput {
  learnerName?: string | null;
  quizTitle?: string | null;
  earned: number;
  total: number;
  result: QuizResult;
  /** Absolute URL back to the classroom, when known. */
  classroomUrl?: string | null;
}

export interface QuizResultEmail {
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

function formatNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Math.round(value * 100) / 100);
}

export function buildQuizResultEmail(input: QuizResultEmailInput): QuizResultEmail {
  const title = input.quizTitle?.trim() || 'your quiz';
  const name = input.learnerName?.trim();
  const { result } = input;
  const verdict = result.passed ? 'PASSED' : 'NOT PASSED';
  const score = `${formatNumber(input.earned)} / ${formatNumber(input.total)} (${formatNumber(result.percent)}%)`;
  const required = `${formatNumber(result.passPercent)}%`;
  const subject = result.passed
    ? `You passed: ${title} (${formatNumber(result.percent)}%)`
    : `Your result for ${title}: not passed (${formatNumber(result.percent)}%)`;
  const greeting = name ? `Hi ${name},` : 'Hi,';
  const closing = result.passed
    ? 'Well done!'
    : 'You can go back to the classroom and retry the quiz to improve your score.';

  const textLines = [
    greeting,
    '',
    `Your answers for ${title} have been graded.`,
    '',
    `Score: ${score}`,
    `Required to pass: ${required}`,
    `Result: ${verdict}`,
    '',
    closing,
  ];
  if (input.classroomUrl) textLines.push('', `Back to the classroom: ${input.classroomUrl}`);

  const color = result.passed ? '#15803d' : '#b91c1c';
  const link = input.classroomUrl
    ? `<p><a href="${escapeHtml(input.classroomUrl)}">Back to the classroom</a></p>`
    : '';
  const html = [
    '<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;color:#111827;line-height:1.5">',
    `<p>${escapeHtml(greeting)}</p>`,
    `<p>Your answers for <strong>${escapeHtml(title)}</strong> have been graded.</p>`,
    '<table style="border-collapse:collapse"><tbody>',
    `<tr><td style="padding:2px 12px 2px 0">Score</td><td><strong>${escapeHtml(score)}</strong></td></tr>`,
    `<tr><td style="padding:2px 12px 2px 0">Required to pass</td><td>${escapeHtml(required)}</td></tr>`,
    `<tr><td style="padding:2px 12px 2px 0">Result</td><td><strong style="color:${color}">${verdict}</strong></td></tr>`,
    '</tbody></table>',
    `<p>${escapeHtml(closing)}</p>`,
    link,
    '</div>',
  ].join('');

  return { subject, text: textLines.join('\n'), html };
}
