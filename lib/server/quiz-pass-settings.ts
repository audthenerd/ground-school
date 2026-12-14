/**
 * Resolve the quiz pass mark: an admin-saved value wins, otherwise the
 * `QUIZ_PASS_PERCENT` fallback.
 */
import { parsePassPercent, readPassPercent } from '@/lib/classroom/quiz-result';
import { readStoredPassPercent, saveStoredPassPercent } from '@/lib/persistence/quiz-pass-settings';

export type QuizPassSource = 'admin' | 'fallback';

export interface QuizPassSettings {
  passPercent: number;
  source: QuizPassSource;
}

export async function getQuizPassSettings(): Promise<QuizPassSettings> {
  try {
    const stored = await readStoredPassPercent();
    const parsed = stored == null ? null : parsePassPercent(stored);
    if (parsed != null) return { passPercent: parsed, source: 'admin' };
  } catch (error) {
    console.warn('[quiz-pass-settings] failed to read stored pass mark', error);
  }
  return { passPercent: readPassPercent(), source: 'fallback' };
}

export async function getQuizPassPercent(): Promise<number> {
  return (await getQuizPassSettings()).passPercent;
}

export async function setQuizPassPercent(passPercent: number, updatedBy: string): Promise<void> {
  await saveStoredPassPercent(passPercent, updatedBy);
}
