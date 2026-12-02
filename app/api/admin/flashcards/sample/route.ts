import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { callLLM } from '@/lib/ai/llm';
import { FLASHCARD_NOTES, type Flashcard } from '@/lib/classroom/flashcards';
import { adminForbiddenResponse, isAdminPrincipal } from '@/lib/server/identity/require-admin';
import { withRequestOwner } from '@/lib/server/identity/with-owner';
import { resolveModel } from '@/lib/server/resolve-model';

export const runtime = 'nodejs';

const responseSchema = z.object({
  cards: z
    .array(
      z.object({
        sourceId: z.enum(FLASHCARD_NOTES.map((note) => note.id)),
        question: z.string().trim().min(1).max(220),
        answer: z.string().trim().min(1).max(350),
      }),
    )
    .length(FLASHCARD_NOTES.length),
});

export async function POST(request: NextRequest) {
  return withRequestOwner(request, async (principal, headers) => {
    if (!isAdminPrincipal(principal)) return adminForbiddenResponse(headers);
    if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') {
      return NextResponse.json({ error: 'unsupported_media_type' }, { status: 415, headers });
    }

    try {
      // This preview uses only the built-in study notes. It never reads a course
      // document or takes source material or model settings from the request.
      const model = await resolveModel({ stage: 'scene-content', workspaceId: principal.ownerId });
      const result = await callLLM(
        {
          model: model.model,
          system:
            'Write one short free-recall flashcard from each supplied study note. Use only the notes. ' +
            'Return JSON with a cards array. Each card must contain sourceId, question, and answer. ' +
            'Do not include the answer in the question or introduce new facts.',
          prompt: JSON.stringify(
            FLASHCARD_NOTES.map(({ id, title, answer }) => ({ sourceId: id, title, text: answer })),
          ),
          maxOutputTokens: 1600,
          abortSignal: request.signal,
        },
        'scene-content',
        undefined,
        model.thinkingConfig,
        { serverManaged: model.serverManaged },
      );
      const json = result.text.trim().replace(/^```(?:json)?\s*|\s*```$/gi, '');
      const { cards: generated } = responseSchema.parse(JSON.parse(json));
      const questionKeys = generated.map((card) => card.question.toLowerCase());
      if (
        new Set(generated.map((card) => card.sourceId)).size !== FLASHCARD_NOTES.length ||
        new Set(questionKeys).size !== FLASHCARD_NOTES.length
      ) {
        throw new Error('Duplicate sample cards');
      }
      const cards: Flashcard[] = generated.map((card) => ({ ...card, id: card.sourceId }));
      return NextResponse.json({ cards }, { headers });
    } catch {
      return NextResponse.json({ error: 'sample_generation_failed' }, { status: 502, headers });
    }
  });
}
