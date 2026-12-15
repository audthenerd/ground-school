import { beforeEach, describe, expect, it, vi } from 'vitest';

import { buildSortieRequirement } from '@/lib/ground-school/sortie-briefing';
import {
  loadBuiltinGenerationSystemPrompt,
  loadGenerationSystemPrompt,
  resetGenerationSystemPromptCache,
} from '@/lib/ground-school/generation-system-prompt';

const mocks = vi.hoisted(() => ({
  persistenceConfigured: vi.fn(),
  readStored: vi.fn(),
  saveStored: vi.fn(),
  deleteStored: vi.fn(),
}));

vi.mock('@/lib/config/feature-flags', () => ({
  isServerPersistenceConfigured: mocks.persistenceConfigured,
}));
vi.mock('@/lib/persistence/prompt-settings', () => ({
  readStoredPromptText: mocks.readStored,
  saveStoredPromptText: mocks.saveStored,
  deleteStoredPromptText: mocks.deleteStored,
}));

import {
  GENERATION_SYSTEM_BRIEF_ID,
  getPromptSetting,
  refreshGenerationSystemPromptCache,
  resetPromptSetting,
  resolveSortieRequirement,
  setPromptSetting,
  sortieRequirementPromptId,
  validatePromptSettingText,
} from '@/lib/server/prompt-settings';

describe('prompt settings resolver', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetGenerationSystemPromptCache();
    mocks.persistenceConfigured.mockReturnValue(true);
    mocks.readStored.mockResolvedValue(null);
    mocks.saveStored.mockResolvedValue(undefined);
    mocks.deleteStored.mockResolvedValue(undefined);
  });

  it('falls back to the built-in brief and sortie requirement', async () => {
    const brief = await getPromptSetting(GENERATION_SYSTEM_BRIEF_ID);
    expect(brief.source).toBe('fallback');
    expect(brief.text).toBe(loadBuiltinGenerationSystemPrompt());

    const requirement = await resolveSortieRequirement('L2');
    expect(requirement).toBe(buildSortieRequirement('L2'));
  });

  it('prefers a stored admin override', async () => {
    mocks.readStored.mockImplementation(async (id: string) => {
      if (id === GENERATION_SYSTEM_BRIEF_ID) return 'Admin brief override';
      if (id === sortieRequirementPromptId('L1')) {
        return `${buildSortieRequirement('L1')}\nAdmin L1 note`;
      }
      return null;
    });

    const brief = await getPromptSetting(GENERATION_SYSTEM_BRIEF_ID);
    expect(brief).toEqual({
      id: GENERATION_SYSTEM_BRIEF_ID,
      text: 'Admin brief override',
      source: 'admin',
    });
    expect(await resolveSortieRequirement('L1')).toContain('Admin L1 note');
  });

  it('falls back when persistence is off or a read fails', async () => {
    mocks.persistenceConfigured.mockReturnValue(false);
    expect((await getPromptSetting(GENERATION_SYSTEM_BRIEF_ID)).source).toBe('fallback');

    mocks.persistenceConfigured.mockReturnValue(true);
    mocks.readStored.mockRejectedValue(new Error('db down'));
    expect((await getPromptSetting(GENERATION_SYSTEM_BRIEF_ID)).source).toBe('fallback');
  });

  it('resets by deleting the stored row', async () => {
    const setting = await resetPromptSetting(GENERATION_SYSTEM_BRIEF_ID);
    expect(mocks.deleteStored).toHaveBeenCalledWith(GENERATION_SYSTEM_BRIEF_ID);
    expect(setting.source).toBe('fallback');
    expect(setting.text).toBe(loadBuiltinGenerationSystemPrompt());
  });

  it('caches an admin brief for synchronous loading', async () => {
    mocks.readStored.mockResolvedValue('Cached admin brief');
    await refreshGenerationSystemPromptCache();
    expect(loadGenerationSystemPrompt()).toBe('Cached admin brief');
  });

  it('validates sortie markers and the matching assessment level', () => {
    expect(validatePromptSettingText(GENERATION_SYSTEM_BRIEF_ID, 'Anything')).toEqual({ ok: true });
    expect(validatePromptSettingText(sortieRequirementPromptId('L1'), 'missing markers')).toEqual({
      ok: false,
      error: 'missing_sortie_marker',
    });
    expect(
      validatePromptSettingText(sortieRequirementPromptId('L2'), buildSortieRequirement('L1')),
    ).toEqual({ ok: false, error: 'invalid_assessment_level' });
    expect(
      validatePromptSettingText(sortieRequirementPromptId('L3'), buildSortieRequirement('L3')),
    ).toEqual({ ok: true });
  });

  it('saves validated text', async () => {
    const saved = await setPromptSetting(GENERATION_SYSTEM_BRIEF_ID, 'Saved brief', 'google:admin');
    expect(mocks.saveStored).toHaveBeenCalledWith(
      GENERATION_SYSTEM_BRIEF_ID,
      'Saved brief',
      'google:admin',
    );
    expect(saved).toEqual({
      id: GENERATION_SYSTEM_BRIEF_ID,
      text: 'Saved brief',
      source: 'admin',
    });
  });
});
