import { readBriefing } from '@/lib/classroom/briefing';
import { buildSortieRequirement } from '@/lib/ground-school/sortie-briefing';
import sharp from 'sharp';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { SORTIE_REQUIREMENT } from '@/lib/ground-school/sortie-briefing';
import { StepRefusal } from '@/lib/server/generation/steps/context';
import { SceneContentRejection } from '@/lib/server/generation/steps/scene-content-rejection';
import {
  generateSceneContent,
  type SceneContentInput,
} from '@/lib/server/generation/steps/scene-content';
import type { PdfImage, SceneOutline } from '@/lib/types/generation';

import { fakeModel, testLogger } from './helpers';

const mocks = vi.hoisted(() => ({
  callLLM: vi.fn(),
  generateSceneContent: vi.fn(),
  resolveVisionImagesStub: vi.fn(),
}));

vi.mock('@/lib/ai/llm', () => ({ callLLM: mocks.callLLM }));
vi.mock('@openmaic/generation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@openmaic/generation')>()),
  generateSceneContent: mocks.generateSceneContent,
}));

const visionModel = fakeModel({
  modelInfo: { outputWindow: 4096, capabilities: { vision: true } } as never,
});

const outline: SceneOutline = {
  id: 'o1',
  order: 1,
  type: 'slide',
  title: 'Leaves',
  description: 'How leaves work',
  keyPoints: ['stomata'],
  suggestedImageIds: ['img_2', 'img_1'],
};

const image = (id: string, pageNumber: number): PdfImage => ({
  id,
  src: '',
  pageNumber,
  description: `figure ${id}`,
});

const body = {
  outline,
  allOutlines: [outline],
  pdfImages: [image('img_1', 1), image('img_2', 2), image('img_3', 3)],
  imageMapping: { img_1: 'asset-1', img_2: 'asset-2', img_3: 'asset-3' },
  stageInfo: { name: 'Plants' },
  stageId: 'stage-1',
  languageDirective: 'Teach in English.',
};

const content = { elements: [], remark: 'generated' };
let imageSrc: string;
beforeAll(async () => {
  const png = await sharp({ create: { width: 32, height: 24, channels: 3, background: 'white' } })
    .png()
    .toBuffer();
  imageSrc = `data:image/png;base64,${png.toString('base64')}`;
});

