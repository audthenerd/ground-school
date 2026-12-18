/**
 * Walk a classroom slide by slide and record how playback voiced every
 * narration line: its stored clip, the browser's own speech voice, or the
 * silent reading timer (see `lib/playback/narration-report.ts`).
 *
 * A line whose audio was never generated, or whose clip will not load, looks
 * fine on screen: playback quietly reads it in the browser voice. Clicking
 * through cannot catch that; this does.
 *
 * Clips really load, decode and start; once one is playing the walk seeks it
 * to its end, so a classroom of long narration walks in seconds. Browser
 * speech is answered at once (headless Chromium has no voices to wait on).
 */
import type { Page } from '@playwright/test';

import { createSettingsStorage } from './test-data/settings';

export type NarrationSource = 'clip' | 'browser-tts' | 'reading-timer' | 'not-reached';

export interface NarrationLineResult {
  slide: number;
  sceneId: string;
  sceneTitle: string;
  actionId: string;
  text: string;
  /** Whether the stored document names a clip for this line. */
  hasAudioId: boolean;
  source: NarrationSource;
}

interface WalkScene {
  id: string;
  title?: string;
  order?: number;
  actions?: Array<{ id?: string; type?: string; text?: string; audioId?: string }>;
}

/** Longer than auto-play's pause between slides. */
const AUTO_ADVANCE_GRACE_MS = 5_000;

/** Install the observers. Call before the first navigation of the page. */
export async function observeNarration(page: Page): Promise<void> {
  await page.addInitScript(
    ({ settings }) => {
      localStorage.setItem('maic:account:settings-storage', settings);
      const w = window as unknown as { __narration: unknown[] };
      w.__narration = [];
      window.addEventListener('openmaic:narration', (event) => {
        w.__narration.push((event as CustomEvent).detail);
      });
      // Fast-forward a playing clip: it has loaded and started, which is what
      // the walk checks; its length is not.
      document.addEventListener(
        'playing',
        (event) => {
          const media = event.target as HTMLMediaElement;
          if (Number.isFinite(media.duration) && media.duration > 0.2) {
            media.currentTime = media.duration - 0.05;
          }
        },
        true,
      );
      // Headless Chromium has no speech voices: answer each utterance at once.
      if (window.speechSynthesis) {
        const synth = window.speechSynthesis;
        synth.speak = (utterance: SpeechSynthesisUtterance) => {
          setTimeout(() => utterance.onend?.(new Event('end') as SpeechSynthesisEvent), 20);
        };
        synth.cancel = () => {};
        synth.getVoices = () => [];
      }
    },
    { settings: createSettingsStorage({ autoPlayLecture: true }) },
  );
}

function narratedLines(scene: WalkScene) {
  return (scene.actions ?? []).filter(
    (action) => action.type === 'speech' && typeof action.text === 'string' && action.text.trim(),
  );
}

async function reports(page: Page) {
  return page.evaluate(
    () =>
      (window as unknown as { __narration: Array<{ actionId: string; source: string }> })
        .__narration,
  );
}

/**
 * Play every slide of an open classroom in order. `scenes` is the stored
 * document's scene list. Each slide is reached with the toolbar (or by
 * auto-play) and played until its narrated lines have all been voiced, or
 * `perLineMs` per line passes (its unvoiced lines are then `not-reached`).
 */
