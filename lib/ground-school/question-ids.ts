/**
 * Lesson text without the question bank showing through. The brief maps slides
 * to bank items, and models copy those items, answers included, into what the
 * learner sees and hears.
 */
const ID = String.raw`Q\d{3,4}`;
const ID_PREFIX = new RegExp(String.raw`^\s*(?:[•●▪–-]\s*)?${ID}\s*[:.–—-]\s*`);
const TRUE_FALSE = /(?:[—–:-]\s*|\bis\s+)(?:true|false)\b[\s.]*(?:\([^)]*\)[\s.]*)?$/i;
/** "(Q012, Q013)" and "(unlocks: Q012)". */
const ID_ASIDE = new RegExp(String.raw`\s*[([][^()[\]]*\b${ID}\b[^()[\]]*[)\]]`, 'g');
/** "Unlocks: Q012, Q013." anywhere in a text. */
const ID_LIST = new RegExp(
  String.raw`\s*\b(?:unlocks|teaches|covers|sources?|question ids?)\s*:?\s*${ID}(?:\s*(?:,|and|&|[–-])\s*(?:and\s+)?${ID})*\.?`,
  'gi',
);
/** "Q091 Q092 Q093", with or without commas: only bookkeeping lists ids in a row. */
const ID_RUN = new RegExp(String.raw`\b${ID}(?:(?:\s*[,;/&–-]\s*|\s+)(?:and\s+)?${ID}\b)+`, 'g');
/** "source: rsaf.gov.sg/commands" at the end of a point. */
const SOURCE_NOTE = /(?:^|\s)[([]?sources?\s*:.*$/i;
/** Talk about the bank itself, which the learner never sees. */
const BANK_TALK = /\bquestion[- ]bank\b|\bquestion ids?\b/i;
const ANY_ID = new RegExp(String.raw`\b${ID}\b`);

/**
 * A point without the "Q191:" of a copied quiz item; undefined when it gives a
 * true or false answer. References such as "(Q041)" stay: saved slides cite them.
 */
export function withoutQuizItem(point: string): string | undefined {
  if (!ID_PREFIX.test(point)) return point;
  const text = point.replace(ID_PREFIX, '').trim();
  return text && !TRUE_FALSE.test(text) ? text : undefined;
}

/** One point as a new slide may show it: no quiz item, and no reference to one. */
export function withoutQuestionId(point: string): string | undefined {
  const text = withoutQuizItem(point)
    ?.replace(ID_ASIDE, '')
    .replace(ID_LIST, '')
    .replace(ID_RUN, '')
    .replace(SOURCE_NOTE, '')
    .trim();
  if (!text || BANK_TALK.test(text)) return undefined;
  // What is left of "• Q091" is a bullet and an id, not a point.
  return /[\p{L}\p{N}]/u.test(text.replace(new RegExp(ANY_ID, 'g'), '')) ? text : undefined;
}

/** Narration without the sentences that talk about a bank item. */
export function withoutQuestionTalk(speech: string): string {
  const text = speech.replace(ID_ASIDE, '').replace(ID_LIST, '');
  if (!ANY_ID.test(text) && !BANK_TALK.test(text)) return text.trim();
  const sentences = text.match(/[^.!?]+(?:[.!?]+["'”’)]*|$)/g) ?? [text];
  const kept: string[] = [];
  let aboutItem = false;
  for (const sentence of sentences) {
    const names = ANY_ID.test(sentence) || BANK_TALK.test(sentence);
    // "Q191: True or false? ADOC runs a 24/7 centre — the answer is true."
    if (
      names ||
      (aboutItem && /\b(?:the answer is|true or false|correct answer)\b/i.test(sentence))
    ) {
      aboutItem = true;
      continue;
    }
    aboutItem = false;
    kept.push(sentence);
  }
  return kept.join('').trim();
}

/** Slide html without quiz items: whole points go, other ids are cut out. */
export function withoutQuestionIdsInHtml(html: string): string {
  return html.replace(/<(p|li)\b([^>]*)>([\s\S]*?)<\/\1>/gi, (whole, tag, attrs, inner) => {
    // Models also put every point in one paragraph, one per line.
    const lines = inner
      .split(/\n|<br\s*\/?>/i)
      .map((line: string) => line.replace(/<[^>]*>/g, '').trim())
      .filter(Boolean);
    const kept = lines.flatMap((line: string) => {
      const text = withoutQuestionId(line);
      if (!text) return [];
      return [/^[•●▪]/.test(line) && !/^[•●▪]/.test(text) ? `• ${text}` : text];
    });
    if (kept.length === lines.length && kept.every((line: string, i: number) => line === lines[i]))
      return whole;
    return kept.length ? `<${tag}${attrs}>${kept.join('\n')}</${tag}>` : '';
  });
}

const POINT_ID = new RegExp(String.raw`^\s*(?:[•●▪–-]\s*)?(${ID})\b`);

/**
 * An outline as the slide and narration writers get it. A point copied from a
 * scenario item goes whole: without its id it is still a quiz question with
 * its answer ("KPI "readiness = sorties per week" — scope gap").
 */
export function withoutQuestionIdsInOutline<
  T extends { description?: string; keyPoints?: string[] },
>(outline: T, isScenario: (id: string) => boolean = () => false): T {
  const keyPoints = outline.keyPoints
    ?.filter((point) => {
      const id = POINT_ID.exec(point)?.[1];
      return !id || !isScenario(id);
    })
    .map(withoutQuestionId)
    .filter((point): point is string => !!point);
  return {
    ...outline,
    ...(outline.description !== undefined
      ? { description: withoutQuestionTalk(outline.description) || outline.description }
      : {}),
    // An outline of quiz items only still has to say what the slide is about.
    ...(keyPoints?.length ? { keyPoints } : {}),
  };
}
