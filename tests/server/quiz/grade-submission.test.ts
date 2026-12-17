import { describe, expect, it, vi } from 'vitest';

import { gradeQuizSubmission, normalizeQuizAnswers } from '@/lib/server/quiz/grade-submission';
import type { QuizQuestion } from '@/lib/types/stage';

const questions: QuizQuestion[] = [
  {
    id: 'qa',
    type: 'single',
    question: 'Which command handles air defence?',
    options: [
      { value: 'A', label: 'ADOC' },
      { value: 'B', label: 'AFTC' },
    ],
    answer: ['A'],
    analysis: 'ADOC runs the air defence picture.',
    points: 1,
    bloomsLevel: 'remember',
  },
  {
    id: 'qb',
    type: 'multiple',
    question: 'Select all RSAF commands.',
    options: [
      { value: 'A', label: 'ACC' },
      { value: 'B', label: 'PC' },
      { value: 'C', label: 'Navy' },
    ],
    answer: ['A', 'B'],
    points: 2,
  },
  {
    id: 'qc',
    type: 'short_answer',
    question: 'Why does ADOC differ from APGC?',
    points: 2,
    bloomsLevel: 'understand',
  },
];

describe('normalizeQuizAnswers', () => {
  it('keeps only answers to questions in the quiz, in each type’s shape', () => {
    expect(
      normalizeQuizAnswers(questions, {
        qa: ['A', 'B'],
        qb: 'A',
        qc: 42,
        injected: 'x',
      }),
    ).toEqual({ qa: 'A', qb: ['A'] });
  });

  it('ignores a body that is not an object', () => {
    expect(normalizeQuizAnswers(questions, ['A'])).toEqual({});
    expect(normalizeQuizAnswers(questions, null)).toEqual({});
  });
});

describe('gradeQuizSubmission', () => {
  it('grades choice items against the stored key and short answers with the grader', async () => {
    const grader = vi.fn().mockResolvedValue({ score: 2, comment: 'Good.' });
    const graded = await gradeQuizSubmission(
      questions,
      { qa: 'A', qb: ['B', 'A'], qc: 'ADOC defends; APGC generates air power.' },
      grader,
    );
    expect(graded.earned).toBe(5);
    expect(graded.total).toBe(5);
    expect(graded.results.map((r) => r.questionId)).toEqual(['qa', 'qb', 'qc']);
    expect(graded.results[2]).toMatchObject({
      status: 'correct',
      earned: 2,
      aiComment: 'Good.',
      bloomsLevel: 'understand',
    });
    expect(grader).toHaveBeenCalledWith(questions[2], 'ADOC defends; APGC generates air power.');
  });

  it('returns each question’s answer key and explanation with its result', async () => {
    const graded = await gradeQuizSubmission(questions, { qa: 'B' }, vi.fn());
    expect(graded.results[0]).toMatchObject({
      status: 'incorrect',
      answerKey: ['A'],
      analysis: 'ADOC runs the air defence picture.',
    });
    expect(graded.results[1]).toMatchObject({ answerKey: ['A', 'B'] });
    expect(graded.results[2]).not.toHaveProperty('answerKey');
  });

  it('scores wrong and missing answers at zero', async () => {
    const grader = vi.fn();
    const graded = await gradeQuizSubmission(questions, { qa: 'B' }, grader);
    expect(graded.earned).toBe(0);
    expect(graded.total).toBe(5);
    expect(grader).not.toHaveBeenCalled();
  });

  it('caps a grader score at the question’s points', async () => {
    const graded = await gradeQuizSubmission(
      questions,
      { qc: 'text' },
      vi.fn().mockResolvedValue({ score: 999, comment: '' }),
    );
    expect(graded.results[2]?.earned).toBe(2);
  });

  it('keeps the half-marks fallback when the grader fails', async () => {
    const graded = await gradeQuizSubmission(
      questions,
      { qc: 'text' },
      vi.fn().mockRejectedValue(new Error('no model')),
    );
    expect(graded.results[2]).toMatchObject({ correct: null, earned: 1 });
  });
});
