/**
 * Narration audit: for every slide of a classroom, how many narration lines
 * have stored audio that still exists.
 *
 * Generation leaves a line without audio when its TTS provider fails (a
 * MERaLiON quota or rate limit, say) and keeps going, and playback then reads
 * that line in the browser's own voice without telling anyone. The audit is
 * how an admin (or a script, or a test) sees that before learners hear it.
 */

/** What the asset store says about one stored clip. */
export type ClipCheck = 'present' | 'missing' | 'empty';

/** Checks one clip by its asset id; absent when only the document is audited. */
export type ClipChecker = (audioId: string) => Promise<ClipCheck>;

export interface NarrationSlideAudit {
  /** 1-based, in classroom order. */
  slide: number;
  sceneId: string;
  title: string;
  /** Speech lines with text: the ones playback narrates. */
  narrationLines: number;
  /** Lines that name a stored clip. */
  withAudio: number;
  /** Lines naming a clip the asset store no longer holds (or holds empty). */
  missingClips: number;
  /** Lines learners hear in the browser voice: no clip, or a missing one. */
  silentLines: number;
}

export interface NarrationAudit {
  stageId: string;
  slides: NarrationSlideAudit[];
  narrationLines: number;
  voicedLines: number;
  silentLines: number;
  /** Slides with at least one silent line, 1-based. */
  silentSlides: number[];
  /** Whether clips were checked against the asset store, not only the document. */
  clipsChecked: boolean;
}

interface SceneLike {
  id?: unknown;
  title?: unknown;
  order?: unknown;
  actions?: unknown;
}

interface SpeechLike {
  type?: unknown;
  text?: unknown;
  audioId?: unknown;
}

/** The speech lines of a scene that playback narrates (text, not blank). */
export function narratedLines(scene: SceneLike): SpeechLike[] {
  if (!Array.isArray(scene.actions)) return [];
  return (scene.actions as SpeechLike[]).filter(
    (action) =>
      typeof action === 'object' &&
      action !== null &&
      action.type === 'speech' &&
      typeof action.text === 'string' &&
      action.text.trim().length > 0,
  );
}

function sceneOrder(scene: SceneLike): number {
  return typeof scene.order === 'number' && Number.isFinite(scene.order) ? scene.order : 0;
}

/**
 * Audit a classroom's scenes. With `checkClip`, every clip a line names is
 * looked up too (a clip can be named and gone); without it, only the document
 * is read.
 */
export async function auditNarration(
  stageId: string,
  scenes: readonly SceneLike[],
  checkClip?: ClipChecker,
): Promise<NarrationAudit> {
  const ordered = [...scenes].sort((a, b) => sceneOrder(a) - sceneOrder(b));
  const slides: NarrationSlideAudit[] = [];
  for (const [index, scene] of ordered.entries()) {
    const lines = narratedLines(scene);
    const audioIds = lines
      .map((line) => line.audioId)
      .filter((id): id is string => typeof id === 'string' && id.length > 0);
    let missingClips = 0;
    if (checkClip) {
      const checks = await Promise.all(audioIds.map((id) => checkClip(id)));
      missingClips = checks.filter((check) => check !== 'present').length;
    }
    slides.push({
      slide: index + 1,
      sceneId: typeof scene.id === 'string' ? scene.id : '',
      title: typeof scene.title === 'string' && scene.title.trim() ? scene.title : '',
      narrationLines: lines.length,
      withAudio: audioIds.length,
      missingClips,
      silentLines: lines.length - audioIds.length + missingClips,
    });
  }
  const narrationLines = slides.reduce((sum, s) => sum + s.narrationLines, 0);
  const silentLines = slides.reduce((sum, s) => sum + s.silentLines, 0);
  return {
    stageId,
    slides,
    narrationLines,
    voicedLines: narrationLines - silentLines,
    silentLines,
    silentSlides: slides.filter((s) => s.silentLines > 0).map((s) => s.slide),
    clipsChecked: !!checkClip,
  };
}

/** `[4, 7, 8, 9]` → `"4, 7–9"`. */
export function formatSlideRanges(slides: readonly number[]): string {
  const sorted = [...new Set(slides)].sort((a, b) => a - b);
  const parts: string[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const start = sorted[i];
    let end = start;
    while (i + 1 < sorted.length && sorted[i + 1] === end + 1) end = sorted[++i];
    parts.push(end > start ? `${start}–${end}` : `${start}`);
  }
  return parts.join(', ');
}

/** A few words for a candidate card, or null when every narration line has audio. */
export function summarizeNarrationGaps(audit: NarrationAudit): string | null {
  if (audit.silentLines === 0) return null;
  const where =
    audit.silentSlides.length === 1
      ? `slide ${audit.silentSlides[0]}`
      : `slides ${formatSlideRanges(audit.silentSlides)}`;
  return `No audio on ${where} (${audit.silentLines} of ${audit.narrationLines} lines)`;
}

/** One sentence for an admin, or null when every narration line has audio. */
export function describeNarrationGaps(audit: NarrationAudit): string | null {
  if (audit.silentLines === 0) return null;
  const where =
    audit.silentSlides.length === 1
      ? `Slide ${audit.silentSlides[0]}`
      : `Slides ${formatSlideRanges(audit.silentSlides)}`;
  return (
    `${where}: ${audit.silentLines} of ${audit.narrationLines} narration lines have no audio, ` +
    `so learners hear the browser's voice there. Use Manage characters & voices → Regenerate lesson audio before approving.`
  );
}
