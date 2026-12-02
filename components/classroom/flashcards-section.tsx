'use client';

import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  Layers,
  Loader2,
  RotateCcw,
  Sparkles,
  X,
} from 'lucide-react';
import {
  cardsToReview,
  FLASHCARD_NOTES,
  SAMPLE_FLASHCARDS,
  type Flashcard,
  type FlashcardResult,
} from '@/lib/classroom/flashcards';
import { useAuthSession } from '@/lib/hooks/use-auth-session';
import { Button } from '@/components/ui/button';

interface FlashcardsSectionProps {
  readonly open: boolean;
  readonly stageId?: string;
  readonly onBackToLesson: () => void;
  readonly onOpenSourceSlide?: (slideId: string) => void;
}

export function FlashcardsSection({
  open,
  stageId,
  onBackToLesson,
  onOpenSourceSlide,
}: FlashcardsSectionProps) {
  const { session } = useAuthSession();
  const canGenerate = session?.authenticated === true && session.isAdmin && Boolean(stageId);
  const [deck, setDeck] = useState<readonly Flashcard[]>([]);
  const [round, setRound] = useState<readonly Flashcard[]>([]);
  const [position, setPosition] = useState(0);
  const [finished, setFinished] = useState(false);
  const [revealedIds, setRevealedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [results, setResults] = useState<Record<string, FlashcardResult>>({});
  const [generating, setGenerating] = useState(false);
  const [generationError, setGenerationError] = useState<string | null>(null);
  const [slideCount, setSlideCount] = useState<number | null>(null);
  const generationRef = useRef<AbortController | null>(null);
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

  useEffect(() => () => generationRef.current?.abort(), []);

  useEffect(() => {
    if (open) primaryActionRef.current?.focus({ preventScroll: true });
  }, [open, deck.length, finished, round]);

  useEffect(() => {
    if (open && revealed && focusRatingRef.current) {
      focusRatingRef.current = false;
      correctButtonRef.current?.focus({ preventScroll: true });
    }
  }, [open, revealed]);

  function startRound(cards: readonly Flashcard[]) {
    setRound(cards);
    setPosition(0);
    setFinished(false);
    setRevealedIds(new Set());
  }

  function loadDeck(cards: readonly Flashcard[], sourceCount: number | null = null) {
    setDeck(cards);
    setResults({});
    setGenerationError(null);
    setSlideCount(sourceCount);
    startRound(cards);
  }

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

  async function generateFromSlides() {
    if (!canGenerate || !stageId || generationRef.current) return;
    const controller = new AbortController();
    generationRef.current = controller;
    setGenerating(true);
    setGenerationError(null);
    try {
      const response = await fetch('/api/admin/flashcards/slides', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stageId }),
        signal: controller.signal,
      });
      const result = await response.json();
      if (controller.signal.aborted) return;
      if (!response.ok) {
        setGenerationError(result.error);
        return;
      }
      loadDeck(result.cards, result.slideCount);
    } catch {
      if (!controller.signal.aborted) setGenerationError('generation_failed');
    } finally {
      if (generationRef.current === controller) {
        generationRef.current = null;
        if (!controller.signal.aborted) setGenerating(false);
      }
    }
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
              {slideCount !== null
                ? `Classroom slides · ${deck.length} of ${slideCount} slides`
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
            <div className="flex flex-wrap gap-2">
              {canGenerate && (
                <Button
                  ref={primaryActionRef}
                  disabled={generating}
                  onClick={() => void generateFromSlides()}
                >
                  {generating ? (
                    <Loader2 className="animate-spin" aria-hidden="true" />
                  ) : (
                    <Sparkles aria-hidden="true" />
                  )}
                  {generating ? 'Generating…' : 'Generate from slides'}
                </Button>
              )}
              <Button
                ref={canGenerate ? undefined : primaryActionRef}
                variant={canGenerate ? 'outline' : 'default'}
                disabled={generating}
                onClick={() => loadDeck(SAMPLE_FLASHCARDS)}
              >
                Start sample deck
              </Button>
            </div>
            {generationError && (
              <p role="alert" className="text-sm text-destructive">
                {generationError === 'classroom_not_found'
                  ? 'The saved classroom is unavailable. Reopen it and try again.'
                  : generationError === 'no_recall_cards'
                    ? 'No study questions could be made from the saved slide text.'
                    : 'Couldn’t create the slide deck. Try again or start the sample deck.'}
              </p>
            )}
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
                      {onOpenSourceSlide && (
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
                onClick={() => loadDeck(deck, slideCount)}
              >
                Review all cards
              </Button>
              <Button variant="ghost" onClick={() => setFinished(false)}>
                Back to cards
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  setDeck([]);
                  setRound([]);
                  setSlideCount(null);
                }}
              >
                Choose another deck
              </Button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
