/**
 * RSAF Commands lecture slides are a title and a short list of points, which
 * the classroom shows as a numbered briefing. The generic slide prompt also
 * teaches cards and columns, and models use them, so the shape is asked for
 * here, checked with the player's own reading, and rebuilt when it is missed.
 */
import type { PPTElement } from '@openmaic/dsl';
import type { GeneratedSlideContent } from '@openmaic/generation';
import { nanoid } from 'nanoid';

import {
  joinWrappedLines,
  MAX_BRIEFING_ITEMS,
  readBriefing,
  type Briefing,
} from '@/lib/classroom/briefing';
import { withoutQuestionIdsInHtml } from '@/lib/ground-school/question-ids';

export const LECTURE_SLIDE_RULES = `# Lecture slide layout (overrides every layout rule and example above)

Return exactly two text elements on a solid background and nothing else:
1. The slide title, on one line.
2. One text element below it with 4 to 6 bullet points, one <p> per point, each starting with "• ".

Each point is one complete statement of at most 20 words. Never break a point over
several <p> elements. No shapes, lines, cards, columns, diagrams, images or tables.
No sub-headings, question IDs, quiz questions, quiz answers, sources or notes to the author.`;

function briefingOf(title: string, content: GeneratedSlideContent): Briefing | undefined {
  return readBriefing({
    title,
    content: {
      type: 'slide',
      canvas: { elements: content.elements, background: content.background as never },
    },
  });
}

/** A generated slide without question ids or quiz items on it. */
export function withoutQuizItems(content: GeneratedSlideContent): GeneratedSlideContent {
  let changed = false;
  const elements = content.elements.map((el) => {
    if (el.type !== 'text') return el;
    const html = withoutQuestionIdsInHtml(el.content);
    if (html === el.content) return el;
    changed = true;
    return { ...el, content: html };
  });
  return changed ? { ...content, elements } : content;
}

/** The points of a generated slide, as the classroom lists them. */
export function lectureSlidePoints(title: string, content: GeneratedSlideContent): string[] {
  return briefingOf(title, content)?.items ?? [];
}

/** What keeps a generated slide from being a lecture slide, or null. */
export function lectureSlideProblem(title: string, content: GeneratedSlideContent): string | null {
  const briefing = briefingOf(title, content);
  if (!briefing) return 'It used cards, columns, shapes or other elements.';
  if (briefing.items.length === 0) return 'It had no bullet points.';
  if (briefing.items.length > MAX_BRIEFING_ITEMS)
    return `It had ${briefing.items.length} lines; keep to 6 points.`;
  return null;
}

/** All text on a slide, in reading order. */
function visibleLines(elements: readonly PPTElement[]): string[] {
  return [...elements]
    .sort((a, b) => a.top - b.top || a.left - b.left)
    .flatMap((el) => {
      const html = el.type === 'text' ? el.content : el.type === 'shape' ? el.text?.content : '';
      const text = (html ?? '')
        .replace(/<\/(?:p|div|li|h[1-6])>|<br\s*\/?>/gi, '\n')
        .replace(/<[^>]*>/g, '')
        .replace(/&nbsp;/g, ' ');
      return joinWrappedLines(
        text
          .split('\n')
          .map((line) => line.replace(/\s+/g, ' ').trim())
          .filter(Boolean),
      );
    });
}

/**
 * A plain title-and-points slide with the content of a generated one. Too many
 * lines are cut to the statements among them; a slide with none to keep takes
 * the outline's key points.
 */
export function rebuildLectureSlide(
  title: string,
  content: GeneratedSlideContent,
  keyPoints: readonly string[],
): GeneratedSlideContent {
  const lines = visibleLines(content.elements)
    .map((line) => line.replace(/^[•●▪–-]\s*/, ''))
    .filter((line) => line && line !== title);
  // Card headings are short; the statements under them carry the facts.
  const statements = lines.filter((line) => line.split(' ').length > 4);
  const points = (statements.length ? statements : keyPoints.filter((point) => point.trim())).slice(
    0,
    MAX_BRIEFING_ITEMS,
  );
  const text = (value: string) => value.replace(/<[^>]*>/g, '').trim();
  const element = (top: number, height: number, html: string) =>
    ({
      id: `text_${nanoid(8)}`,
      type: 'text',
      left: 60,
      top,
      width: 880,
      height,
      rotate: 0,
      content: html,
      defaultFontName: '',
      defaultColor: '#333333',
    }) as PPTElement;
  return {
    ...content,
    background: undefined,
    elements: [
      element(50, 76, `<p style="font-size:32px;"><strong>${text(title)}</strong></p>`),
      element(
        140,
        Math.min(380, 44 * points.length),
        points.map((point) => `<p style="font-size:18px;">• ${text(point)}</p>`).join(''),
      ),
    ],
  };
}
