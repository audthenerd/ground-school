import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getOwnerScopedDocumentStore } from '@/lib/server/agent-runtime/owner-scoped-documents';
import { flashcardFromSlide, flashcardSlideText } from '@/lib/server/flashcard-slide-sources';
import { adminForbiddenResponse, isAdminPrincipal } from '@/lib/server/identity/require-admin';
import { withRequestOwner } from '@/lib/server/identity/with-owner';

export const runtime = 'nodejs';
const requestSchema = z.object({ stageId: z.string().min(1).max(128) }).strict();

export async function POST(request: NextRequest) {
  return withRequestOwner(request, async (principal, headers) => {
    if (!isAdminPrincipal(principal)) return adminForbiddenResponse(headers);
    const fail = (status: number, error: string) =>
      NextResponse.json({ error }, { status, headers });
    if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') {
      return fail(415, 'unsupported_media_type');
    }
    const input = requestSchema.safeParse(await request.json().catch(() => null));
    if (!input.success) return fail(400, 'invalid_request');
    const { stageId } = input.data;

    try {
      const store = await getOwnerScopedDocumentStore(principal);
      const document = await store.loadDocument(stageId);
      if (!document) return fail(404, 'classroom_not_found');

      const slides = document.scenes.filter((scene) => scene.type === 'slide');
      const cards = slides.flatMap((scene) => {
        const source = flashcardSlideText(scene);
        const card = source && flashcardFromSlide(source);
        return card ? [card] : [];
      });
      if (cards.length === 0) return fail(422, 'no_recall_cards');
      return NextResponse.json({ cards, slideCount: slides.length }, { headers });
    } catch {
      return fail(500, 'generation_failed');
    }
  });
}
