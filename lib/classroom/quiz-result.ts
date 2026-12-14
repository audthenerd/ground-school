/**
 * Pass/fail evaluation for a graded quiz attempt.
 *
 * Pure helpers. Admins set the pass mark on the learners page; `QUIZ_PASS_PERCENT`
 * is only the fallback until an admin saves a value (0-100, default 80).
 */

/** Accept a pass mark of 0-100. Strings and non-finite numbers are rejected. */
export function parsePassPercent(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  if (value < 0 || value > 100) return null;
  return value;
}

export const DEFAULT_QUIZ_PASS_PERCENT = 80;

export interface QuizResult {
  /** Score as a percentage, clamped to 0-100 and rounded to one decimal. */
  percent: number;
  passed: boolean;
  passPercent: number;
}

/** Read the pass mark from the environment; invalid or missing values use the default. */
export function readPassPercent(raw: string | undefined = process.env.QUIZ_PASS_PERCENT): number {
  if (raw === undefined || raw.trim() === '') return DEFAULT_QUIZ_PASS_PERCENT;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0 || value > 100) return DEFAULT_QUIZ_PASS_PERCENT;
  return value;
}

export function computeQuizResult(input: {
  earned: number;
  total: number;
  passPercent?: number;
}): QuizResult {
  const passPercent = input.passPercent ?? readPassPercent();
  const raw = input.total > 0 ? (input.earned / input.total) * 100 : 0;
  const clamped = Math.min(100, Math.max(0, raw));
  const percent = Math.round(clamped * 10) / 10;
  // Compare the unrounded value so 79.96% is not rounded up into a pass.
  return { percent, passed: input.total > 0 && clamped >= passPercent, passPercent };
}
