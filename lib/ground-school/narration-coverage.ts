/**
 * Whether the narration of a lecture slide gets through its points.
 *
 * A lecture slide is two elements, a title and a list, and models pair one
 * line of speech with each: an opening, "let's go through them one by one",
 * and the end. The writer is asked to speak to every point, and the answer is
 * checked here by the words a point and the narration share.
 */

const STOP_WORDS = new Set(
  (
    'the and for with its are from that this which their all under within not both has have can ' +
    'into also each who what does'
  ).split(' '),
);

/** Part of a point's words that the narration must use for it to count as spoken. */
const SPOKEN = 0.5;

/** The words that carry a text, cut short so "train" and "training" meet. */
function contentWords(text: string): Set<string> {
  const words = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  return new Set(
    words
      .filter((word) => word.length > 2 && !STOP_WORDS.has(word))
      .map((word) => word.slice(0, 5)),
  );
}

/** The points of a slide that its narration leaves out. */
export function unspokenPoints(points: readonly string[], speeches: readonly string[]): string[] {
  const spoken = contentWords(speeches.join(' '));
  return points.filter((point) => {
    const words = [...contentWords(point)];
    return words.filter((word) => spoken.has(word)).length < words.length * SPOKEN;
  });
}

export const NARRATE_EVERY_POINT = `# Narrate every point

This slide's text element holds several points. After a short opening, say something about
each point, in order, in its own text object of one to three sentences. Several text objects
may point at the same elementId. Do not stop after introducing the slide, and never announce
points that you then leave out. This overrides the number of segments given above.`;

/** Asks again for a narration that left points out. */
export function missedPointsCorrection(missed: readonly string[]): string {
  return `${NARRATE_EVERY_POINT}

Your previous answer for this slide stopped early or skipped points. Write the whole
narration again, and this time include these points:
${missed.map((point) => `- ${point}`).join('\n')}`;
}
