import type { StatelessChatRequest } from '@/lib/types/chat';
import { readBriefing } from '@/lib/classroom/briefing';

/** About 6,000 tokens: far above a real lesson, and small beside a model's window. */
const MAX_CHARS = 24_000;

/**
 * What every slide of the lesson says. An answer must not depend on the
 * director having read the right scene: models skip that step, and the agent
 * then guesses. Quizzes and probe packs are left out, so no answer leaks.
 */
export function buildLessonSlidesEvidence(
  body: Pick<StatelessChatRequest, 'storeState'>,
): string | undefined {
  const slides = [...body.storeState.scenes]
    .sort((a, b) => a.order - b.order)
    .flatMap((scene, index) => {
      const briefing = scene.type === 'slide' ? readBriefing(scene as never) : undefined;
      if (!briefing?.items.length) return [];
      return [
        [`Slide ${index + 1}: ${briefing.title}`, ...briefing.items.map((item) => `- ${item}`)]
          .join('\n')
          .replace(/</g, '\\u003c'),
      ];
    });
  if (!slides.length) return undefined;
  let text = '';
  for (const slide of slides) {
    if (text.length + slide.length > MAX_CHARS) break;
    text += `${slide}\n\n`;
  }
  return [
    'Slides of the whole lesson (source=request_start_snapshot):',
    text.trim(),
    'Answer lesson questions from these slides. They win over the instruction above, the conversation so far and your own knowledge. If they do not say, tell the learner the lesson does not cover it. Never say a slide states something it does not, and never guess what an acronym stands for.',
  ].join('\n\n');
}
