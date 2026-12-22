/**
 * Move a classroom's leftover classroom-media narration into the asset pool.
 *
 * Agent TTS used to persist clips as `/api/classroom-media/<stage>/media/tts-…`
 * files and stamp that path on `audioId` and `audioUrl`. Generation now stores
 * allocated ids. This reads each named file, stores it in the course owner's
 * partition, rewrites the speech line to that id, and drops `audioUrl`. A line
 * whose file is gone is left as it was.
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';

import { parseClassroomMediaClip } from '@/lib/ground-school/classroom-media-clip';
import { getServerPersistenceProvider } from '@/lib/persistence/server-provider';
import { readStageMeta } from '@/lib/persistence/stage-meta';
import { putSceneBringingCurrent } from '@/lib/server/agent-runtime/document-writes';
import { getOwnerScopedDocumentStore } from '@/lib/server/agent-runtime/owner-scoped-documents';
import { CLASSROOMS_DIR, classroomMediaMimeType } from '@/lib/server/classroom-storage';
import { storeGeneratedAsset } from '@/lib/server/store-generated-asset';
import type { SpeechAction } from '@/lib/types/action';
import type { Scene } from '@/lib/types/stage';

export interface ImportClassroomNarrationResult {
  stageId: string;
  imported: number;
  rewritten: number;
  missing: number;
  skipped: number;
}

function clipRef(action: SpeechAction & { audioUrl?: string }): string | undefined {
  if (typeof action.audioId === 'string' && action.audioId) return action.audioId;
  if (typeof action.audioUrl === 'string' && action.audioUrl) return action.audioUrl;
  return undefined;
}

/**
 * Import one classroom's classroom-media narration clips. Null when the course
 * is not there.
 */
export async function importClassroomNarration(
  stageId: string,
): Promise<ImportClassroomNarrationResult | null> {
  const { pool } = await getServerPersistenceProvider(process.env.DATABASE_URL ?? '');
  const meta = await readStageMeta(pool, stageId);
  if (!meta || meta.deletedAt) return null;

  const store = await getOwnerScopedDocumentStore(meta.ownerId);
  const document = await store.loadDocument(stageId);
  if (!document) return null;

  let classroomRoot: string | null;
  try {
    classroomRoot = await fs.realpath(path.join(CLASSROOMS_DIR, stageId));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    classroomRoot = null;
  }

  const allocated = new Map<string, string | null>();
  const result: ImportClassroomNarrationResult = {
    stageId,
    imported: 0,
    rewritten: 0,
    missing: 0,
    skipped: 0,
  };

  const assetFor = async (folder: string, fileName: string): Promise<string | null> => {
    const key = `${folder}/${fileName}`;
    const cached = allocated.get(key);
    if (cached !== undefined) return cached;
    let assetId: string | null = null;
    try {
      if (!classroomRoot) throw Object.assign(new Error('missing'), { code: 'ENOENT' });
      const realPath = await fs.realpath(path.join(classroomRoot, folder, fileName));
      if (!realPath.startsWith(classroomRoot + path.sep)) {
        throw Object.assign(new Error('missing'), { code: 'ENOENT' });
      }
      const bytes = await fs.readFile(realPath);
      const mimeType = classroomMediaMimeType(path.extname(realPath)) ?? 'application/octet-stream';
      const stored = await storeGeneratedAsset({
        ownerId: meta.ownerId,
        stageId,
        bytes,
        mimeType,
        kind: 'audio',
      });
      if (stored.status === 'refused') {
        throw new Error('The asset store has no room for the classroom narration.');
      }
      assetId = stored.assetId;
      result.imported += 1;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      result.missing += 1;
    }
    allocated.set(key, assetId);
    return assetId;
  };

  for (const scene of document.scenes) {
    let changed = false;
    for (const action of scene.actions ?? []) {
      if (action.type !== 'speech') continue;
      const speech = action as SpeechAction & { audioUrl?: string };
      const ref = clipRef(speech);
      if (!ref) {
        result.skipped += 1;
        continue;
      }
      const parsed =
        parseClassroomMediaClip(speech.audioId ?? '', stageId) ??
        parseClassroomMediaClip(speech.audioUrl ?? '', stageId);
      if (!parsed) {
        result.skipped += 1;
        continue;
      }
      const assetId = await assetFor(parsed.folder, parsed.fileName);
      if (!assetId) continue;
      speech.audioId = assetId;
      delete speech.audioUrl;
      result.rewritten += 1;
      changed = true;
    }
    if (changed) await putSceneBringingCurrent(store, stageId, scene as Scene);
  }

  return result;
}
