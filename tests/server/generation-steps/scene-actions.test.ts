import sharp from 'sharp';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AICallFn } from '@openmaic/generation';

import { validateAppScene } from '@/lib/document-store/validators';
import { buildSortieRequirement } from '@/lib/ground-school/sortie-briefing';
import { generateSceneActions } from '@/lib/server/generation/steps/scene-actions';
import type { SceneOutline } from '@/lib/types/generation';

import { fakeModel, testLogger } from './helpers';

const mocks = vi.hoisted(() => ({
  callLLM: vi.fn(),
  generateSceneActions: vi.fn(),
}));

vi.mock('@/lib/ai/llm', () => ({ callLLM: mocks.callLLM }));
vi.mock('@openmaic/generation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@openmaic/generation')>()),
  generateSceneActions: mocks.generateSceneActions,
}));

const model = fakeModel();

const outline = (id: string, order: number, title: string): SceneOutline => ({
  id,
  order,
  type: 'slide',
  title,
  description: title,
  keyPoints: [],
});

const body = {
  outline: outline('o2', 2, 'Second'),
  allOutlines: [outline('o1', 1, 'First'), outline('o2', 2, 'Second'), outline('o3', 3, 'Third')],
  content: { elements: [] },
  stageId: 'stage-1',
  previousSpeeches: ['Welcome back.'],
  userProfile: 'A curious learner',
  languageDirective: 'Teach in English.',
};

