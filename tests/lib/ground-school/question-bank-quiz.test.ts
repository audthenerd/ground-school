import fs from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

import {
  bankItemToQuizQuestion,
  sampleBankItemsForQuiz,
  sampleQuizQuestionsFromBank,
} from '@/lib/ground-school/question-bank-quiz';
import {
  clearQuestionBankCache,
  DEFAULT_SORTIE_TOPICS,
  filterQuestionBank,
  loadQuestionBank,
  parseQuestionBankCsv,
  type QuestionBankItem,
} from '@/lib/ground-school/question-bank';

describe('bankItemToQuizQuestion', () => {
  it('maps Radio options to lettered answers', () => {
    const item: QuestionBankItem = {
      id: 'Q001',
      question: 'Which command?',
      fieldType: 'Radio',
      options: ['ACC', 'ADOC', 'APGC', 'AFTC'],
      correctAnswer: 'ACC',
      explanation: 'ACC flies combat',
      topic: 'RSAF Commands',
      subtopic: 'Air Combat Command',
      difficulty: '1.0',
      status: 'Draft',
      source: 'rsaf.gov.sg',
      bloomsLevel: 'remember',
    };
    const q = bankItemToQuizQuestion(item);
    expect(q.type).toBe('single');
    expect(q.options?.map((o) => o.value)).toEqual(['A', 'B', 'C', 'D']);
    expect(q.options?.map((o) => o.label).sort()).toEqual(['ACC', 'ADOC', 'AFTC', 'APGC']);
    expect(q.options?.find((o) => o.value === q.answer?.[0])?.label).toBe('ACC');
    expect(q.analysis).toBe('ACC flies combat');
    expect(q.bloomsLevel).toBe('remember');
  });

  it('does not let one letter pass the quiz, and gives every call the same order', () => {
    const singles = filterQuestionBank(DEFAULT_SORTIE_TOPICS)
      .map(bankItemToQuizQuestion)
      .filter((q) => q.type === 'single' && (q.options?.length ?? 0) > 2);
    for (const letter of ['A', 'B', 'C', 'D']) {
      const share = singles.filter((q) => q.answer?.[0] === letter).length / singles.length;
      expect(share).toBeLessThan(0.45);
    }
    expect(filterQuestionBank(DEFAULT_SORTIE_TOPICS).map(bankItemToQuizQuestion)).toEqual(
      filterQuestionBank(DEFAULT_SORTIE_TOPICS).map(bankItemToQuizQuestion),
    );
  });

  it('keeps letters in an explanation on the option they were written for', () => {
    const item = loadQuestionBank().find(({ id }) => id === 'Q260')!;
    const q = bankItemToQuizQuestion(item);
    const letter = (start: string) =>
      q.options!.find((o) => o.label.startsWith(start))!.value.toLowerCase();
    expect(q.analysis).toContain(`(${letter('PC Helicopter Group')}) DAG protects`);
    expect(q.analysis).toContain(`(${letter('Air Power Generation')}) Force Protection`);
  });

  it('maps Yes/No numeric answers', () => {
    const item: QuestionBankItem = {
      id: 'Q002',
      question: 'ADOC is 24/7?',
      fieldType: 'Yes/No',
      options: ['True', 'False'],
      correctAnswer: '1',
      explanation: 'Ops centre is continuous',
      topic: 'RSAF Commands',
      subtopic: 'ADOC',
      difficulty: '1.0',
      status: 'Draft',
      source: 'rsaf.gov.sg',
      bloomsLevel: null,
    };
    const q = bankItemToQuizQuestion(item);
    expect(q.answer).toEqual(['A']);
  });
});

