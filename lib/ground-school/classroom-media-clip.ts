/**
 * Classroom-media narration clips: the `/api/classroom-media/<stage>/media|audio/<file>`
 * references the agent runtime wrote before scene TTS stored allocated asset ids.
 *
 * Playback still fetches those paths, so a file that is still on disk is present
 * narration even though the asset store has never seen it. The audit uses this
 * check so a candidate card does not warn about clips learners can already hear.
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';

import type { ClipCheck } from './narration-audit';

const CLASSROOM_MEDIA_PATH = /^\/api\/classroom-media\/([^/]+)\/(media|audio)\/([^/]+)$/;

export interface ClassroomMediaClipFile {
  folder: 'media' | 'audio';
  fileName: string;
}

/**
 * The file a speech reference names, when it names one of `stageId`'s own
 * classroom-media clips. Relative paths only: that is the shape the agent
 * runtime persisted.
 */
export function parseClassroomMediaClip(
  audioId: string,
  stageId: string,
): ClassroomMediaClipFile | null {
  if (!audioId.includes('/api/classroom-media/')) return null;
  let pathname: string;
  try {
    pathname = new URL(audioId, 'http://localhost').pathname;
  } catch {
    return null;
  }
  const match = CLASSROOM_MEDIA_PATH.exec(pathname);
  if (!match) return null;
  let classroomId: string;
  let fileName: string;
  try {
    classroomId = decodeURIComponent(match[1]!);
    fileName = decodeURIComponent(match[3]!);
  } catch {
    return null;
  }
  if (classroomId !== stageId) return null;
  if (fileName === '.' || fileName === '..' || /[/\\\0]/.test(fileName)) return null;
  return { folder: match[2] as 'media' | 'audio', fileName };
}

/**
 * Whether a classroom-media clip still exists on disk. Null when `audioId` is
 * not a classroom-media path for this stage, so the caller can keep looking.
 */
export async function checkClassroomMediaClip(
  stageId: string,
  audioId: string,
  classroomsDir: string,
): Promise<ClipCheck | null> {
  const parsed = parseClassroomMediaClip(audioId, stageId);
  if (!parsed) return null;
  let classroomRoot: string;
  try {
    classroomRoot = await fs.realpath(path.join(classroomsDir, stageId));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 'missing';
    throw error;
  }
  try {
    const realPath = await fs.realpath(path.join(classroomRoot, parsed.folder, parsed.fileName));
    if (!realPath.startsWith(classroomRoot + path.sep)) return 'missing';
    const stat = await fs.stat(realPath);
    if (!stat.isFile()) return 'missing';
    return stat.size > 0 ? 'present' : 'empty';
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 'missing';
    throw error;
  }
}
