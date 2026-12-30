import { parseJsonResponse } from '@openmaic/generation';
import { z } from 'zod';
import { callLLM } from '@/lib/ai/llm';
import type { Flashcard, FlashcardDeck } from '@/lib/classroom/flashcards';
import { DEFAULT_SORTIE_TOPICS, filterQuestionBank } from '@/lib/ground-school/question-bank';
import { commandsFromBank } from '@/lib/ground-school/sortie-activity-page';
import { createLogger } from '@/lib/logger';
import {
  collectFlashcardSlides,
  isCompletePhrase,
  judgesClaim,
  slideTextDeck,
  UNIT_NAME,
} from '@/lib/server/flashcard-slide-sources';
import { backgroundWorkspaceId } from '@/lib/server/model-config/runtime';
import { resolveModel } from '@/lib/server/resolve-model';
import type { AppScene } from '@/lib/types/stage';

const log = createLogger('ClassroomFlashcards');

const MAX_AI_CARDS = 18;
const MAX_AI_ATTEMPTS = 2;
const FULL_DECK = 12;

const aiCard = z.object({
  sourceId: z.string().max(128),
  question: z.string().trim().min(8).max(220).endsWith('?'),
  answer: z.string().trim().min(2).max(240),
  excerpt: z.string().trim().min(8).max(480),
});
type AiCard = z.infer<typeof aiCard>;

const FLASHCARD_SYSTEM_PROMPT =
  'Write up to 12 short study questions from the supplied slide facts. ' +
  'Cover different slides. Prefer command, group, role, and distinction facts. ' +
  'Keep one fact per card. Write a complete question. Do not mention the slide. ' +
  'Each card must contain sourceId, question, answer, and excerpt. ' +
  'Copy the excerpt from one line of that slide text, word for word. Copy the answer from the excerpt. ' +
  'The answer should be the short name or fact that answers the question, not the whole sentence. ' +
  'Do not put the answer in the question. Return only JSON with a cards array.';

/** The usable cards of a reply: `{"cards": […]}` or the bare list, one bad card dropped on its own. */
export function parseModelCards(text: string): AiCard[] {
  const parsed = parseJsonResponse<unknown>(text);
  const list = Array.isArray(parsed) ? parsed : (parsed as { cards?: unknown } | null)?.cards;
  const whole = usableCards(Array.isArray(list) ? list : []);
  // A stray brace can end the list early. Cards hold no objects of their own,
  // so each one still reads by itself.
  const answer = text.slice(text.lastIndexOf('</think>') + 1);
  const single = usableCards(
    (answer.match(/\{[^{}]*\}/g) ?? []).map((card) => parseJsonResponse<unknown>(card)),
  );
  return single.length > whole.length ? single : whole;
}

function usableCards(list: readonly unknown[]): AiCard[] {
  return list.flatMap((card) => {
    const result = aiCard.safeParse(card);
    return result.success ? [result.data] : [];
  });
}

async function resolveFlashcardModel(ownerId?: string) {
  const { resolveGenerationLlmOverride } = await import('@/lib/server/generation/run/llm-override');
  const workspaceId = ownerId ? await backgroundWorkspaceId(ownerId) : null;
  const override = await resolveGenerationLlmOverride('scene-content', workspaceId);
  if (override) return override;
  return resolveModel({ stage: 'scene-content', workspaceId });
}

/** One line of plain text: the model may drop the bullets and line breaks it copied over. */
function plain(text: string): string {
  return text
    .replace(/(^|\n)\s*[•●▪–-]\s+/gu, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Whether the excerpt holds the phrase in whole words, whatever its case. */
function holdsPhrase(excerpt: string, phrase: string): boolean {
  const at = excerpt.toLowerCase().indexOf(phrase.toLowerCase());
  if (at < 0) return false;
  const joined = (a: string | undefined, b: string | undefined) =>
    /[\p{L}\p{N}]/u.test(a ?? '') && /[\p{L}\p{N}]/u.test(b ?? '');
  const end = at + phrase.length;
  return !joined(excerpt[at - 1], excerpt[at]) && !joined(excerpt[end - 1], excerpt[end]);
}

const acronym = (name: string) => name.match(/\(([^)]+)\)$/)?.[1] ?? name;

/** Whether the question places its answer in a command the bank puts it outside of. */
export function misplacesUnit(question: string, answer: string): boolean {
  const commands = commandsFromBank(filterQuestionBank(DEFAULT_SORTIE_TOPICS));
  const says = (text: string, name: string) =>
    holdsPhrase(text, acronym(name)) || holdsPhrase(text, name.replace(/\s*\([^)]*\)$/, ''));
  const owners = commands.filter(({ units }) => units.some(({ name }) => says(answer, name)));
  const placed = commands.filter(
    ({ name }) =>
      says(question, name) &&
      new RegExp(
        `\\b(?:under|within|in|of|which)\\s+(?:the\\s+)?(?:${acronym(name)}|${name.split(' (')[0]})\\b`,
        'i',
      ).test(question),
  );
  return owners.length > 0 && placed.length > 0 && !placed.some((one) => owners.includes(one));
}

