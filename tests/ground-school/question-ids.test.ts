import { describe, expect, it } from 'vitest';

import {
  withoutQuestionId,
  withoutQuestionIdsInHtml,
  withoutQuestionIdsInOutline,
  withoutQuestionTalk,
  withoutQuizItem,
} from '@/lib/ground-school/question-ids';

describe('lesson text without question-bank items', () => {
  it('drops a true or false item with its answer, and keeps a fact without its id', () => {
    expect(withoutQuestionId('• Q191: ADOC operates a 24/7 ops centre — True')).toBeUndefined();
    expect(
      withoutQuestionId('Q192: ASCG falls under Participation Command — False (teaches: ADOC).'),
    ).toBeUndefined();
    expect(withoutQuestionId('Q009: UC oversees UAV systems')).toBe('UC oversees UAV systems');
    expect(withoutQuestionId('ADG defends homeland airspace (Q072)')).toBe(
      'ADG defends homeland airspace',
    );
    expect(withoutQuestionId('• ADG sits under ADOC')).toBe('• ADG sits under ADOC');
  });

  it('leaves the references of a saved slide', () => {
    expect(withoutQuizItem('One (Q041)')).toBe('One (Q041)');
    expect(withoutQuizItem('Q009: UC oversees UAV systems')).toBe('UC oversees UAV systems');
    expect(withoutQuizItem('Q191: X — True')).toBeUndefined();
  });

  it('cuts the sentences that quote an item out of narration', () => {
    expect(
      withoutQuestionTalk(
        'ADOC runs the Ops Centre. Q191: True or false? ADOC operates a 24/7 ops centre — the answer is true. The Air Defence Group is part of it.',
      ),
    ).toBe('ADOC runs the Ops Centre. The Air Defence Group is part of it.');
    expect(withoutQuestionTalk('It is 9.5 km away. Fine.')).toBe('It is 9.5 km away. Fine.');
  });

  it('cleans slide html paragraph by paragraph', () => {
    expect(
      withoutQuestionIdsInHtml('<p>• One</p><p style="a">• Q191: X — True</p><p>• Q009: Two</p>'),
    ).toBe('<p>• One</p><p>• Two</p>');
  });

  it('drops points that are only ids, a source or talk about the bank', () => {
    expect(withoutQuestionId('• Q091 Q092 Q093 Q094')).toBeUndefined();
    expect(withoutQuestionId('• Q073 Q074 source: rsaf.gov.sg/rsaf-forces')).toBeUndefined();
    expect(withoutQuestionId('• Source: RSAF Commands question-bank sortie')).toBeUndefined();
    expect(withoutQuestionId('Every slide unlocks specific question IDs')).toBeUndefined();
    expect(withoutQuestionId('ADG defends the homeland Q072, Q073')).toBe(
      'ADG defends the homeland',
    );
    expect(withoutQuestionId('Data sources feed the air picture')).toBe(
      'Data sources feed the air picture',
    );
  });

  it('cleans points that share one paragraph', () => {
    expect(withoutQuestionIdsInHtml('<p style="a">• One\n• Two\n• Q091 Q092</p>')).toBe(
      '<p style="a">• One\n• Two</p>',
    );
    expect(withoutQuestionIdsInHtml('<p>• One<br>• <b>Two</b></p>')).toBe(
      '<p>• One<br>• <b>Two</b></p>',
    );
  });

  it('cuts talk about the bank out of narration', () => {
    expect(
      withoutQuestionTalk('Let us begin. This unlocks question IDs from the question bank. Ready?'),
    ).toBe('Let us begin. Ready?');
  });

  it('keeps an outline of quiz items only', () => {
    const outline = { description: 'Unlocks: Q001, Q002.', keyPoints: ['Q001: X — True'] };
    expect(withoutQuestionIdsInOutline(outline)).toEqual(outline);
  });

  it('drops the points of an outline copied from scenario items', () => {
    const outline = {
      keyPoints: [
        'Q286: KPI "RSAF readiness = fighter sorties per week" — scope gap across six commands',
        'Q280 fix: "Peacetime: ADOC\'s AOCG runs the 24/7 RSAF Ops Centre."',
        'Q009: UC oversees UAV systems',
        'ADG sits under ADOC (Q280)',
      ],
    };
    const isScenario = (id: string) => id === 'Q286' || id === 'Q280';
    expect(withoutQuestionIdsInOutline(outline, isScenario).keyPoints).toEqual([
      'UC oversees UAV systems',
      'ADG sits under ADOC',
    ]);
  });
});
