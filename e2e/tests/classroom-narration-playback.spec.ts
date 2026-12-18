import { test, expect } from '../fixtures/base';
import {
  observeNarration,
  silentWav,
  summarizeBySlide,
  walkClassroomNarration,
} from '../fixtures/narration-walk';
import {
  readServerDocument,
  seedServerAsset,
  seedServerDocument,
  uniqueStageId,
} from '../fixtures/server-seed';

/**
 * Every narration line must be voiced by its stored clip. A line generation
 * left without audio (a MERaLiON quota running out partway through a run, say)
 * is read in the browser's own voice and looks fine on screen, so these specs
 * walk the classroom in Chromium and check how each line was actually voiced.
 *
 * To walk your own classrooms (on the machine whose database holds them):
 *   NARRATION_WALK_STAGE_IDS=stage-abc,stage-def pnpm test:e2e classroom-narration-playback
 */

const slide = (stageId: string, id: string, order: number, title: string, actions: unknown[]) => ({
  id,
  stageId,
  type: 'slide',
  title,
  order,
  content: { type: 'slide', canvas: { elements: [], background: { color: '#ffffff' } } },
  actions,
});

test.describe('classroom narration playback', () => {
  test('plays stored clips, and reports every line that falls back to the browser voice', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await observeNarration(page);
    await page.goto('/classroom/warmup-nonexistent');
    const clip1 = await seedServerAsset(page, silentWav(), 'audio/wav');
    const clip2 = await seedServerAsset(page, silentWav(), 'audio/wav');
    const clip3 = await seedServerAsset(page, silentWav(), 'audio/wav');

    const stageId = uniqueStageId('stage-narration-e2e');
    const now = Date.now();
    const scenes = [
      slide(stageId, 'scene-1', 0, 'Voiced', [
        { id: 'line-1', type: 'speech', text: 'First line.', audioId: clip1 },
        { id: 'line-2', type: 'speech', text: 'Second line.', audioId: clip2 },
      ]),
      slide(stageId, 'scene-2', 1, 'Half voiced', [
        { id: 'line-3', type: 'speech', text: 'Third line.', audioId: clip3 },
        // Generation left this line without audio.
        { id: 'line-4', type: 'speech', text: 'Fourth line.' },
      ]),
      slide(stageId, 'scene-3', 2, 'Clip gone', [
        // Names a clip the asset store does not hold.
        { id: 'line-5', type: 'speech', text: 'Fifth line.', audioId: 'asset-that-does-not-exist' },
      ]),
    ];
    await seedServerDocument(page, {
      stage: { id: stageId, name: 'Narration E2E', createdAt: now, updatedAt: now },
      scenes,
    });

    await page.goto(`/classroom/${stageId}`);
    const results = await walkClassroomNarration(page, scenes);
    console.table(summarizeBySlide(results));

    expect(results.map((line) => [line.actionId, line.source])).toEqual([
      ['line-1', 'clip'],
      ['line-2', 'clip'],
      ['line-3', 'clip'],
      ['line-4', 'browser-tts'],
      ['line-5', 'browser-tts'],
    ]);
  });

  const stageIds = (process.env.NARRATION_WALK_STAGE_IDS ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);
  for (const stageId of stageIds) {
    test(`every narration line of ${stageId} plays its stored clip`, async ({ page }) => {
      test.setTimeout(20 * 60_000);
      await observeNarration(page);
      await page.goto('/classroom/warmup-nonexistent');
      const document = await readServerDocument(page, stageId);
      expect(document, `classroom ${stageId} should exist`).not.toBeNull();
      const scenes = document!.scenes as Parameters<typeof walkClassroomNarration>[1];

      await page.goto(`/classroom/${stageId}`);
      const results = await walkClassroomNarration(page, scenes);
      console.log(`\nNarration walk of ${stageId}:`);
      console.table(summarizeBySlide(results));

      const fallbacks = results.filter((line) => line.source !== 'clip');
      expect(
        fallbacks.map(
          (line) => `slide ${line.slide} ${line.actionId}: ${line.source} — "${line.text}"`,
        ),
        'narration lines not voiced by their stored clip',
      ).toEqual([]);
    });
  }
});
