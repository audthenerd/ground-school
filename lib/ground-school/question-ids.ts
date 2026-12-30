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
  return withoutQuizItem(point)?.replace(ID_ASIDE, '').replace(ID_LIST, '').trim() || undefined;
}

/** Narration without the sentences that talk about a bank item. */
export function withoutQuestionTalk(speech: string): string {
  const text = speech.replace(ID_ASIDE, '').replace(ID_LIST, '');
  if (!ANY_ID.test(text)) return text.trim();
  const sentences = text.match(/[^.!?]+(?:[.!?]+["'”’)]*|$)/g) ?? [text];
  const kept: string[] = [];
  let aboutItem = false;
  for (const sentence of sentences) {
    const names = ANY_ID.test(sentence);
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

/** Slide html without quiz items: whole paragraphs go, other ids are cut out. */
export function withoutQuestionIdsInHtml(html: string): string {
  if (!ANY_ID.test(html)) return html;
  return html.replace(/<(p|li)\b([^>]*)>([\s\S]*?)<\/\1>/gi, (whole, tag, attrs, inner) => {
    const text = inner.replace(/<[^>]*>/g, '');
    if (!ANY_ID.test(text)) return whole;
    const kept = withoutQuestionId(text);
    if (!kept) return '';
    const bullet = /^\s*[•●▪]/.test(text) && !/^[•●▪]/.test(kept) ? '• ' : '';
    return `<${tag}${attrs}>${bullet}${kept}</${tag}>`;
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
