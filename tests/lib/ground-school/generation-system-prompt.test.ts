import { beforeEach, describe, expect, it } from 'vitest';

import {
  loadGenerationSystemPrompt,
  resetGenerationSystemPromptCache,
  withGenerationSystemPrompt,
} from '@/lib/ground-school/generation-system-prompt';
import {
  DEFAULT_SORTIE_TOPICS,
  filterQuestionBank,
  formatQuestionBankObjectives,
  isScenarioItemId,
  loadQuestionBank,
} from '@/lib/ground-school/question-bank';
import { buildSortieRequirement } from '@/lib/ground-school/sortie-briefing';
import { teachesFactsOnly } from '@/lib/ground-school/sortie-presence';

describe('generation system prompt', () => {
  beforeEach(() => {
    resetGenerationSystemPromptCache();
  });

  it('loads the Ground School domain brief from disk', () => {
    const brief = loadGenerationSystemPrompt();
    expect(brief).toContain('AUDIENCE');
    expect(brief).toContain('software engineers');
    expect(brief).toContain('RSAF');
    expect(brief).toContain('Never invent');
    expect(brief).toContain('Instructor');
    expect(brief).toContain('Wingman');
    expect(brief).toContain('QUESTION-BANK-DRIVEN LESSONS');
  });

  it('prepends the brief without the bank dump unless topics are requested', () => {
    const combined = withGenerationSystemPrompt('Return ONLY valid JSON.');
    expect(combined).toContain('Ground School domain brief');
    expect(combined).toContain('Return ONLY valid JSON.');
    expect(combined).not.toContain('Items in this sortie:');
    expect(combined).not.toContain('Target answer:');
  });

  it('attaches question-bank objectives for outline/slide stages', () => {
    const combined = withGenerationSystemPrompt('Return ONLY valid JSON.', {
      questionBankTopics: DEFAULT_SORTIE_TOPICS,
    });
    expect(combined.indexOf('Ground School domain brief')).toBeLessThan(
      combined.indexOf('Items in this sortie:'),
    );
    expect(combined.indexOf('Items in this sortie:')).toBeLessThan(
      combined.indexOf('Stage-specific instructions'),
    );
    expect(combined).toContain('Q001');
    expect(combined).toContain('Air Combat Command');
    expect(combined).toContain('Target answer:');
  });
});

describe('question bank', () => {
  beforeEach(() => {
    resetGenerationSystemPromptCache();
  });

  it('loads the exported bank', () => {
    const bank = loadQuestionBank();
    expect(bank.length).toBeGreaterThan(100);
    expect(bank[0]?.id).toMatch(/^Q\d+/);
  });

  it('defaults the Start Mission sortie to RSAF Commands', () => {
    expect([...DEFAULT_SORTIE_TOPICS]).toEqual(['RSAF Commands']);
    const commands = filterQuestionBank(DEFAULT_SORTIE_TOPICS);
    expect(commands.every((item) => item.topic === 'RSAF Commands')).toBe(true);
    expect(commands.length).toBeGreaterThan(20);
  });

  it('formats teachable objectives with answers and sources', () => {
    const md = formatQuestionBankObjectives(['RSAF Commands']);
    expect(md).toContain('Q001');
    expect(md).toContain('Teach:');
    expect(md).toContain('Target answer:');
    expect(md).toContain('Source:');
    expect(md).toContain('twenty bank items');
  });

  it('teaches no comments on the answer options', () => {
    const facts = formatQuestionBankObjectives(['RSAF Commands'], { factsOnly: true });
    expect(facts).toContain('that keep aircraft available for those operations.');
    expect(facts).not.toMatch(/\boption [A-Z]\b/i);
  });

  it('leaves the scenario items out of an L1 syllabus', () => {
    const all = formatQuestionBankObjectives(['RSAF Commands']);
    const facts = formatQuestionBankObjectives(['RSAF Commands'], { factsOnly: true });
    expect(isScenarioItemId('Q286')).toBe(true);
    expect(isScenarioItemId('Q041')).toBe(false);
    expect(all).toContain('**Q286**');
    expect(facts).not.toContain('**Q286**');
    expect(facts).toContain('**Q041**');
    expect(teachesFactsOnly(buildSortieRequirement('L1'))).toBe(true);
    expect(teachesFactsOnly(buildSortieRequirement('L2'))).toBe(false);
    expect(teachesFactsOnly(buildSortieRequirement('L3'))).toBe(false);
    expect(teachesFactsOnly('A lesson on tides')).toBe(false);
  });

  it('locks the classroom shape in the domain brief', () => {
    const brief = loadGenerationSystemPrompt();
    expect(brief).toContain('exactly **11** scenes');
    expect(brief).toContain('quizConfig.questionCount: 20');
    expect(brief).toContain('actual quiz');
    expect(brief.toLowerCase()).not.toMatch(/generated quizzes are practice/);
  });
});
