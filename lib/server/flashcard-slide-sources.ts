import { parseFragment, type DefaultTreeAdapterTypes } from 'parse5';
import type { TextType } from '@openmaic/dsl';
import type { Flashcard, FlashcardDeck } from '@/lib/classroom/flashcards';
import type { AppScene } from '@/lib/types/stage';

const MAX_SLIDE_CHARS = 4000;

const OMIT_TAGS = new Set(['script', 'style', 'template', 'noscript']);
const HEADING_TAGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
const BLOCK_TAGS = new Set([
  'p',
  'div',
  'li',
  'br',
  'ul',
  'ol',
  'blockquote',
  'section',
  'article',
  'header',
  'footer',
  'table',
  'tr',
  'td',
  'th',
  'dt',
  'dd',
]);
const BLOCK_STYLE = /(?:^|;)\s*display\s*:\s*(?:block|flex|grid|list-item)/i;
const NON_STUDY_TEXT = new Set<TextType>([
  'title',
  'subtitle',
  'itemTitle',
  'header',
  'footer',
  'notes',
  'partNumber',
  'itemNumber',
]);

function visibleText(node: DefaultTreeAdapterTypes.ChildNode): string {
  if ('value' in node) return node.value;
  if (!('tagName' in node) || OMIT_TAGS.has(node.tagName)) return '';
  if (
    node.attrs.some(
      ({ name, value }) =>
        name === 'hidden' ||
        (name === 'style' && /(?:display\s*:\s*none|visibility\s*:\s*hidden)/i.test(value)),
    )
  ) {
    return '';
  }
  if (HEADING_TAGS.has(node.tagName)) return '\n';
  const content = node.childNodes.map(visibleText).join('');
  const block =
    BLOCK_TAGS.has(node.tagName) ||
    node.attrs.some(({ name, value }) => name === 'style' && BLOCK_STYLE.test(value));
  return block ? `\n${content}\n` : content;
}

export function flashcardSlideText(scene: AppScene) {
  if (scene.type !== 'slide' || scene.content.type !== 'slide') return null;
  const text = scene.content.canvas.elements
    .flatMap((element) =>
      element.type === 'text' &&
      (!element.textType || !NON_STUDY_TEXT.has(element.textType)) &&
      element.opacity !== 0
        ? parseFragment(element.content).childNodes.map(visibleText).join('')
        : [],
    )
    .join('\n')
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');

  return text && text.length <= MAX_SLIDE_CHARS
    ? { id: scene.id, title: scene.title.trim(), text }
    : null;
}

export type SlideSource = NonNullable<ReturnType<typeof flashcardSlideText>>;

const QUIZ_REFERENCE = /\bQ\d{2,}\b|\(\s*unlocks?\b/iu;
const CONTEXT_DEPENDENT_SUBJECT =
  /^(?:it|they|this|that|these|those|we|you|he|she|if|when|because)\b/iu;
const QUALIFIED_SUBJECT =
  /\b(?:not|never|only|rarely|sometimes|often|usually|can|could|may|might|should|must|would)\b/iu;
const UNIT_NAME =
  /(?:\b(?:Command|Group|Squadron|Sqn|Centre|Center)\b|^[A-Z0-9]{2,12}(?:\s*\([^)]+\))?$)/u;
const ROLE_VERBS =
  'improves?|reduces?|increases?|causes?|prevents?|supports?|helps?|produces?|requires?|contains?|absorbs?|stores?|includes?|provides?|reflects?|describes?|uses?|achieves?|maintains?|delivers?|operates?|commands?|protects?|governs?|keeps?|trains?|handles?|integrates?|develops?|runs?';

const LEADING_VERB = new RegExp('^(?:' + ROLE_VERBS + ')\\b', 'iu');
const DANGLING_END =
  /\b(?:of|the|a|an|and|or|for|to|in|on|at|with|by|from|into|critical|key|main)$/iu;

