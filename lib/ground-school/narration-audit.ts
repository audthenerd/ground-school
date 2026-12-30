/**
 * Narration audit: for every slide of a classroom, how many narration lines
 * have stored audio that still exists.
 *
 * Generation leaves a line without audio when its TTS provider fails (a
 * MERaLiON quota or rate limit, say) and keeps going, and playback then reads
 * that line in the browser's own voice without telling anyone. The audit is
 * how an admin (or a script, or a test) sees that before learners hear it.
 *
 * Lines voiced since generation started recording it also name the provider
 * that voiced them (`audioProvider`), so the audit can tell a classroom whose
 * later slides fell back from MERaLiON to ElevenLabs's default voice.
 *
 * A clip is present when the asset store holds it, or when the line still
 * names a classroom-media file that is on disk. Agent TTS used to persist
 * those paths, and playback still fetches them.
 */

/** What a clip lookup says about one stored clip. */
export type ClipCheck = 'present' | 'missing' | 'empty';

/** Checks one clip by its stored id; absent when only the document is audited. */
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
  /** Lines naming a clip that is gone from the asset store and from disk (or empty). */
  missingClips: number;
  /** Lines learners hear in the browser voice: no clip, or a missing one. */
  silentLines: number;
  /** Lines with audio, by the provider that voiced them (when it was recorded). */
  providers: Record<string, number>;
}

export interface NarrationAudit {
  stageId: string;
  slides: NarrationSlideAudit[];
  narrationLines: number;
  voicedLines: number;
  silentLines: number;
  /** Slides with at least one silent line, 1-based. */
  silentSlides: number[];
  /** Lecture slides with no narration line at all, 1-based: they play in silence. */
  unnarratedSlides: number[];
  /** Whether clips were checked against storage, not only the document. */
  clipsChecked: boolean;
  /** Lines with audio, by the provider that voiced them (when it was recorded). */
  providers: Record<string, number>;
  /** The provider that voiced the most lines (ties: the earliest), or null when none was recorded. */
  mainProvider: string | null;
  /** Slides with a line voiced by another provider than `mainProvider`, 1-based. */
  otherVoiceSlides: number[];
}

interface SceneLike {
  id?: unknown;
  type?: unknown;
  title?: unknown;
  order?: unknown;
  actions?: unknown;
}

export interface SkippedSceneAudit {
  /** 1-based position in the original outline. */
  position: number;
  title: string;
  type: string;
}

/** Everything a finished candidate can still need, on top of the narration audit. */
export interface CandidateAudit extends NarrationAudit {
  /** Clips that were named but are gone from storage. */
  missingClips: number;
  /** How the stored flashcard deck was built, or null when none is stored. */
  flashcardMethod: 'ai' | 'slide-text' | null;
  /** Scenes the admin skipped during generation. */
  skippedScenes: SkippedSceneAudit[];
  /** Why the voice provider stopped during generation, when it did. */
  voiceRefusal: string | null;
}

export interface CandidateAuditExtras {
  flashcardMethod?: 'ai' | 'slide-text' | null;
  runInput?: {
    skippedScenes?: readonly { index: number; title: string; type: string }[];
    voiceRefusal?: string;
  } | null;
}

interface SpeechLike {
  type?: unknown;
  text?: unknown;
  audioId?: unknown;
  audioProvider?: unknown;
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
    const voiced = lines.filter(
      (line): line is SpeechLike & { audioId: string } =>
        typeof line.audioId === 'string' && line.audioId.length > 0,
    );
    const audioIds = voiced.map((line) => line.audioId);
    let missingClips = 0;
    let playable = voiced;
    if (checkClip) {
      const checks = await Promise.all(audioIds.map((id) => checkClip(id)));
      missingClips = checks.filter((check) => check !== 'present').length;
      playable = voiced.filter((_, i) => checks[i] === 'present');
    }
    const providers: Record<string, number> = {};
    for (const line of playable) {
      if (typeof line.audioProvider !== 'string' || !line.audioProvider) continue;
      providers[line.audioProvider] = (providers[line.audioProvider] ?? 0) + 1;
    }
    slides.push({
      slide: index + 1,
      sceneId: typeof scene.id === 'string' ? scene.id : '',
      title: typeof scene.title === 'string' && scene.title.trim() ? scene.title : '',
      narrationLines: lines.length,
      withAudio: audioIds.length,
      missingClips,
      silentLines: lines.length - audioIds.length + missingClips,
      providers,
    });
  }
  const providers: Record<string, number> = {};
  for (const slide of slides) {
    for (const [id, count] of Object.entries(slide.providers)) {
      providers[id] = (providers[id] ?? 0) + count;
    }
  }
  // Most lines wins; a tie goes to the provider of the earliest voiced line,
  // the one generation started with before any fallback took over.
  const firstSeen = Object.keys(providers);
  const mainProvider =
    [...firstSeen].sort(
      (a, b) => providers[b] - providers[a] || firstSeen.indexOf(a) - firstSeen.indexOf(b),
    )[0] ?? null;
  const narrationLines = slides.reduce((sum, s) => sum + s.narrationLines, 0);
  const silentLines = slides.reduce((sum, s) => sum + s.silentLines, 0);
  return {
    stageId,
    slides,
    narrationLines,
    voicedLines: narrationLines - silentLines,
    silentLines,
    silentSlides: slides.filter((s) => s.silentLines > 0).map((s) => s.slide),
    unnarratedSlides: slides
      .filter((s, index) => ordered[index].type === 'slide' && s.narrationLines === 0)
      .map((s) => s.slide),
    clipsChecked: !!checkClip,
    providers,
    mainProvider,
    otherVoiceSlides: slides
      .filter((s) => Object.keys(s.providers).some((id) => id !== mainProvider))
      .map((s) => s.slide),
  };
}