describe('sampleQuizQuestionsFromBank', () => {
  it('samples a level-scoped quiz with older questions missing Bloom classifications', () => {
    const question: Omit<QuestionBankItem, 'bloomsLevel'> = {
      id: 'synthetic',
      question: 'Which value matches the example?',
      fieldType: 'Radio',
      options: ['A', 'B'],
      correctAnswer: 'A',
      explanation: 'Synthetic example.',
      topic: 'Synthetic topic',
      subtopic: '',
      difficulty: '1.0',
      status: 'Draft',
      source: 'Synthetic fixture',
    };
    const bank = [
      { ...question, id: 'legacy' },
      { ...question, id: 'unrecognized', bloomsLevel: 'unknown' },
      { ...question, id: 'eligible', bloomsLevel: 'evaluate' },
    ];
    clearQuestionBankCache();
    const read = vi.spyOn(fs, 'readFileSync').mockReturnValue(JSON.stringify(bank));
    try {
      const sampled = sampleQuizQuestionsFromBank({
        topics: [question.topic],
        seed: 'synthetic-level-3',
        bloomsDistribution: { evaluate: 50, create: 50 },
        allowOverflow: false,
      });
      expect(sampled.map((item) => item.id)).toEqual(['eligible']);
    } finally {
      read.mockRestore();
      clearQuestionBankCache();
    }
  });

  it('samples a deterministic set of 20 RSAF Commands items', () => {
    const a = sampleQuizQuestionsFromBank({ seed: 'run-1', count: 20 });
    const b = sampleQuizQuestionsFromBank({ seed: 'run-1', count: 20 });
    const c = sampleQuizQuestionsFromBank({ seed: 'run-2', count: 20 });
    expect(a).toHaveLength(20);
    expect(a.map((q) => q.id)).toEqual(b.map((q) => q.id));
    expect(a.map((q) => q.id)).not.toEqual(c.map((q) => q.id));
    expect(filterQuestionBank(['RSAF Commands']).length).toBeGreaterThanOrEqual(20);
  });

  it('does not crash when a cached bank row has an unrecognized Bloom level', () => {
    clearQuestionBankCache();
    const bank = loadQuestionBank();
    const victim = bank.find((item) => item.topic === 'RSAF Commands');
    expect(victim).toBeDefined();
    const previous = victim!.bloomsLevel;
    // Simulate a stale in-memory mutation that skipped parseBloomsLevel.
    (victim as { bloomsLevel: string | null }).bloomsLevel = 'Analyse';
    try {
      expect(() =>
        sampleQuizQuestionsFromBank({
          seed: 'poisoned-blooms',
          count: 5,
          bloomsDistribution: { remember: 50, understand: 50 },
          allowOverflow: false,
        }),
      ).not.toThrow();
    } finally {
      victim!.bloomsLevel = previous;
      clearQuestionBankCache();
    }
  });

  it('prefers choice questions when sampling (within Bloom level constraints)', () => {
    const items = sampleBankItemsForQuiz({ seed: 'prefer-choice', count: 20 });
    expect(items).toHaveLength(20);
    // A long answer is taken at a Bloom level only once that level has no
    // choice question left to take. (How many that is depends on the bank:
    // analyze and create are mostly long answer.)
    const isLongAnswer = (item: { fieldType: string }) =>
      item.fieldType.toLowerCase() === 'long answer';
    const chosen = new Set(items.map((item) => item.id));
    for (const level of new Set(items.filter(isLongAnswer).map((item) => item.bloomsLevel))) {
      const unusedChoice = filterQuestionBank(DEFAULT_SORTIE_TOPICS).filter(
        (item) => item.bloomsLevel === level && !isLongAnswer(item) && !chosen.has(item.id),
      );
      expect(
        unusedChoice.map((item) => item.id),
        `level ${level}`,
      ).toEqual([]);
    }
    expect(items.filter((item) => !isLongAnswer(item)).length).toBeGreaterThan(items.length / 2);
  });
});

describe('parseQuestionBankCsv', () => {
  it('parses a minimal Sheets export', () => {
    const csv = [
      'ID,Question,Field Type,Options,Correct Answer,Explanation,Topic,Subtopic,Difficulty,Status,Source',
      'Q900,Which?,Radio,A|B|C|D,A,Because,RSAF Commands,ACC,1.0,Draft,test.source',
    ].join('\n');
    const items = parseQuestionBankCsv(csv);
    expect(items).toHaveLength(1);
    expect(items[0]?.options).toEqual(['A', 'B', 'C', 'D']);
  });

  it('rejects a choice answer missing from options', () => {
    const csv = [
      'ID,Question,Field Type,Options,Correct Answer,Explanation,Topic,Subtopic,Difficulty,Status,Source',
      'Q901,Which?,Radio,A|B,Z,Because,RSAF Commands,ACC,1.0,Draft,test.source',
    ].join('\n');
    expect(() => parseQuestionBankCsv(csv)).toThrow(/not present in Options/);
  });
});