/** Text cut off mid-phrase, as a card title split from its body reads. */
export function looksTruncated(text: string): boolean {
  const trimmed = text.trim().replace(/[.,]$/u, '');
  return DANGLING_END.test(trimmed) || /[,(&/-]$/u.test(trimmed);
}

function readableFact(fact: string) {
  return fact
    .replace(/\s*&\s*/g, ' and ')
    .replace(/\s+/g, ' ')
    .trim();
}

function recallQuestion(subject: string, verb: string, object: string) {
  const predicate = verb.endsWith('s') ? verb : verb + 's';
  return UNIT_NAME.test(subject)
    ? 'Which command or group ' + predicate + ' ' + object + '?'
    : 'What ' + predicate + ' ' + object + '?';
}

/** Build recall questions only when the slide supplies a clear, standalone answer. */
function* cardsFromSlide(source: SlideSource): Generator<Flashcard> {
  let index = 0;
  const card = (question: string, answer: string, excerpt: string): Flashcard => {
    const id = index === 0 ? source.id : JSON.stringify([source.id, index]);
    index += 1;
    return {
      id,
      question,
      answer,
      sourceId: source.id,
      slideSource: { title: source.title, excerpt },
    };
  };

  const lines = source.text.split('\n');
  for (const [index, line] of lines.entries()) {
    const question = line.match(/^(?:question|q):\s*(.{8,200}\?)$/iu)?.[1];
    const answer = lines[index + 1]?.match(/^(?:answer|a):\s*(.{2,240})$/iu)?.[1];
    if (question && answer && !QUIZ_REFERENCE.test(question) && !QUIZ_REFERENCE.test(answer)) {
      yield card(question, answer, [line, lines[index + 1]].join('\n'));
    }
  }

  for (const excerpt of source.text.split(/\n|(?<=[.!?])\s+(?=\p{Lu})/u)) {
    if (excerpt.length < 12 || excerpt.length > 300 || QUIZ_REFERENCE.test(excerpt)) continue;
    const fact = readableFact(excerpt.replace(/^[•–-]\s+/u, '').replace(/\.$/u, ''));
    if (/[?:;!]$|^[\d\s]|\s\/\s/u.test(fact) || fact === source.title || looksTruncated(fact)) {
      continue;
    }

    const definitionLabel = fact.match(
      /^(?:definition of|meaning of) ([^,.!?:;()]{2,56}):\s+(.{12,180})$/iu,
    );
    if (definitionLabel) {
      yield card('Which term refers to ' + definitionLabel[2] + '?', definitionLabel[1], excerpt);
      continue;
    }

    const definition = fact.match(
      /^([^,.!?:;()]{2,80}?) (?:means|refers to|(?:is|are)(?= (?:an?|the) )) (.{5,180})$/iu,
    );
    const purpose = fact.match(/^([^,.!?:;()]{2,80}?) (?:is|are) used to (.{5,180})$/iu);
    const responsibility = fact.match(
      /^([^,.!?:;()]{2,80}?) (?:is|are) responsible for (.{5,180})$/iu,
    );
    const functionsAs = fact.match(/^([^,.!?:;()]{2,80}?) functions as (.{5,180})$/iu);
    // Case-sensitive: a capitalised verb is part of a name ("Tactical Air Support Group").
    const effect = fact.match(
      new RegExp('^([^,.!?:;()]{2,80}?) (' + ROLE_VERBS + ') (.{5,180})$', 'u'),
    );
    const labelled = fact.match(/^([^:.!?]{2,56}):\s+(.{5,180})$/u);
    const subject = (definition ?? purpose ?? responsibility ?? functionsAs ?? effect)?.[1];
    // A subject that opens with a verb is a predicate fragment ("Prevents misrouting of …").
    if (
      subject &&
      (CONTEXT_DEPENDENT_SUBJECT.test(subject) ||
        QUALIFIED_SUBJECT.test(subject) ||
        LEADING_VERB.test(subject) ||
        looksTruncated(subject))
    ) {
      continue;
    }

    if (definition) yield card('Which term refers to ' + definition[2] + '?', subject!, excerpt);
    else if (purpose) yield card('What is used to ' + purpose[2] + '?', subject!, excerpt);
    else if (responsibility) {
      yield card('What is ' + responsibility[1] + ' responsible for?', responsibility[2], excerpt);
    } else if (functionsAs) {
      yield card(
        (UNIT_NAME.test(functionsAs[1]) ? 'Which command or group' : 'What') +
          ' functions as ' +
          functionsAs[2] +
          '?',
        functionsAs[1],
        excerpt,
      );
    } else if (effect) {
      yield card(recallQuestion(effect[1], effect[2].toLowerCase(), effect[3]), effect[1], excerpt);
    } else if (
      labelled &&
      !/^(?:question|answer|q|a)$/iu.test(labelled[1]) &&
      !CONTEXT_DEPENDENT_SUBJECT.test(labelled[1]) &&
      !QUALIFIED_SUBJECT.test(labelled[1])
    ) {
      yield card('What is the role of ' + labelled[1] + '?', labelled[2], excerpt);
    }
  }
}

export function collectFlashcardSlides(scenes: readonly AppScene[]): SlideSource[] {
  return scenes.map(flashcardSlideText).filter((source) => source !== null);
}

const MAX_CARDS_PER_DECK = 18;
const MAX_CARDS_PER_SLIDE = 4;

export function slideTextDeck(slides: readonly SlideSource[]): FlashcardDeck {
  const questions = new Set<string>();
  const cardsBySlide = slides.map((slide) => {
    const cards: Flashcard[] = [];
    for (const card of cardsFromSlide(slide)) {
      const key = card.question.toLowerCase();
      if (questions.has(key) || looksTruncated(card.answer)) continue;
      questions.add(key);
      cards.push(card);
      if (cards.length === MAX_CARDS_PER_SLIDE) break;
    }
    return cards;
  });

  // Give each source a turn before using another card from the same slide.
  const cards: Flashcard[] = [];
  for (let index = 0; index < MAX_CARDS_PER_SLIDE; index++) {
    for (const slideCards of cardsBySlide) {
      if (slideCards[index]) cards.push(slideCards[index]);
      if (cards.length === MAX_CARDS_PER_DECK) return { cards, method: 'slide-text' };
    }
  }
  return { cards, method: 'slide-text' };
}
