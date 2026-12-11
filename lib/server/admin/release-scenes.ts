/**
 * Ordered scene list of the released classroom, for admin progress views.
 */
import type { ProgressScene } from '@/lib/admin/learner-progress';
import { getOwnerScopedDocumentStore } from '@/lib/server/agent-runtime/owner-scoped-documents';
import type { OwnerPrincipal } from '@/lib/server/identity/types';

/**
 * Load the scenes of a released stage in classroom order. Course reads are
 * capability-by-id, so the admin's own principal can read the shared release.
 * Returns an empty list when the stage cannot be read.
 */
export async function loadReleaseScenes(
  principal: OwnerPrincipal,
  stageId: string,
): Promise<ProgressScene[]> {
  try {
    const store = await getOwnerScopedDocumentStore(principal);
    const document = await store.loadDocument(stageId);
    if (!document) return [];
    return document.scenes.map((scene, i) => ({
      id: scene.id,
      type: scene.type,
      title: scene.title?.trim() || `Scene ${i + 1}`,
    }));
  } catch (error) {
    console.warn('[admin-learners] failed to load release scenes', error);
    return [];
  }
}