export async function walkClassroomNarration(
  page: Page,
  scenes: readonly WalkScene[],
  { perLineMs = 8_000 }: { perLineMs?: number } = {},
): Promise<NarrationLineResult[]> {
  const ordered = [...scenes].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const results: NarrationLineResult[] = [];
  const next = page.locator('button[aria-label="Next scene"]');
  const play = page.locator('button[aria-label="Play"]');
  // The toolbar's "3 / 11" counter.
  const counter = page.getByText(/^\s*\d+\s*\/\s*\d+\s*$/).first();
  const currentSlide = async () => Number((await counter.innerText()).split('/')[0].trim());
  await counter.waitFor({ state: 'visible', timeout: 30_000 });

  for (const [index, scene] of ordered.entries()) {
    const lines = narratedLines(scene);
    if (lines.length === 0) continue;
    const wanted = new Set(lines.map((line) => line.id));
    const seen = new Map<string, string>();
    const collect = async () => {
      for (const report of await reports(page)) {
        if (wanted.has(report.actionId) && !seen.has(report.actionId)) {
          seen.set(report.actionId, report.source);
        }
      }
      return seen.size >= wanted.size;
    };
    const waitFor = async (ms: number) => {
      const deadline = Date.now() + ms;
      while (Date.now() < deadline && !(await collect())) await page.waitForTimeout(150);
      return collect();
    };

    // While playback runs (the toolbar shows no Play button), auto-play is
    // still voicing a line: let it. Between slides auto-play pauses a couple
    // of seconds with the Play button showing before it moves on, so only a
    // longer idle with nothing voiced here means it stopped: then open this
    // slide and press Play.
    const idleSince = { at: 0 };
    const settleDeadline = Date.now() + perLineMs * (lines.length + 1);
    while (Date.now() < settleDeadline && !(await collect())) {
      if (seen.size > 0) break;
      const idle = await play.isVisible().catch(() => false);
      if (!idle) idleSince.at = 0;
      else if (!idleSince.at) idleSince.at = Date.now();
      else if (Date.now() - idleSince.at > AUTO_ADVANCE_GRACE_MS) break;
      await page.waitForTimeout(150);
    }
    if (!(await collect()) && seen.size === 0) {
      for (let hops = 0; hops < ordered.length; hops++) {
        const at = await currentSlide();
        if (at >= index + 1) break;
        await next.click();
        // One click, one slide: wait for the counter before deciding again.
        const moved = Date.now() + 5_000;
        while (Date.now() < moved && (await currentSlide()) === at) await page.waitForTimeout(100);
      }
      if (await play.isVisible().catch(() => false)) await play.click();
    }
    await waitFor(perLineMs * lines.length);

    for (const line of lines) {
      results.push({
        slide: index + 1,
        sceneId: scene.id,
        sceneTitle: scene.title ?? '',
        actionId: line.id ?? '',
        text: (line.text ?? '').slice(0, 60),
        hasAudioId: !!line.audioId,
        source: (seen.get(line.id ?? '') as NarrationSource | undefined) ?? 'not-reached',
      });
    }
  }
  return results;
}

/** One row per slide, for the test log. */
export function summarizeBySlide(results: readonly NarrationLineResult[]) {
  const bySlide = new Map<number, NarrationLineResult[]>();
  for (const line of results) bySlide.set(line.slide, [...(bySlide.get(line.slide) ?? []), line]);
  return [...bySlide.entries()].map(([slide, lines]) => ({
    slide,
    title: lines[0].sceneTitle,
    lines: lines.length,
    clip: lines.filter((l) => l.source === 'clip').length,
    browserVoice: lines.filter((l) => l.source === 'browser-tts').length,
    silentTimer: lines.filter((l) => l.source === 'reading-timer').length,
    notReached: lines.filter((l) => l.source === 'not-reached').length,
  }));
}

/** A short silent mono WAV, a real clip the browser can decode. */
export function silentWav(seconds = 0.4, sampleRate = 8_000): Uint8Array {
  const samples = Math.round(seconds * sampleRate);
  const buffer = new ArrayBuffer(44 + samples * 2);
  const view = new DataView(buffer);
  const ascii = (offset: number, text: string) =>
    [...text].forEach((c, i) => view.setUint8(offset + i, c.charCodeAt(0)));
  ascii(0, 'RIFF');
  view.setUint32(4, 36 + samples * 2, true);
  ascii(8, 'WAVE');
  ascii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  ascii(36, 'data');
  view.setUint32(40, samples * 2, true);
  return new Uint8Array(buffer);
}
