/**
 * Assessor-only content, removed from course reads by anyone but the course's
 * owner or an admin.
 *
 * Course reads are capability-by-id (see `owner-bound-document-store.ts`), so
 * a learner who opens the live classroom downloads the same scenes the admin
 * authored. Hiding the rubric in the UI is not enough: it would still be in
 * the JSON the learner's browser receives, in the Downloads export, and in
 * whatever an agent run reads on the learner's behalf.
 */

interface ProbeLike {
  goodLooksLike?: unknown;
  notesForAssessor?: unknown;
  [key: string]: unknown;
}

interface SceneLikeWithContent {
  content?: unknown;
  [key: string]: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function redactProbe(probe: unknown): unknown {
  if (!isRecord(probe)) return probe;
  const { goodLooksLike: _rubric, notesForAssessor: _notes, ...rest } = probe as ProbeLike;
  // `goodLooksLike` is required by the DSL type; keep the key, empty.
  return { ...rest, goodLooksLike: '' };
}

/** One scene with its assessor-only fields removed; other scenes pass through untouched. */
export function redactAssessorScene<T>(scene: T): T {
  if (!isRecord(scene)) return scene;
  const content = (scene as SceneLikeWithContent).content;
  if (!isRecord(content) || content.type !== 'probe_pack' || !Array.isArray(content.probes)) {
    return scene;
  }
  return {
    ...scene,
    content: { ...content, probes: content.probes.map(redactProbe) },
  } as T;
}

/** Every scene of a list, redacted (see {@link redactAssessorScene}). */
export function redactAssessorScenes<T>(scenes: readonly T[]): T[] {
  return scenes.map(redactAssessorScene);
}
