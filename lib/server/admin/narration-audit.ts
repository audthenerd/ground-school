/**
 * The narration audit of a stored classroom: its scenes from the document
 * store, each clip they name looked up in the asset store under the course
 * owner's partitions, then on disk when the line still names a classroom-media
 * path (see `lib/ground-school/narration-audit.ts`).
 */
import {
  auditNarration,
  type ClipCheck,
  type NarrationAudit,
} from '@/lib/ground-school/narration-audit';
import { checkClassroomMediaClip } from '@/lib/ground-school/classroom-media-clip';
import { assetReferencePrincipalsForOwner } from '@/lib/persistence/owner-assets';
import { getServerPersistenceProvider } from '@/lib/persistence/server-provider';
import { readStageMeta } from '@/lib/persistence/stage-meta';
import { getOwnerScopedDocumentStore } from '@/lib/server/agent-runtime/owner-scoped-documents';
import { CLASSROOMS_DIR } from '@/lib/server/classroom-storage';
import type { OwnerPrincipal } from '@/lib/server/identity/types';

/**
 * Audit one classroom. `reader` reads the document (course reads are
 * capability-by-id); clips are checked under the owner `stage_meta` names,
 * the partition generation stored them in. Null when the course is not there.
 */
export async function auditStoredClassroomNarration(
  reader: string | OwnerPrincipal,
  stageId: string,
): Promise<NarrationAudit | null> {
  const store = await getOwnerScopedDocumentStore(reader);
  const document = await store.loadDocument(stageId);
  if (!document) return null;

  const { pool, assetStore } = await getServerPersistenceProvider(process.env.DATABASE_URL ?? '');
  const meta = await readStageMeta(pool, stageId);
  const principals = assetReferencePrincipalsForOwner(meta?.ownerId ?? null).map((key) => ({
    key,
  }));
  const checkClip = async (audioId: string): Promise<ClipCheck> => {
    for (const principal of principals) {
      const identity = await assetStore.identify(principal, audioId);
      if (identity) return identity.byteLength > 0 ? 'present' : 'empty';
    }
    return (await checkClassroomMediaClip(stageId, audioId, CLASSROOMS_DIR)) ?? 'missing';
  };
  return auditNarration(stageId, document.scenes, checkClip);
}
