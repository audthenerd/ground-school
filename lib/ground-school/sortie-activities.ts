/**
 * The RSAF Commands sortie's single activity scene, varied per course.
 *
 * Each sortie has exactly one interactive scene. Left to the model, it is
 * almost always the same hierarchy diagram, so the format is assigned here:
 * one option from the level's list, picked from the course's slide titles.
 * The pick is a pure function of the outline, so normalizing twice (the
 * outline step and the run engine both do) gives the same activity.
 */
import type { AssessmentLevel } from '@/lib/ground-school/assessment-level';
import type { SceneOutline, WidgetOutline } from '@/lib/types/generation';

export interface SortieActivityVariant {
  readonly id: string;
  readonly widgetType: 'diagram' | 'game';
  readonly diagramType?: NonNullable<WidgetOutline['diagramType']>;
  readonly gameType?: NonNullable<WidgetOutline['gameType']>;
  /** Used when the model's title names a different format. */
  readonly title: string;
  /** Title words that already fit this format. */
  readonly titleFits: RegExp;
  /** Added to the scene description; the activity generator reads it. */
  readonly directive: string;
}

const GROUNDING =
  'Use only facts taught in this lesson from the RSAF Commands question bank. ' +
  'Do not invent unit names, squadron numbers, platforms, procedures, timings or any operational detail.';

/** Starts every directive, so a second normalization can tell it is already there. */
export const ACTIVITY_FORMAT_MARKER = 'Activity format:';

function variant(v: Omit<SortieActivityVariant, 'directive'> & { readonly format: string }) {
  const { format, ...rest } = v;
  return {
    ...rest,
    directive: `${ACTIVITY_FORMAT_MARKER} ${format} This replaces any other format named above. ${GROUNDING}`,
  } satisfies SortieActivityVariant;
}

const HIERARCHY = variant({
  id: 'hierarchy-diagram',
  widgetType: 'diagram',
  diagramType: 'hierarchy',
  title: 'RSAF Commands Structure',
  titleFits: /\b(structure|hierarchy|diagram|map|tree|org(anisation|anization)?)\b/i,
  format:
    'a hierarchy diagram of the commands and their groups, revealed step by step, with a short check at each step.',
});

const MINDMAP = variant({
  id: 'mindmap-diagram',
  widgetType: 'diagram',
  diagramType: 'mindmap',
  title: 'RSAF Commands Mind Map',
  titleFits: /\b(mind ?map|map|diagram|overview)\b/i,
  format:
    'a mind map with the RSAF at the centre and each command as a branch; selecting a branch reveals its role and groups.',
});

const SYSTEM = variant({
  id: 'system-diagram',
  widgetType: 'diagram',
  diagramType: 'system',
  title: 'How the Commands Work Together',
  titleFits: /\b(system|together|relationships?|connections?|flow|diagram|map)\b/i,
  format:
    'a system diagram showing how the commands relate to and support each other; selecting a link explains that relationship.',
});

const CARD_MATCH = variant({
  id: 'card-match',
  widgetType: 'game',
  gameType: 'card',
  title: 'Match the Role to the Command',
  titleFits: /\b(match(ing)?|cards?|pairs?)\b/i,
  format:
    'a card-matching game: the learner pairs each role or group with the command it belongs to, with feedback on every pair and a score at the end.',
});

const LOOK_ALIKE_MATCH = variant({
  id: 'look-alike-match',
  widgetType: 'game',
  gameType: 'card',
  title: 'Tell the Look-Alikes Apart',
  titleFits: /\b(match(ing)?|cards?|look-?alikes?|apart|distinguish|vs\.?|versus)\b/i,
  format:
    'a card-matching game on commands that are easy to confuse (such as ADOC and APGC): the learner sorts each responsibility to the right one and sees why the other is wrong.',
});

const SORTING = variant({
  id: 'sorting-puzzle',
  widgetType: 'game',
  gameType: 'puzzle',
  title: 'Sort It Into the Right Command',
  titleFits: /\b(sort(ing)?|puzzle|drag|place|group(ing)?)\b/i,
  format:
    'a drag-and-drop sorting puzzle: the learner drags each role, group or responsibility into the command it belongs to, then checks the result.',
});

const STRATEGY_APPLY = variant({
  id: 'command-scenario',
  widgetType: 'game',
  gameType: 'strategy',
  title: 'Scenario: Which Command Handles It?',
  titleFits: /\b(scenario|decision|decide|which command|handles?|choose)\b/i,
  format:
    'a short decision game: each round states a need, the learner picks the command or group that meets it, and sees the consequence of the choice.',
});

const STRATEGY_EVALUATE = variant({
  id: 'decision-scenario',
  widgetType: 'game',
  gameType: 'strategy',
  title: 'Scenario: Make and Justify the Call',
  titleFits: /\b(scenario|decision|decide|justify|call|choose)\b/i,
  format:
    'a decision game: each round presents a situation, the learner chooses an approach and a justification, and sees how the choice holds up against what the lesson taught.',
});

export const SORTIE_ACTIVITY_VARIANTS: Readonly<
  Record<AssessmentLevel, readonly SortieActivityVariant[]>
> = {
  L1: [HIERARCHY, MINDMAP, CARD_MATCH, SORTING],
  L2: [STRATEGY_APPLY, SYSTEM, LOOK_ALIKE_MATCH],
  L3: [STRATEGY_EVALUATE, SYSTEM, SORTING],
};

/** Words that name some activity format; a title with one that doesn't fit is replaced. */
const FORMAT_WORDS =
  /\b(diagram|map|mind ?map|hierarchy|tree|chart|flow|game|puzzle|match(ing)?|cards?|sort(ing)?|scenario|simulation|quiz)\b/i;

/** FNV-1a over a string: small, stable across runtimes. */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Pick the level's activity for a course from its slide titles. */
export function pickSortieActivity(
  slideTitles: readonly string[],
  level: AssessmentLevel,
): SortieActivityVariant {
  const options = SORTIE_ACTIVITY_VARIANTS[level];
  return options[hash(slideTitles.join('\n')) % options.length];
}

/** Rewrite one interactive outline to the assigned activity format. */
export function applySortieActivity(
  outline: SceneOutline,
  activity: SortieActivityVariant,
): SceneOutline {
  const source = outline.widgetOutline ?? {};
  const widgetOutline: WidgetOutline = {
    concept: source.concept?.trim() || 'RSAF Commands relationships',
  };
  if (activity.widgetType === 'diagram') {
    widgetOutline.diagramType = activity.diagramType;
    // The model's planned nodes are kept for diagrams; they are bank facts.
    if (outline.widgetType === 'diagram' && source.nodes?.length) {
      widgetOutline.nodes = source.nodes;
      if (source.nodeCount) widgetOutline.nodeCount = source.nodeCount;
    }
  } else {
    widgetOutline.gameType = activity.gameType;
  }

  const description = (outline.description ?? '').trim();
  const base = description.includes(ACTIVITY_FORMAT_MARKER)
    ? description.slice(0, description.indexOf(ACTIVITY_FORMAT_MARKER)).trim()
    : description;
  const title = outline.title?.trim() ?? '';
  const titleFits = title && (!FORMAT_WORDS.test(title) || activity.titleFits.test(title));

  return {
    ...outline,
    title: titleFits ? title : activity.title,
    description: base ? `${base}\n\n${activity.directive}` : activity.directive,
    widgetType: activity.widgetType,
    widgetOutline,
  };
}
