import { jsonrepair } from 'jsonrepair';
import { z } from 'zod';
import { callLLM } from '@/lib/ai/llm';
import type { Flashcard, FlashcardDeck } from '@/lib/classroom/flashcards';
import { createLogger } from '@/lib/logger';
import {
  collectFlashcardSlides,
  looksTruncated,
  slideTextDeck,
} from '@/lib/server/flashcard-slide-sources';
import { backgroundWorkspaceId } from '@/lib/server/model-config/runtime';
import { resolveModel } from '@/lib/server/resolve-model';
import type { AppScene } from '@/lib/types/stage';

const log = createLogger('ClassroomFlashcards');

const aiCard = z.object({
  sourceId: z.string().max(128),
  question: z.string().trim().min(8).max(220).endsWith('?'),
  answer: z.string().trim().min(2).max(240),
  excerpt: z.string().trim().min(8).max(480),
});

const aiResponse = z.object({ cards: z.array(z.unknown()) });

type AiCard = z.infer<typeof aiCard>;

/** One malformed card drops only that card; the rest of the deck still counts. */
function parseAiCards(value: unknown): AiCard[] {
  // Some models return the array of cards without its wrapper object.
  return aiResponse
    .parse(Array.isArray(value) ? { cards: value } : value)
    .cards.slice(0, 18)
    .flatMap((card) => {
      const parsed = aiCard.safeParse(card);
      return parsed.success ? [parsed.data] : [];
    });
}

const FLASHCARD_SYSTEM_PROMPT =
  'Write up to 12 short study questions from the supplied slide facts. ' +
  'Cover different slides. Prefer command, group, role, and distinction facts. ' +
  'Keep one fact per card. Write a complete question. Do not mention the slide. ' +
  'Each card must contain sourceId, question, answer, and excerpt. ' +
  'Copy the excerpt from that slide. Copy the answer from the excerpt. ' +
  'The answer should be the short name or fact that answers the question, not the whole sentence. ' +
  'Do not put the answer in the question. Return only JSON with a cards array.';

export function parseModelJson(text: string): unknown {
  // Reasoning models put their thinking ahead of the JSON, sometimes with braces in it.
  const trimmed = text
    .replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/giu, '')
    .replace(/^[\s\S]*?<\/think(?:ing)?>/iu, '')
    .trim()
    .replace(/^```(?:json)?\s*|\s*```$/gi, '');
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf('{');
    const end = trimmed.lastIndexOf('}');
    if (start < 0 || end <= start) throw new Error('Flashcard model did not return JSON');
    const body = trimmed.slice(start, end + 1);
    try {
      return JSON.parse(body);
    } catch {
      return JSON.parse(jsonrepair(body));
    }
  }
}

async function resolveFlashcardModel(ownerId?: string) {
  const { resolveGenerationLlmOverride } = await import('@/lib/server/generation/run/llm-override');
  const override = await resolveGenerationLlmOverride();
  if (override) return override;
  return resolveModel({
    stage: 'scene-content',
    workspaceId: ownerId ? await backgroundWorkspaceId(ownerId) : null,
  });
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
  generated: { cards: readonly AiCard[] },
  sources: readonly { id: string; text: string }[],
  titles: ReadonlyMap<string, string>,
): Flashcard[] {
  const byId = new Map(sources.map((source) => [source.id, source.text]));
  const questions = new Set<string>();
  const cards: Flashcard[] = [];
  for (const card of generated.cards) {
    const excerpt = card.excerpt;
    const answer = tightenAnswer(card.question, card.answer, excerpt);
    const key = card.question.toLowerCase();
    if (
      questions.has(key) ||
      /\bslide\b/iu.test(card.question) ||
      !byId.get(card.sourceId)?.includes(excerpt) ||
      !excerpt.includes(answer) ||
      looksTruncated(answer)
    ) {
      continue;
    }
    if (/\bQ\d{2,}\b|_{2,}/iu.test(card.question)) continue;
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

/** Build the shared deck once during the classroom run, using the classroom model when it is available. */
export async function buildClassroomFlashcardDeck(
  scenes: readonly AppScene[],
  signal: AbortSignal,
  ownerId?: string,
  options: {
    /** Ask once more when the model returns invalid JSON or too few grounded cards. */
    retryInvalid?: boolean;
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
  if (!slides.length) return fallbackWith('This classroom has no slide text for flashcards.');

  const sources = slides
    .map(({ id, title, text }) => ({
      id,
      title,
      text: text
        .split('\n')
        .filter((line) => !/\bQ\d{2,}\b|\(\s*unlocks?\b/iu.test(line))
        .join('\n'),
    }))
    .filter(({ text }) => text)
    .slice(0, 18)
    .map(({ id, title, text }) => ({ id, title, text: text.slice(0, 900) }));
  if (!sources.length) return fallbackWith('This classroom has no slide text for flashcards.');

  try {
    const model = await resolveFlashcardModel(ownerId);
    const titles = new Map(slides.map((source) => [source.id, source.title]));
    const attempts = options.retryInvalid ? 2 : 1;
    let problem = '';
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      // Provider failures (quota, auth, timeout) leave the loop: no retry helps.
      const callSignal = AbortSignal.any([signal, AbortSignal.timeout(120_000)]);
      const result = await callLLM(
        {
          model: model.model,
          system: problem
            ? `${FLASHCARD_SYSTEM_PROMPT} Your previous answer was unusable (${problem}). ` +
              'Return valid JSON and copy each excerpt exactly from its slide.'
            : FLASHCARD_SYSTEM_PROMPT,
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
      try {
        const cards = verifiedAiDeck(
          { cards: parseAiCards(parseModelJson(result.text)) },
          sources,
          titles,
        );
        if (cards.length >= 2) return { cards, method: 'ai' };
        problem = 'too few grounded flashcards';
      } catch (error) {
        problem = 'invalid flashcard JSON (expected {"cards": [...]})';
        log.warn('classroom flashcard model returned invalid JSON', error);
      }
      if (attempt < attempts) {
        signal.throwIfAborted();
        log.warn(`classroom model returned ${problem}; retrying once`);
      }
    }
    log.warn(`classroom model returned ${problem}; using slide-text fallback`);
    return fallbackWith(`The model returned ${problem}.`);
  } catch (error) {
    log.warn('classroom flashcard model failed; using slide-text fallback', error);
    return fallbackWith(error instanceof Error ? error.message : String(error));
  }
}
