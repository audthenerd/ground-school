/**
 * The title and points of a lecture slide, read from its canvas. The player
 * shows them as the numbered briefing; generation uses the same reading to
 * tell a lecture slide from a card or column layout the briefing cannot show.
 */
import { Parser } from 'htmlparser2';
import type { PPTElement } from '@openmaic/dsl';

import { withoutQuestionId } from '@/lib/ground-school/question-ids';

/** More points than this do not fit one briefing at a readable size. */
export const MAX_BRIEFING_ITEMS = 8;

export interface Briefing {
  title: string;
  items: string[];
}

interface SlideLike {
  title?: string;
  content: {
    type: string;
    canvas?: {
      elements: PPTElement[];
      background?: { image?: unknown; gradient?: unknown };
      animations?: unknown[];
    };
  };
}

const BULLET = /^[•●▪]/;

function lines(html: string) {
  let text = '';
  let rich = false;
  const parser = new Parser({
    onopentag(name) {
      if (!/^(p|div|br|span|b|strong|i|em|u|section|article|ul|ol|li|h[1-6]|font)$/.test(name))
        rich = true;
      if (name === 'br') text += '\n';
      if (name === 'li') text += '\n• ';
    },
    ontext(value) {
      text += value;
    },
    onclosetag(name) {
      if (/^(p|div|section|article|li|h[1-6])$/.test(name)) text += '\n';
    },
  });
  parser.end(html);
  return rich
    ? undefined
    : joinWrappedLines(
        text
          .split(/\n|(?=[•●▪])/)
          .map((s) => s.trim())
          .filter(Boolean),
      );
}

/**
 * Put a sentence broken over several lines back together. Models wrap long
 * points by hand; a line that starts in lower case without a bullet continues
 * the one before it, unless that one ended a sentence.
 */
export function joinWrappedLines(source: readonly string[]): string[] {
  const joined: string[] = [];
  for (const line of source) {
    const previous = joined.at(-1);
    if (previous !== undefined && /^\p{Ll}/u.test(line) && !/[.:;!?]$/.test(previous)) {
      joined[joined.length - 1] = `${previous} ${line}`;
    } else {
      joined.push(line);
    }
  }
  return joined;
}

/** A rule or accent bar: a thin shape or line with no text of its own. */
function isDecoration(el: PPTElement): boolean {
  if (el.type === 'line') return el.start[0] === el.end[0] || el.start[1] === el.end[1];
  return el.type === 'shape' && !el.text?.content?.trim() && Math.min(el.width, el.height) <= 12;
}

/** Bookkeeping some slides carry for the author, such as "Unlocks: Q280, Q282". */
const AUTHOR_NOTE = /^(?:unlocks|sources?|question ids?)\s*:.*\bQ\d{2,}/i;

// Timeline actions can coexist with a briefing. CanvasArea handles active visual effects.
export function readBriefing(scene: SlideLike | null | undefined): Briefing | undefined {
  if (scene?.content.type !== 'slide' || !scene.content.canvas) return;
  const { background, animations } = scene.content.canvas;
  const elements = scene.content.canvas.elements.filter((el) => !isDecoration(el));
  if (animations?.length || !elements.length) return;
  if (background?.image || background?.gradient) return;
  const parts: string[] = [];
  const sorted = [...elements].sort((a, b) => a.top - b.top);
  for (const [index, el] of sorted.entries()) {
    const previous = sorted[index - 1];
    if (
      previous &&
      'height' in previous &&
      previous.top + previous.height > el.top &&
      Math.abs(previous.left - el.left) > previous.width * 0.8
    )
      return;
    if ((el.type !== 'text' && el.type !== 'shape') || el.rotate) return;
    const html = el.type === 'text' ? el.content : el.text?.content;
    if (html == null) return;
    if (!html.trim()) continue;
    const block = lines(html);
    if (!block) return;
    parts.push(...block);
  }
  if (!parts.length) return;
  const first = parts[0];
  const bodyOnly = BULLET.test(first) || /\(Q\d+\)$/.test(first) || first.length > 100;
  const title = bodyOnly && scene.title ? scene.title : parts.shift();
  if (!title || title.length > 110) return;
  // Preserve diagrams and multi-column compositions in the original canvas.
  if (
    elements.some((el) => el.type === 'shape') &&
    !parts.every((p) => BULLET.test(p) || /\(Q\d+\)$/.test(p))
  )
    return;
  const items = parts
    .map((p) => p.replace(/^(?:[•●▪]\s*|-\s+)/, ''))
    .filter((p) => p && !AUTHOR_NOTE.test(p))
    .flatMap((p) => withoutQuestionId(p) ?? []);
  return { title, items };
}

const TITLE_ROW = 36;
/** Point sizes, largest first, in % of the slide's width; `title` is the banner's share of the height. */
const SIZES = [
  { font: 2.1, badge: 1.65, gap: 0.55, title: TITLE_ROW },
  { font: 1.8, badge: 1.65, gap: 0.55, title: TITLE_ROW },
  { font: 1.7, badge: 1.3, gap: 0.4, title: 26 },
  { font: 1.5, badge: 1.1, gap: 0.3, title: 24 },
  { font: 1.35, badge: 1, gap: 0.2, title: 22 },
] as const;
const FOOTER_ROW = 13;

/** The largest size at which every point shows without scrolling on a 16:9 slide. */
export function briefingSize(items: readonly string[]) {
  const fits = SIZES.find(({ font, badge, gap, title }) => {
    // Average glyph of the briefing's font is ~0.54em; the badge and margins take ~16cqw.
    const perLine = 84 / (font * 0.54);
    const height = items.reduce((total, item) => {
      const text = Math.ceil(item.length / perLine) * font * 1.25;
      return total + Math.max(text, badge * 2.6) + gap * 2 + 0.1;
    }, 0.6);
    return height <= ((100 - title - FOOTER_ROW) / 100) * 56.25;
  });
  return fits ?? SIZES[SIZES.length - 1]!;
}
