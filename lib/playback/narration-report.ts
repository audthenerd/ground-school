/**
 * Which way playback voiced a narration line, announced on `window` so
 * diagnostics and browser tests can see it: a line left without stored audio
 * is otherwise read in the browser's own voice with no sign of why.
 */

/** The DOM event playback dispatches for every narration line it starts. */
export const NARRATION_EVENT = 'openmaic:narration';

/**
 * - `clip`: the line's stored audio played.
 * - `browser-tts`: no playable clip; the browser's speech voice read it.
 * - `reading-timer`: no clip and no browser voice; playback waited silently.
 */
export type NarrationSource = 'clip' | 'browser-tts' | 'reading-timer';

export interface NarrationReport {
  sceneId: string | null;
  actionId: string | null;
  source: NarrationSource;
  /** Whether the line named a stored clip (one that then failed to play, when the source is not `clip`). */
  hadAudioId: boolean;
}

export function reportNarration(report: NarrationReport): void {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return;
  window.dispatchEvent(new CustomEvent<NarrationReport>(NARRATION_EVENT, { detail: report }));
}
