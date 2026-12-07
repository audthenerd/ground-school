export const FLASHCARD_NOTES = [
  {
    id: 'recall',
    title: 'Retrieval practice',
    question: 'What do you do before checking the answer during retrieval practice?',
    answer: 'Try to recall the answer from memory.',
  },
  {
    id: 'spacing',
    title: 'Spaced practice',
    question: 'How do you space out practice across a week?',
    answer: 'Split it into several short sessions on different days.',
  },
  {
    id: 'feedback',
    title: 'Checking your answer',
    question: 'What should you do after revealing a flashcard answer?',
    answer: 'Compare it with what you recalled and notice what you missed.',
  },
  {
    id: 'misses',
    title: 'Reviewing missed cards',
    question: 'Which cards should you prioritize in a short follow-up round?',
    answer: 'Start with the cards you missed or could only partly recall.',
  },
  {
    id: 'one-idea',
    title: 'Writing a flashcard',
    question: 'How many ideas should a short-answer flashcard test?',
    answer: 'One idea, so you can tell exactly what you remembered.',
  },
] as const;

export interface Flashcard {
  readonly id: string;
  readonly question: string;
  readonly answer: string;
  readonly sourceId: string;
  readonly slideSource?: { readonly title: string; readonly excerpt: string };
}

export interface FlashcardDeck {
  readonly cards: readonly Flashcard[];
  readonly method: 'ai' | 'slide-text';
}

export const SAMPLE_FLASHCARDS: readonly Flashcard[] = FLASHCARD_NOTES.map(
  ({ id, question, answer }) => ({ id, question, answer, sourceId: id }),
);

export type FlashcardResult = 'recalled' | 'missed';

export function cardsToReview(
  cards: readonly Flashcard[],
  results: Readonly<Record<string, FlashcardResult>>,
) {
  return cards.filter((card) => results[card.id] === 'missed');
}
