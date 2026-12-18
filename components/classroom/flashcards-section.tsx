'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  Layers,
  Loader2,
  RotateCcw,
  X,
} from 'lucide-react';
import {
  cardsToReview,
  FLASHCARD_NOTES,
  SAMPLE_FLASHCARDS,
  type Flashcard,
  type FlashcardDeck,
  type FlashcardResult,
} from '@/lib/classroom/flashcards';
import { Button } from '@/components/ui/button';

interface FlashcardsSectionProps {
  readonly open: boolean;
  readonly stageId?: string;
  readonly generationComplete?: boolean;
  readonly onBackToLesson: () => void;
  readonly onOpenSourceSlide?: (slideId: string) => void;
  /** Whether a card's source slide still exists (a stored deck can outlive an edited slide). */
  readonly hasSourceSlide?: (slideId: string) => boolean;
}

export function FlashcardsSection({
  open,
  stageId,
  generationComplete,
  onBackToLesson,
  onOpenSourceSlide,
  hasSourceSlide,
}: FlashcardsSectionProps) {
  const [deck, setDeck] = useState<readonly Flashcard[]>([]);
  const [round, setRound] = useState<readonly Flashcard[]>([]);
  const [position, setPosition] = useState(0);
  const [finished, setFinished] = useState(false);
  const [revealedIds, setRevealedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [results, setResults] = useState<Record<string, FlashcardResult>>({});
  const [deckMethod, setDeckMethod] = useState<FlashcardDeck['method'] | null>(null);
  const [loadState, setLoadState] = useState<'idle' | 'loading' | 'pending' | 'empty' | 'error'>(
    'idle',
  );
  const [loadAttempt, setLoadAttempt] = useState(0);
  const loadedStage = useRef<string | null>(null);
  const primaryActionRef = useRef<HTMLButtonElement>(null);
  const correctButtonRef = useRef<HTMLButtonElement>(null);
  const focusRatingRef = useRef(false);
  const card = finished ? undefined : round[position];
  const revealed = card !== undefined && revealedIds.has(card.id);
  const rating = card ? results[card.id] : undefined;
  const currentSource = FLASHCARD_NOTES.find((note) => note.id === card?.sourceId);
  const missed = cardsToReview(deck, results);
  const recalledCount = deck.filter(({ id }) => results[id] === 'recalled').length;
  const unmarkedCount = deck.length - recalledCount - missed.length;
  const lastCard = position === round.length - 1;

  useEffect(() => {
    if (open) primaryActionRef.current?.focus({ preventScroll: true });
  }, [open, deck.length, finished, round]);

  useEffect(() => {
    if (open && revealed && focusRatingRef.current) {
      focusRatingRef.current = false;
      correctButtonRef.current?.focus({ preventScroll: true });
    }
  }, [open, revealed]);

  const startRound = useCallback((cards: readonly Flashcard[]) => {
    setRound(cards);
    setPosition(0);
    setFinished(false);
    setRevealedIds(new Set());
  }, []);

  const loadDeck = useCallback(
    (cards: readonly Flashcard[], method: FlashcardDeck['method'] | null = null) => {
      setDeck(cards);
      setResults({});
      setDeckMethod(method);
      startRound(cards);
    },
    [startRound],
  );

  useEffect(() => {
    if (!open || !stageId || loadedStage.current === stageId) return;
    const controller = new AbortController();

    async function loadClassroomDeck(id: string) {
      setLoadState('loading');
      try {
        const response = await fetch('/api/stages/' + encodeURIComponent(id) + '/flashcards', {
          signal: controller.signal,
        });
        if (!response.ok) throw new Error('Flashcard deck unavailable');
        const result: { deck?: FlashcardDeck; pending?: true } = await response.json();
        if (controller.signal.aborted) return;
        if (result.pending) {
          setLoadState('pending');
          return;
        }
        if (!result.deck) throw new Error('Flashcard deck missing');
        loadedStage.current = id;
        setLoadState(result.deck.cards.length > 0 ? 'idle' : 'empty');
        if (result.deck.cards.length > 0) loadDeck(result.deck.cards, result.deck.method);
      } catch {
        if (!controller.signal.aborted) setLoadState('error');
      }
    }

    void loadClassroomDeck(stageId);
    return () => controller.abort();
  }, [open, stageId, generationComplete, loadAttempt, loadDeck]);

  function markCard(rating: FlashcardResult) {
    if (!card || !revealed) return;
    setResults((previous) => ({ ...previous, [card.id]: rating }));
  }

  function revealCard() {
    if (!card) return;
    focusRatingRef.current = true;
    setRevealedIds((previous) => new Set(previous).add(card.id));
  }

  function moveCard(offset: -1 | 1) {
    setPosition((current) => Math.max(0, Math.min(round.length - 1, current + offset)));
  }

  return (
    <section
      aria-labelledby="flashcards-heading"
      onKeyDown={(event) => {
        if (!card || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          event.preventDefault();
          moveCard(event.key === 'ArrowLeft' ? -1 : 1);
        }
      }}
      className="h-full overflow-y-auto bg-background px-4 py-6 sm:px-8 sm:py-8"
    >
      <div className="mx-auto grid w-full max-w-2xl gap-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 id="flashcards-heading" className="text-2xl font-semibold tracking-tight">
              Flashcards
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              {deckMethod
                ? (deckMethod === 'ai' ? 'AI-generated classroom deck' : 'Classroom deck') +
                  ' · ' +
                  deck.length +
                  (deck.length === 1 ? ' card' : ' cards')
                : deck.length
                  ? 'Sample study deck · Study skills'
                  : 'Study from your classroom slides'}
            </p>
          </div>
          <Button variant="ghost" onClick={onBackToLesson}>
            <ArrowLeft aria-hidden="true" />
            Back to lesson
          </Button>
        </div>

        {deck.length === 0 ? (
          <div className="grid gap-5 rounded-2xl border bg-card p-6 sm:p-8">
            <div className="grid size-11 place-items-center rounded-xl bg-primary/10 text-primary">
              <Layers className="size-5" aria-hidden="true" />
            </div>
            <div>
              <h3 className="text-xl font-semibold">Try a short review</h3>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                Recall an answer, reveal it, and mark the card. Use Previous and Next to move
                through the deck or revise a mark.
              </p>
            </div>
            {loadState === 'loading' && (
              <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                Loading classroom deck…
              </p>
            )}
            {loadState === 'pending' && (
              <p role="status" className="text-sm text-muted-foreground">
                The shared deck will be available when the classroom finishes generating.
              </p>
            )}
            {loadState === 'empty' && (
              <p role="status" className="text-sm text-muted-foreground">
                This classroom has no study cards yet.
              </p>
            )}
            {loadState === 'error' && (
              <p role="alert" className="text-sm text-destructive">
                The classroom deck couldn’t be loaded.
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              {(loadState === 'error' || loadState === 'pending') && (
                <Button
                  ref={primaryActionRef}
                  onClick={() => setLoadAttempt((attempt) => attempt + 1)}
                >
                  Check for classroom deck
                </Button>
              )}
              {loadState !== 'loading' && (
                <Button
                  ref={
                    loadState === 'error' || loadState === 'pending' ? undefined : primaryActionRef
                  }
                  variant={stageId ? 'outline' : 'default'}
                  onClick={() => loadDeck(SAMPLE_FLASHCARDS)}
                >
                  Start sample deck
                </Button>
              )}
            </div>
          </div>
        ) : card ? (
          <>
            <div className="flex items-center gap-3">
              <span className="shrink-0 text-sm tabular-nums text-muted-foreground" role="status">
                Card {position + 1} of {round.length}
              </span>
              <progress
                value={position + 1}
                max={round.length}
                aria-label="Card position"
                className="h-1.5 min-w-0 flex-1 accent-primary"
              />
            </div>
            <article className="grid min-h-60 content-center gap-4 rounded-2xl border bg-card p-6 sm:p-8">
              <h3 className="whitespace-pre-line text-xl font-semibold leading-snug sm:text-2xl">
                {card.question}
              </h3>
              {revealed && (
                <div className="grid gap-3 border-t pt-4" aria-live="polite">
                  <p className="text-lg leading-relaxed">{card.answer}</p>
                  {card.slideSource ? (
                    <div className="grid gap-2">
                      <p className="text-sm text-muted-foreground">{card.slideSource.excerpt}</p>
                      {onOpenSourceSlide && (hasSourceSlide?.(card.sourceId) ?? true) && (
                        <Button
                          variant="link"
                          className="justify-self-start px-0"
                          onClick={() => onOpenSourceSlide(card.sourceId)}
                        >
                          Open source slide
                        </Button>
                      )}
                      <p className="text-xs text-muted-foreground">{card.slideSource.title}</p>
                    </div>
                  ) : (
                    currentSource && (
                      <details key={currentSource.id} className="text-sm text-muted-foreground">
                        <summary className="cursor-pointer font-medium">Source note</summary>
                        <p className="mt-1">
                          {currentSource.title} · {currentSource.answer}
                        </p>
                      </details>
                    )
                  )}
                </div>
              )}
            </article>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                {revealed ? (
                  <>
                    <Button
                      ref={correctButtonRef}
                      variant={rating === 'recalled' ? 'secondary' : 'outline'}
                      aria-pressed={rating === 'recalled'}
                      onClick={() => markCard('recalled')}
                    >
                      <Check aria-hidden="true" />
                      Correct
                    </Button>
                    <Button
                      variant={rating === 'missed' ? 'secondary' : 'outline'}
                      aria-pressed={rating === 'missed'}
                      onClick={() => markCard('missed')}
                    >
                      <X aria-hidden="true" />
                      Incorrect
                    </Button>
                  </>
                ) : (
                  <Button ref={primaryActionRef} onClick={revealCard}>
                    Reveal answer
                  </Button>
                )}
              </div>
              <div className="flex items-center gap-2">
                <Button variant="outline" disabled={position === 0} onClick={() => moveCard(-1)}>
                  <ChevronLeft aria-hidden="true" />
                  Previous
                </Button>
                <Button
                  variant="outline"
                  onClick={() => {
                    if (lastCard) setFinished(true);
                    else moveCard(1);
                  }}
                >
                  {lastCard ? 'Finish review' : 'Next'}
                  <ChevronRight aria-hidden="true" />
                </Button>
              </div>
            </div>
          </>
        ) : (
          <div className="grid gap-5 rounded-2xl border bg-card p-6 sm:p-8">
            <div>
              <h3 className="text-xl font-semibold">Review complete</h3>
              <p className="mt-2 text-sm text-muted-foreground" role="status">
                {recalledCount} correct · {missed.length} incorrect
                {unmarkedCount > 0 && ` · ${unmarkedCount} unmarked`}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {missed.length > 0 && (
                <Button ref={primaryActionRef} onClick={() => startRound(missed)}>
                  <RotateCcw aria-hidden="true" />
                  Retry missed cards
                </Button>
              )}
              <Button
                ref={missed.length === 0 ? primaryActionRef : undefined}
                variant={missed.length ? 'outline' : 'default'}
                onClick={() => loadDeck(deck, deckMethod)}
              >
                Review all cards
              </Button>
              <Button variant="ghost" onClick={() => setFinished(false)}>
                Back to cards
              </Button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