function tightenAnswer(question: string, answer: string, excerpt: string): string {
  if (answer !== excerpt && answer.length < excerpt.length) return answer;
  const fact = excerpt.replace(/^[•–-]\s+/u, '').trim();
  if (/^(which|who)\b/iu.test(question)) {
    const subject = fact.match(/^([^:]{2,56}?)(?::|\s)/u)?.[1]?.trim();
    if (
      subject &&
      excerpt.includes(subject) &&
      !question.toLowerCase().includes(subject.toLowerCase())
    ) {
      return subject;
    }
  }
  if (/^what\b/iu.test(question)) {
    const role = fact.match(/^[^:]{2,56}:\s+(.{2,180})$/u)?.[1]?.trim();
    if (role && excerpt.includes(role)) return role;
  }
  return answer;
}

function verifiedAiDeck(
  generated: readonly AiCard[],
  sources: readonly { id: string; text: string }[],
  titles: ReadonlyMap<string, string>,
): Flashcard[] {
  const byId = new Map(sources.map((source) => [source.id, plain(source.text)]));
  const questions = new Set<string>();
  const cards: Flashcard[] = [];
  for (const card of generated) {
    if (cards.length === MAX_AI_CARDS) break;
    const excerpt = plain(card.excerpt);
    const answer = tightenAnswer(card.question, plain(card.answer), excerpt);
    const key = card.question.toLowerCase();
    if (
      questions.has(key) ||
      /\bslide\b/iu.test(card.question) ||
      !byId.get(card.sourceId)?.includes(excerpt) ||
      !holdsPhrase(excerpt, answer) ||
      !isCompletePhrase(answer) ||
      !isCompletePhrase(card.question)
    ) {
      continue;
    }
    if (/\bQ\d{2,}\b|_{2,}/iu.test(card.question)) continue;
    // "Which squadron…?" answered with a role instead of a squadron.
    if (/^(?:which|what) (?:command|group|squadron|unit)/iu.test(card.question)) {
      if (!UNIT_NAME.test(answer)) continue;
    }
    if (misplacesUnit(card.question, answer)) continue;
    if (holdsPhrase(card.question, answer)) continue;
    if (answer.length >= 5 && key.includes(answer.toLowerCase())) continue;
    questions.add(key);
    cards.push({
      id: JSON.stringify(['ai', card.sourceId, cards.length]),
      question: card.question,
      answer,
      sourceId: card.sourceId,
      slideSource: { title: titles.get(card.sourceId) ?? '', excerpt },
    });
  }
  return cards;
}

/** Fill a short deck with facts the model's cards do not already answer with. */
function toppedUp(cards: readonly Flashcard[], more: readonly Flashcard[]): Flashcard[] {
  const deck = [...cards];
  const asked = new Set(cards.map(({ answer }) => answer.toLowerCase()));
  const used = new Set(cards.map(({ slideSource }) => plain(slideSource?.excerpt ?? '')));
  for (const card of more) {
    if (deck.length >= FULL_DECK) break;
    if (asked.has(card.answer.toLowerCase()) || used.has(plain(card.slideSource?.excerpt ?? '')))
      continue;
    deck.push(card);
  }
  return deck;
}

/** Build the shared deck once during the classroom run, using the classroom model when it is available. */
export async function buildClassroomFlashcardDeck(
  scenes: readonly AppScene[],
  signal: AbortSignal,
  ownerId?: string,
  options: {
    /** Told why the deck fell back to slide text. */
    onFallback?: (reason: string) => void;
  } = {},
): Promise<FlashcardDeck> {
  const slides = collectFlashcardSlides(scenes);
  const fallback = slideTextDeck(slides);
  const fallbackWith = (reason: string) => {
    options.onFallback?.(reason);
    return fallback;
  };
  const noText = 'This classroom has no slide text for flashcards.';
  if (!slides.length) return fallbackWith(noText);

  const sources = slides
    .map(({ id, title, text }) => ({
      id,
      title,
      text: text
        .split('\n')
        .filter((line) => !/\bQ\d{2,}\b|\(\s*unlocks?\b/iu.test(line) && !judgesClaim(line))
        .join('\n'),
    }))
    .filter(({ text }) => text)
    .slice(0, 18)
    .map(({ id, title, text }) => ({ id, title, text: text.slice(0, 900) }));
  if (!sources.length) return fallbackWith(noText);

  try {
    const callSignal = AbortSignal.any([signal, AbortSignal.timeout(120_000)]);
    const model = await resolveFlashcardModel(ownerId);
    const titles = new Map(slides.map((source) => [source.id, source.title]));
    for (let attempt = 0; attempt < MAX_AI_ATTEMPTS; attempt++) {
      const result = await callLLM(
        {
          model: model.model,
          system: FLASHCARD_SYSTEM_PROMPT,
          prompt: JSON.stringify(
            sources.map(({ id, title, text }) => ({ sourceId: id, title, text })),
          ),
          maxOutputTokens: 8000,
          abortSignal: callSignal,
        },
        'scene-content',
        undefined,
        model.thinkingConfig,
        { serverManaged: model.serverManaged },
      );
      const cards = verifiedAiDeck(parseModelCards(result.text), sources, titles);
      if (cards.length >= 2) return { cards: toppedUp(cards, fallback.cards), method: 'ai' };
    }
    log.warn('classroom model returned too few grounded flashcards; using slide-text fallback');
    return fallbackWith('The model returned too few usable flashcards.');
  } catch (error) {
    log.warn('classroom flashcard model failed; using slide-text fallback', error);
    return fallbackWith(error instanceof Error ? error.message : String(error));
  }
}
