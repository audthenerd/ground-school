import type { NextRequest } from 'next/server';
import { isServerPersistenceConfigured } from '@/lib/config/feature-flags';
import type { AppDocumentOutline } from '@/lib/document-store/persistence-types';
import { getOwnerScopedDocumentStore } from '@/lib/server/agent-runtime/owner-scoped-documents';
import { ownerJson, ownerNotFound } from '@/lib/server/agent-runtime/route-response';
import { collectFlashcardSlides, slideTextDeck } from '@/lib/server/flashcard-slide-sources';
import { withRequestOwner } from '@/lib/server/identity/with-owner';

export const runtime = 'nodejs';

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!isServerPersistenceConfigured()) return new Response('Not found', { status: 404 });

  return withRequestOwner(request, async (principal, headers) => {
    headers.set('Cache-Control', 'private, no-store');
    const { id } = await params;
    const store = await getOwnerScopedDocumentStore(principal);
    const source = await store.readClassroomFlashcards(id);
    if (!source) return ownerNotFound(headers);
    if ('deck' in source) return ownerJson({ deck: source.deck }, 200, headers);

    const { document } = source;
    const outline = document.outline as AppDocumentOutline | undefined;
    if (outline?.producer === 'server-job' && outline.generationComplete === false) {
      return ownerJson({ pending: true }, 200, headers);
    }
    const deck = slideTextDeck(collectFlashcardSlides(document.scenes));
    return ownerJson({ deck }, 200, headers);
  });
}
