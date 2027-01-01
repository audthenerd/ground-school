'use client';

import { useEffect, useState } from 'react';
import { cn } from '@/lib/utils';
import { useI18n } from '@/lib/hooks/use-i18n';

const WAITING_PHRASES = [
  'postulating',
  'pondering',
  'plottingCourse',
  'crossChecking',
  'scanningInstruments',
  'preparingBrief',
] as const;
const PHRASE_MS = 2_500;

// Follows the clock, so the phrase carries over when the indicator moves from
// below the question into the reply bubble.
const currentPhrase = () => Math.floor(Date.now() / PHRASE_MS) % WAITING_PHRASES.length;

/** Pulsing dots, with a changing phrase, while a reply is on its way. */
export function WaitingIndicator({
  isTeacher = false,
  showWords = false,
}: {
  readonly isTeacher?: boolean;
  readonly showWords?: boolean;
}) {
  const { t } = useI18n();
  const [phrase, setPhrase] = useState(currentPhrase);

  useEffect(() => {
    if (!showWords) return;
    const timer = window.setInterval(() => setPhrase(currentPhrase()), PHRASE_MS);
    return () => window.clearInterval(timer);
  }, [showWords]);

  return (
    <div className="flex gap-1.5 items-center py-1.5 px-1" data-testid="chat-waiting">
      {[0, 200, 400].map((delay) => (
        <span
          key={delay}
          className={cn(
            'w-1.5 h-1.5 rounded-full animate-pulse',
            isTeacher ? 'bg-primary/70' : 'bg-indigo-400/70 dark:bg-indigo-500/70',
          )}
          style={{ animationDelay: `${delay}ms` }}
        />
      ))}
      {showWords && (
        <>
          <span className="sr-only">{t('roundtable.thinking')}</span>
          <span aria-hidden="true" className="text-[11px] text-gray-500 dark:text-gray-400">
            {t(`chat.waiting.${WAITING_PHRASES[phrase]}`)}
          </span>
        </>
      )}
    </div>
  );
}
