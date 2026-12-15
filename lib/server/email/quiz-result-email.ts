/**
 * Builds the "your quiz result" email sent after a quiz attempt is graded.
 */
import type { QuizResult } from '@/lib/classroom/quiz-result';

import {
  EMAIL_COLORS as C,
  EMAIL_FONT as FONT,
  escapeHtml,
  paragraphHtml,
  renderEmailShell,
} from './email-layout';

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

  const bodyHtml =
    paragraphHtml(`Your answers for <strong>${escapeHtml(title)}</strong> have been graded.`, 16) +
    scoreCardHtml({
      passed: result.passed,
      percent: result.percent,
      passPercent: result.passPercent,
      points: `${formatNumber(input.earned)} / ${formatNumber(input.total)} points`,
      required,
      verdict,
    }) +
    `<div style="height:20px;line-height:20px;font-size:0">&nbsp;</div>` +
    paragraphHtml(escapeHtml(closing));

  const html = renderEmailShell({
    preheader: `${title}: ${formatNumber(result.percent)}% — ${result.passed ? 'passed' : 'not passed'}`,
    badge: result.passed
      ? { label: 'Passed', tone: 'success' }
      : { label: 'Not passed', tone: 'danger' },
    heading: result.passed ? 'You passed!' : 'Not quite this time',
    greeting,
    bodyHtml,
    classroomUrl: input.classroomUrl,
  });

  return { subject, text: textLines.join('\n'), html };
}

interface ScoreCardInput {
  passed: boolean;
  percent: number;
  passPercent: number;
  points: string;
  required: string;
  verdict: string;
}

function scoreCardHtml(s: ScoreCardInput): string {
  const accent = s.passed ? C.success : C.danger;
  const tint = s.passed ? C.successTint : C.dangerTint;
  const fill = Math.max(0, Math.min(100, s.percent));
  const mark = Math.max(0, Math.min(100, s.passPercent));

  // Progress bar: a filled cell for the score, the rest empty. Widths are
  // percentages of a fixed-layout table so Outlook renders them too.
  const barCells =
    fill <= 0
      ? `<td style="height:8px;background:${C.border};font-size:0;line-height:0">&nbsp;</td>`
      : fill >= 100
        ? `<td style="height:8px;background:${accent};font-size:0;line-height:0">&nbsp;</td>`
        : `<td width="${fill}%" style="height:8px;background:${accent};font-size:0;line-height:0">&nbsp;</td>` +
          `<td width="${100 - fill}%" style="height:8px;background:${C.border};font-size:0;line-height:0">&nbsp;</td>`;

  const row = (label: string, value: string, strong = false, color: string = C.ink) =>
    '<tr>' +
    `<td style="padding:10px 0;border-top:1px solid ${C.border};font-family:${FONT};font-size:14px;color:${C.muted}">${label}</td>` +
    `<td align="right" style="padding:10px 0;border-top:1px solid ${C.border};font-family:${FONT};font-size:14px;color:${color};${strong ? 'font-weight:700;' : ''}">${escapeHtml(value)}</td>` +
    '</tr>';

  return (
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid ${C.border};border-radius:10px;border-collapse:separate">` +
    `<tr><td bgcolor="${tint}" style="background:${tint};border-radius:10px 10px 0 0;padding:20px 20px 16px">` +
    `<div style="font-family:${FONT};font-size:12px;font-weight:600;letter-spacing:0.08em;text-transform:uppercase;color:${accent}">Your score</div>` +
    `<div style="margin-top:4px;font-family:${FONT};font-size:40px;line-height:1.1;font-weight:700;color:${accent}">${escapeHtml(formatNumber(s.percent))}%</div>` +
    `<div style="margin-top:2px;font-family:${FONT};font-size:14px;color:${C.ink}">${escapeHtml(s.points)}</div>` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:14px;table-layout:fixed;border-radius:4px;overflow:hidden"><tr>${barCells}</tr></table>` +
    `<div style="margin-top:6px;font-family:${FONT};font-size:12px;color:${C.muted}">Pass mark: ${escapeHtml(formatNumber(mark))}%</div>` +
    '</td></tr>' +
    '<tr><td style="padding:0 20px 4px">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">' +
    row('Required to pass', s.required) +
    row('Result', s.verdict, true, accent) +
    '</table></td></tr></table>'
  );
}
