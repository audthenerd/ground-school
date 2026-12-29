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

  it('keeps an outline of quiz items only', () => {
    const outline = { description: 'Unlocks: Q001, Q002.', keyPoints: ['Q001: X — True'] };
    expect(withoutQuestionIdsInOutline(outline)).toEqual(outline);
  });
});