describe('scene content step', () => {
  beforeEach(() => {
    vi.resetModules();
    mocks.generateSceneContent.mockReset();
    mocks.generateSceneContent.mockResolvedValue(content);
    mocks.resolveVisionImagesStub.mockReset();
    mocks.resolveVisionImagesStub.mockImplementation(
      async (images: { id: string; src: string }[]) =>
        images.filter((img) => img.src !== 'asset-2').map((img) => ({ ...img, src: imageSrc })),
    );
  });

  function input(): SceneContentInput {
    return {
      outline: body.outline,
      pdfImages: body.pdfImages,
      imageMapping: body.imageMapping,
      languageDirective: body.languageDirective,
      targetLanguage: '',
      model: visionModel,
    };
  }

  it('reports why an interactive sortie activity was rejected and feeds it to the retry', async () => {
    const activity: SceneContentInput = {
      outline: { ...outline, type: 'interactive', widgetType: 'simulation', suggestedImageIds: [] },
      requirements: { requirement: SORTIE_REQUIREMENT },
      model: fakeModel(),
    };
    const ctx = { log: testLogger(), resolveVisionImages: mocks.resolveVisionImagesStub };
    mocks.callLLM.mockResolvedValue({ text: '' });
    mocks.generateSceneContent.mockImplementation(async (_o, aiCall, options) => {
      await aiCall('System', 'User');
      options.logger.error('Could not extract HTML from response');
      options.logger.error('Response preview:', 'xxx');
      options.logger.error('Generated game widget has invalid markup');
      return null;
    });
    const error = await generateSceneContent(activity, ctx).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SceneContentRejection);
    expect((error as SceneContentRejection).rejection).toBe(
      'Generated game widget has invalid markup',
    );
    await generateSceneContent(
      { ...activity, previousRejection: (error as SceneContentRejection).rejection },
      ctx,
    ).catch(() => undefined);
    expect(mocks.callLLM.mock.calls.at(-1)![0].system).toContain(
      'rejected: Generated game widget has invalid markup',
    );
  });

  it("attaches the outline's images as resolved, dropping one that does not resolve", async () => {
    const resolveVisionImages = vi.fn(mocks.resolveVisionImagesStub);
    const result = await generateSceneContent(input(), { log: testLogger(), resolveVisionImages });

    expect(result).toEqual({ content, effectiveOutline: expect.objectContaining({ id: 'o1' }) });
    const [effectiveOutline, , options] = mocks.generateSceneContent.mock.calls[0]!;
    expect(effectiveOutline).toMatchObject({ title: 'Leaves', type: 'slide' });
    expect(options.visionEnabled).toBe(true);
    // Only the assigned images, in page order, minus the one that did not resolve.
    expect(options.assignedImages.map((img: PdfImage) => img.id)).toEqual(['img_1']);
    expect(options.imageMapping).toEqual({ img_1: 'asset-1', img_3: 'asset-3' });
    expect(options.resolvedVisionImages).toEqual([{ id: 'img_1', src: imageSrc }]);
    expect(options.targetLanguage).toBeUndefined();
  });

  it('retries a lecture slide laid out as cards with a title-and-bullets correction', async () => {
    const text = (id: string, left: number, top: number, html: string) => ({
      id,
      type: 'text',
      left,
      top,
      width: 400,
      height: 120,
      rotate: 0,
      content: html,
    });
    const cards = {
      elements: [
        text('title', 60, 40, '<p>Commands</p>'),
        text('left', 60, 200, '<p>ACC</p>'),
        text('right', 520, 200, '<p>APGC</p>'),
      ],
    };
    const briefing = {
      elements: [
        text('title', 60, 40, '<p>Commands</p>'),
        text('body', 60, 200, '<ul><li>ACC</li><li>APGC</li></ul>'),
      ],
    };
    mocks.generateSceneContent.mockResolvedValueOnce(cards).mockResolvedValueOnce(briefing);
    mocks.callLLM.mockResolvedValue({ text: '{}' });

    const result = await generateSceneContent(
      { ...input(), outline: { ...outline, suggestedImageIds: [] }, pdfImages: [] },
      { log: testLogger(), resolveVisionImages: mocks.resolveVisionImagesStub },
    );

    expect(result.content).toBe(briefing);
    expect(mocks.generateSceneContent).toHaveBeenCalledTimes(2);
    const retryCall = mocks.generateSceneContent.mock.calls[1]![1];
    await retryCall('stage prompt', 'user prompt');
    expect(mocks.callLLM.mock.calls.at(-1)![0].system).toContain('Your last answer was rejected');
  });

  it('refuses when the generator produces nothing', async () => {
    mocks.generateSceneContent.mockResolvedValue(null);
    const failure = await generateSceneContent(input(), {
      log: testLogger(),
      resolveVisionImages: mocks.resolveVisionImagesStub,
    }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(StepRefusal);
    expect(failure).toMatchObject({
      reason: 'generation-failed',
      message: 'Failed to generate content: Leaves',
    });
  });

  describe('of an RSAF Commands sortie', () => {
    const text = (left: number, top: number, html: string) => ({
      type: 'text',
      left,
      top,
      width: 400,
      height: 200,
      content: html,
    });
    const good = {
      elements: [text(60, 50, '<p>ADOC</p>'), text(60, 300, '<p>• One point.</p><p>• Two.</p>')],
    };
    const columns = {
      elements: [
        text(60, 50, '<p>ADOC</p>'),
        text(60, 300, '<p>Role</p><p>Protects the airspace of Singapore</p>'),
        text(520, 300, '<p>Groups</p><p>AOCG runs the operations centre</p>'),
      ],
    };
    const generate = (over: Partial<SceneOutline> = {}) =>
      generateSceneContent(
        {
          outline: { ...outline, title: 'ADOC', suggestedImageIds: undefined, ...over },
          requirements: { requirement: buildSortieRequirement('L2') } as never,
          model: visionModel,
        },
        { log: testLogger(), resolveVisionImages: mocks.resolveVisionImagesStub },
      );

    it('keeps a slide that is a title with bullets', async () => {
      mocks.generateSceneContent.mockResolvedValue(good);
      expect((await generate()).content).toBe(good);
      expect(mocks.generateSceneContent).toHaveBeenCalledOnce();
    });

    it('asks again for a column layout, then rebuilds it with its own statements', async () => {
      mocks.generateSceneContent.mockResolvedValueOnce(columns).mockResolvedValueOnce(good);
      expect((await generate()).content).toBe(good);

      mocks.generateSceneContent.mockReset();
      mocks.generateSceneContent.mockResolvedValue(columns);
      const { content: rebuilt } = await generate();
      expect(mocks.generateSceneContent).toHaveBeenCalledTimes(2);
      expect(
        readBriefing({ content: { type: 'slide', canvas: rebuilt as never }, title: 'ADOC' }),
      ).toEqual({
        title: 'ADOC',
        items: ['Protects the airspace of Singapore', 'AOCG runs the operations centre'],
      });
    });

    it.each([
      ['game', { gameType: 'puzzle' }],
      ['diagram', { diagramType: 'hierarchy' }],
    ] as const)('builds a %s activity without the model', async (widgetType, widgetOutline) => {
      const { content: activity } = await generate({
        type: 'interactive',
        widgetType,
        widgetOutline,
      });
      expect(activity).toMatchObject({ widgetType, html: expect.stringContaining('(ACC)') });
      expect(mocks.generateSceneContent).not.toHaveBeenCalled();
    });
  });
});
