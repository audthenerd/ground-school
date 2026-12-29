import { Parser } from 'htmlparser2';
import type { PPTElement, SlideBackground } from '@openmaic/dsl';
import type { Scene } from '@/lib/types/stage';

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
    : text
        .split(/\n|(?=[•●▪])/)
        .map((s) => s.trim())
        .filter(Boolean);
}

export interface BriefingCanvas {
  elements: readonly PPTElement[];
  background?: SlideBackground;
  animations?: readonly unknown[];
}

/** The title and bullets of a slide laid out as one, or undefined for cards, columns and diagrams. */
export function readBriefingCanvas(canvas: BriefingCanvas, sceneTitle?: string) {
  const { elements, background, animations } = canvas;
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
  const bodyOnly = /^[•●▪]/.test(first) || /\(Q\d+\)$/.test(first) || first.length > 100;
  const title = bodyOnly && sceneTitle ? sceneTitle : parts.shift();
  if (!title || title.length > 110) return;
  // Preserve diagrams and multi-column compositions in the original canvas.
  if (
    elements.some((el) => el.type === 'shape') &&
    !parts.every((p) => /^[•●▪]/.test(p) || /\(Q\d+\)$/.test(p))
  )
    return;
  const items = parts.map((p) => p.replace(/^(?:[•●▪]\s*|-\s+)/, '')).filter(Boolean);
  return { title, items };
}

// Timeline actions can coexist with a briefing. CanvasArea handles active visual effects.
export function readBriefing(scene: Scene | null) {
  if (scene?.content.type !== 'slide') return;
  return readBriefingCanvas(scene.content.canvas, scene.title);
}