describe('scene actions step', () => {
  beforeEach(() => {
    vi.resetModules();
    mocks.generateSceneActions.mockReset();
    mocks.callLLM.mockReset();
    mocks.generateSceneActions.mockResolvedValue([
      { id: 'a1', type: 'speech', text: 'Now the second part.' },
      { id: 'a2', type: 'speech', text: 'Let us look closer.' },
    ]);
  });

  it("generates in the scene's place in the course and hands its speeches on", async () => {
    const result = await generateSceneActions({ ...body, model }, { log: testLogger() });

    const [, , , options] = mocks.generateSceneActions.mock.calls[0]!;
    expect(options).toEqual({
      ctx: {
        pageIndex: 2,
        totalPages: 3,
        allTitles: ['First', 'Second', 'Third'],
        previousSpeeches: ['Welcome back.'],
      },
      agents: undefined,
      userProfile: 'A curious learner',
      languageDirective: 'Teach in English.',
    });
    expect(result.scene).toMatchObject({ stageId: 'stage-1', type: 'slide', title: 'Second' });
    expect(result.previousSpeeches).toEqual(['Now the second part.', 'Let us look closer.']);
  });

  describe('a slide without narration', () => {
    const silent = [{ id: 'l1', type: 'spotlight', elementId: 'e1' }];
    const call = async (answer: () => unknown[], aiCall: AICallFn) => {
      await aiCall('System', 'User');
      return answer();
    };
    beforeEach(() => mocks.callLLM.mockResolvedValue({ text: '[]' }));

    it('retries once with a narration instruction', async () => {
      mocks.generateSceneActions
        .mockImplementationOnce((_o, _c, ai) => call(() => silent, ai))
        .mockImplementationOnce((_o, _c, ai) =>
          call(() => [{ id: 's1', type: 'speech', text: 'Now explained.' }], ai),
        );
      const result = await generateSceneActions(
        { ...body, model, requireNarration: true },
        { log: testLogger() },
      );
      expect(result.previousSpeeches).toEqual(['Now explained.']);
      expect(mocks.callLLM.mock.calls[0]![0].system).not.toContain('Narration required');
      expect(mocks.callLLM.mock.calls[1]![0].system).toContain('Narration required');
    });

    it('keeps the first answer when the retry is silent or fails', async () => {
      mocks.generateSceneActions.mockResolvedValue(silent);
      const twice = await generateSceneActions(
        { ...body, model, requireNarration: true },
        { log: testLogger() },
      );
      expect(twice.scene.actions).toEqual(silent);
      expect(mocks.generateSceneActions).toHaveBeenCalledTimes(2);

      mocks.generateSceneActions.mockReset();
      mocks.generateSceneActions
        .mockResolvedValueOnce(silent)
        .mockRejectedValueOnce(new Error('provider down'));
      const failed = await generateSceneActions(
        { ...body, model, requireNarration: true },
        { log: testLogger() },
      );
      expect(failed.scene.actions).toEqual(silent);
    });

    it('gives an L1 sortie no scenario items', async () => {
      const systemFor = async (level: 'L1' | 'L2') => {
        mocks.callLLM.mockClear();
        mocks.generateSceneActions.mockImplementationOnce((_o, _c, ai) =>
          call(() => [{ id: 's1', type: 'speech', text: 'Explained.' }], ai),
        );
        await generateSceneActions(
          { ...body, model, requirement: buildSortieRequirement(level) },
          { log: testLogger() },
        );
        return mocks.callLLM.mock.calls[0]![0].system as string;
      };
      expect(await systemFor('L1')).not.toContain('**Q286**');
      expect(await systemFor('L2')).toContain('**Q286**');
    });

    describe('with points left out', () => {
      const text = (id: string, top: number, content: string) => ({
        id,
        type: 'text',
        left: 60,
        top,
        width: 880,
        height: 70,
        rotate: 0,
        content,
        defaultFontName: '',
        defaultColor: '#333333',
      });
      const content = {
        elements: [
          text('t', 50, '<p>Second</p>'),
          text('b', 140, '<p>• Fighters win air superiority</p><p>• Helicopters lift troops</p>'),
        ],
      } as never;
      const speech = (id: string, line: string) => ({ id, type: 'speech', text: line });
      const partial = [speech('s1', 'Fighters win air superiority.')];
      const full = [...partial, speech('s2', 'Helicopters lift the troops.')];
      const run = () =>
        generateSceneActions(
          { ...body, content, model, requireNarration: true },
          { log: testLogger() },
        );

      it('asks for every point, then again naming the missing one', async () => {
        mocks.generateSceneActions
          .mockImplementationOnce((_o, _c, ai) => call(() => partial, ai))
          .mockImplementationOnce((_o, _c, ai) => call(() => full, ai));
        expect((await run()).previousSpeeches).toHaveLength(2);
        const [first, second] = mocks.callLLM.mock.calls.map(([request]) => request.system);
        expect(first).toContain('Narrate every point');
        expect(second).toContain('- Helicopters lift troops');
        expect(second).not.toContain('- Fighters win');
      });

      it('keeps the first answer when the second covers no more', async () => {
        mocks.generateSceneActions
          .mockResolvedValueOnce(partial)
          .mockResolvedValueOnce([speech('s3', 'Welcome.')]);
        expect((await run()).previousSpeeches).toEqual(['Fighters win air superiority.']);
      });

      it('asks once when every point is spoken', async () => {
        mocks.generateSceneActions.mockResolvedValue(full);
        await run();
        expect(mocks.generateSceneActions).toHaveBeenCalledOnce();
      });
    });

    it('does not retry outside sortie classrooms', async () => {
      mocks.generateSceneActions.mockResolvedValue(silent);
      await generateSceneActions({ ...body, model }, { log: testLogger() });
      expect(mocks.generateSceneActions).toHaveBeenCalledOnce();
    });
  });

  it('assembles an assessor probe pack that can be saved without generating actions', async () => {
    const result = await generateSceneActions(
      {
        ...body,
        outline: { ...body.outline, type: 'probe_pack' },
        content: {
          type: 'probe_pack',
          assessmentLevel: 'L3',
          banner: 'Synthetic assessor exercise',
          probes: [],
        },
        model,
      },
      { log: testLogger() },
    );

    expect(validateAppScene(result.scene)).toEqual({ valid: true });
    expect(result.scene.actions).toEqual([]);
    expect(mocks.generateSceneActions).not.toHaveBeenCalled();
    expect(mocks.callLLM).not.toHaveBeenCalled();
  });

  it('includes attachment labels only for images that survive preparation', async () => {
    const png = await sharp({ create: { width: 32, height: 24, channels: 3, background: 'white' } })
      .png()
      .toBuffer();
    mocks.callLLM.mockResolvedValue({ text: 'Actions ready.' });
    mocks.generateSceneActions.mockImplementationOnce(
      async (_outline, _content, aiCall: AICallFn) => {
        await aiCall('Describe the slide.', 'Explain the diagram.', [
          { id: 'good', src: `data:image/png;base64,${png.toString('base64')}` },
          {
            id: 'bad',
            src: `data:image/png;base64,${Buffer.from('undecodable').toString('base64')}`,
          },
        ]);
        return [];
      },
    );
    await generateSceneActions(
      {
        ...body,
        model: fakeModel({
          modelInfo: { id: 'test-model', name: 'Test model', capabilities: { vision: true } },
        }),
      },
      { log: testLogger() },
    );
    const content = mocks.callLLM.mock.calls[0]![0].messages[0].content;
    expect(content.filter((part: { type: string }) => part.type === 'image')).toHaveLength(1);
    const text = content
      .filter((part: { type: string }) => part.type === 'text')
      .map((part: { text: string }) => part.text)
      .join('\n');
    expect(text).toContain('good');
    expect(text).not.toContain('bad');
  });
});