/** A slide the narration repair can write a script for. */
export function lacksNarrationScript(scene: SceneLike): boolean {
  return scene.type === 'slide' && narratedLines(scene).length === 0;
}

export async function auditCandidate(
  stageId: string,
  scenes: readonly SceneLike[],
  checkClip: ClipChecker | undefined,
  extras: CandidateAuditExtras = {},
): Promise<CandidateAudit> {
  const narration = await auditNarration(stageId, scenes, checkClip);
  return {
    ...narration,
    missingClips: narration.slides.reduce((sum, slide) => sum + slide.missingClips, 0),
    flashcardMethod: extras.flashcardMethod ?? null,
    skippedScenes: (extras.runInput?.skippedScenes ?? []).map(({ index, title, type }) => ({
      position: index + 1,
      title,
      type,
    })),
    voiceRefusal: extras.runInput?.voiceRefusal?.trim() || null,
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

function slidesPhrase(slides: readonly number[]): string {
  return slides.length === 1 ? `slide ${slides[0]}` : `slides ${formatSlideRanges(slides)}`;
}

/** A few words for a candidate card, or null when every slide is narrated with audio. */
export function summarizeNarrationGaps(audit: NarrationAudit): string | null {
  const gaps: string[] = [];
  if (audit.unnarratedSlides.length > 0) {
    gaps.push(`No narration written on ${slidesPhrase(audit.unnarratedSlides)}`);
  }
  if (audit.silentLines > 0) {
    gaps.push(
      `No audio on ${slidesPhrase(audit.silentSlides)} (${audit.silentLines} of ${audit.narrationLines} lines)`,
    );
  }
  return gaps.join(' · ') || null;
}

/** Advice for an admin, or null when every slide is narrated with audio. */
export function describeNarrationGaps(audit: NarrationAudit): string | null {
  const gaps: string[] = [];
  if (audit.unnarratedSlides.length > 0) {
    const where = slidesPhrase(audit.unnarratedSlides);
    gaps.push(
      `${where[0].toUpperCase()}${where.slice(1)} ${audit.unnarratedSlides.length === 1 ? 'has' : 'have'} no narration written, ` +
        `so learners hear nothing there. Add narration in the classroom editor, or generate a new candidate.`,
    );
  }
  if (audit.silentLines > 0) {
    const where = slidesPhrase(audit.silentSlides);
    gaps.push(
      `${where[0].toUpperCase()}${where.slice(1)}: ${audit.silentLines} of ${audit.narrationLines} narration lines have no audio, ` +
        `so learners hear the browser's voice there. Use Manage characters & voices → Regenerate lesson audio before approving.`,
    );
  }
  return gaps.join(' ') || null;
}

const PROVIDER_NAMES: Record<string, string> = {
  'meralion-tts': 'MERaLiON',
  'elevenlabs-tts': 'ElevenLabs',
  'openai-tts': 'OpenAI',
  'azure-tts': 'Azure',
  'polly-tts': 'Amazon Polly',
  'lemonade-tts': 'Kokoro',
  'browser-native-tts': 'the browser',
};

/** A provider id as an admin reads it: `meralion-tts` → `MERaLiON`. */
export function providerName(providerId: string, fallback = providerId): string {
  return PROVIDER_NAMES[providerId] ?? fallback;
}

function providerCounts(audit: NarrationAudit): string {
  return Object.entries(audit.providers)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([id, count]) => `${count} ${providerName(id)}`)
    .join(', ');
}

/**
 * A few words for a candidate card when more than one provider voiced the
 * classroom (a MERaLiON failure the run covered with ElevenLabs, say), or null.
 */
export function summarizeNarrationVoices(audit: NarrationAudit): string | null {
  if (audit.otherVoiceSlides.length === 0) return null;
  const where =
    audit.otherVoiceSlides.length === 1
      ? `slide ${audit.otherVoiceSlides[0]}`
      : `slides ${formatSlideRanges(audit.otherVoiceSlides)}`;
  return `Mixed voices: ${providerCounts(audit)} (another voice on ${where})`;
}

/** One sentence for an admin when more than one provider voiced the classroom, or null. */
export function describeNarrationVoices(audit: NarrationAudit): string | null {
  if (audit.otherVoiceSlides.length === 0 || !audit.mainProvider) return null;
  const where =
    audit.otherVoiceSlides.length === 1
      ? `Slide ${audit.otherVoiceSlides[0]}`
      : `Slides ${formatSlideRanges(audit.otherVoiceSlides)}`;
  return (
    `${where} ${audit.otherVoiceSlides.length === 1 ? 'has' : 'have'} lines voiced by another provider than ${providerName(audit.mainProvider)} ` +
    `(${providerCounts(audit)}), usually because ${providerName(audit.mainProvider)} failed ` +
    `during generation and a fallback voice took over, so the narrator's voice changes there. ` +
    `Use Manage characters & voices → Regenerate lesson audio to voice them consistently.`
  );
}
