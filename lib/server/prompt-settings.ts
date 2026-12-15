/**
 * Resolve Ground School prompt defaults: an admin-saved value wins, otherwise
 * the built-in markdown brief and sortie requirement.
 */
import {
  type AssessmentLevel,
  ASSESSMENT_LEVELS,
  isAssessmentLevel,
} from '@/lib/ground-school/assessment-level';
import {
  loadBuiltinGenerationSystemPrompt,
  setCachedGenerationSystemPrompt,
} from '@/lib/ground-school/generation-system-prompt';
import {
  SORTIE_ASSESSMENT_LEVEL_PREFIX,
  SORTIE_REQUIREMENT_MARKER,
  buildSortieRequirement,
} from '@/lib/ground-school/sortie-briefing';
import { isServerPersistenceConfigured } from '@/lib/config/feature-flags';
import {
  deleteStoredPromptText,
  readStoredPromptText,
  saveStoredPromptText,
} from '@/lib/persistence/prompt-settings';

export const GENERATION_SYSTEM_BRIEF_ID = 'generation-system-brief';

export const PROMPT_TEXT_MAX_CHARS = 65_536;
/** Generation runs reject a requirement longer than this. */
export const SORTIE_REQUIREMENT_MAX_CHARS = 20_000;

export type PromptSettingsSource = 'admin' | 'fallback';

export interface PromptSettingValue {
  id: string;
  text: string;
  source: PromptSettingsSource;
}

export interface PromptSettingsSnapshot {
  brief: PromptSettingValue;
  requirements: Record<AssessmentLevel, PromptSettingValue>;
}

export function sortieRequirementPromptId(level: AssessmentLevel): string {
  return `sortie-requirement:${level}`;
}

export function isPromptSettingId(value: unknown): value is string {
  if (value === GENERATION_SYSTEM_BRIEF_ID) return true;
  if (typeof value !== 'string' || !value.startsWith('sortie-requirement:')) return false;
  return isAssessmentLevel(value.slice('sortie-requirement:'.length));
}

export function parsePromptText(value: unknown, maxChars = PROMPT_TEXT_MAX_CHARS): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text) return null;
  if (text.length > maxChars) return null;
  return text;
}

export function validatePromptSettingText(
  id: string,
  text: string,
): { ok: true } | { ok: false; error: string } {
  if (id === GENERATION_SYSTEM_BRIEF_ID) return { ok: true };
  if (!id.startsWith('sortie-requirement:')) return { ok: false, error: 'invalid_prompt_id' };
  const level = id.slice('sortie-requirement:'.length);
  if (!isAssessmentLevel(level)) return { ok: false, error: 'invalid_prompt_id' };
  if (!text.includes(SORTIE_REQUIREMENT_MARKER)) {
    return { ok: false, error: 'missing_sortie_marker' };
  }
  const match = text.match(new RegExp(`${SORTIE_ASSESSMENT_LEVEL_PREFIX}\\s*(L[123])`));
  if (!match?.[1] || match[1] !== level) {
    return { ok: false, error: 'invalid_assessment_level' };
  }
  return { ok: true };
}

function builtinValue(id: string): PromptSettingValue {
  if (id === GENERATION_SYSTEM_BRIEF_ID) {
    return { id, text: loadBuiltinGenerationSystemPrompt(), source: 'fallback' };
  }
  const level = id.slice('sortie-requirement:'.length);
  const assessmentLevel = isAssessmentLevel(level) ? level : 'L1';
  return { id, text: buildSortieRequirement(assessmentLevel), source: 'fallback' };
}

async function readStoredIfConfigured(id: string): Promise<string | null> {
  if (!isServerPersistenceConfigured()) return null;
  try {
    const stored = await readStoredPromptText(id);
    return stored == null ? null : parsePromptText(stored);
  } catch (error) {
    console.warn('[prompt-settings] failed to read stored prompt', error);
    return null;
  }
}

export async function getPromptSetting(id: string): Promise<PromptSettingValue> {
  const stored = await readStoredIfConfigured(id);
  if (stored) return { id, text: stored, source: 'admin' };
  return builtinValue(id);
}

export async function getPromptSettings(): Promise<PromptSettingsSnapshot> {
  const brief = await getPromptSetting(GENERATION_SYSTEM_BRIEF_ID);
  const requirements = {} as Record<AssessmentLevel, PromptSettingValue>;
  for (const level of ASSESSMENT_LEVELS) {
    requirements[level] = await getPromptSetting(sortieRequirementPromptId(level));
  }
  return { brief, requirements };
}

export async function getGenerationSystemBrief(): Promise<string> {
  return (await getPromptSetting(GENERATION_SYSTEM_BRIEF_ID)).text;
}

export async function resolveSortieRequirement(level: AssessmentLevel): Promise<string> {
  return (await getPromptSetting(sortieRequirementPromptId(level))).text;
}

export async function setPromptSetting(
  id: string,
  text: string,
  updatedBy: string,
): Promise<PromptSettingValue> {
  await saveStoredPromptText(id, text, updatedBy);
  return { id, text, source: 'admin' };
}

export async function resetPromptSetting(id: string): Promise<PromptSettingValue> {
  await deleteStoredPromptText(id);
  return builtinValue(id);
}

/**
 * Refresh the process cache used by synchronous brief loading.
 * Failures leave the previous cache in place so chat and generation keep
 * running on the last known brief, or the built-in file if none is cached.
 */
export async function refreshGenerationSystemPromptCache(): Promise<void> {
  try {
    const setting = await getPromptSetting(GENERATION_SYSTEM_BRIEF_ID);
    setCachedGenerationSystemPrompt(setting.source === 'admin' ? setting.text : null);
  } catch (error) {
    console.warn('[prompt-settings] failed to refresh generation brief cache', error);
  }
}
