import { describe, expect, it, vi } from 'vitest';

import type { FlashcardDeck } from '@/lib/classroom/flashcards';
import { executeRepair, type RepairDeps } from '@/lib/ground-school/candidate-repairs';
import { generationLlmOverride } from '@/lib/server/generation/run/llm-override';
import type { MediaConnection } from '@/lib/server/model-config/media';
import type { SpeechAction } from '@/lib/types/action';
import type { AppScene } from '@/lib/types/stage';

function slide(order: number, actions: SpeechAction[]): AppScene {
  return {
    id: `s${order}`,
    stageId: 'stage',
    type: 'slide',
    title: `Slide ${order}`,
    order,
    content: {
      type: 'slide',
      canvas: {
        id: `c${order}`,
        viewportSize: 1000,
        viewportRatio: 0.5625,
        theme: {
          backgroundColor: '#fff',
          themeColors: ['#000'],
          fontColor: '#000',
          fontName: 'Inter',
        },
        elements: [],
      },
    },
    actions,
  } as AppScene;
}

const line = (id: string, extra: Partial<SpeechAction> = {}): SpeechAction => ({
  id,
  type: 'speech',
  text: `Line ${id}`,
  ...extra,
});

function course(scenes: AppScene[]) {
  const stored = new Map(scenes.map((scene) => [scene.id, structuredClone(scene)]));
  let clips = 0;
  const narrateClip = vi.fn(async (_owner: string, input: { onlyProvider?: string }) => ({
    assetId: `new-${++clips}`,
    providerId: input.onlyProvider ?? 'openai-tts',
  }));
  const releaseAssets = vi.fn(async () => undefined);
  const sceneActions = vi.fn(async (_owner: string, input: { outline: { title: string } }) => ({
    scene: {
      actions: [
        { id: `written-${input.outline.title}`, type: 'speech', text: 'Written narration.' },
      ],
    },
    previousSpeeches: [],
  }));
  const sleep = vi.fn(async (_ms: number) => undefined);
  const buildDeck = vi.fn(async (): Promise<FlashcardDeck> => ({ cards: [], method: 'ai' }));
  const replaceDeck = vi.fn(async () => undefined);
  const deps = {
    services: {
      narrationTarget: async () => ({
        connection: {
          providerId: 'openai-tts',
          managed: true,
          userEndpoint: false,
          origin: 'configuration',
        } as MediaConnection,
        providerId: 'openai-tts',
        modelId: 'gpt-4o-mini-tts',
      }),
      narrateClip,
      releaseAssets,
      sceneActions,
      sleep,
    },
    document: { stage: { id: 'stage' }, scenes: structuredClone(scenes) },
    run: null,
    ownerId: 'owner',
    stageId: 'stage',
    checkClip: async (id: string) => (id === 'gone' ? 'missing' : 'present'),
    mutateScene: async (id: string, mutate: (scene: AppScene | null) => AppScene | null) => {
      const next = mutate(stored.get(id) ?? null);
      if (!next) return false;
      stored.set(id, next);
      return true;
    },
    buildDeck,
    replaceDeck,
  } as unknown as RepairDeps;
  const lines = (id: string) => stored.get(id)!.actions as SpeechAction[];
  const run = async (kind: Parameters<typeof executeRepair>[0], model?: string) => {
    const progress = { done: 0, total: 0 };
    await executeRepair(kind, deps, progress, new AbortController().signal, model);
    return progress;
  };
  return {
    deps,
    stored,
    lines,
    run,
    narrateClip,
    releaseAssets,
    sceneActions,
    sleep,
    buildDeck,
    replaceDeck,
  };
}

describe('candidate repairs', () => {
  it('records only the lines without a playable clip', async () => {
    const c = course([
      slide(1, [line('a', { audioId: 'ok' }), line('b'), line('c', { audioId: 'gone' })]),
    ]);
    expect(await c.run('audio')).toEqual({ done: 2, total: 2 });
    expect(c.lines('s1').map((l) => l.audioId)).toEqual(['ok', 'new-1', 'new-2']);
    expect(c.releaseAssets).not.toHaveBeenCalled();
  });

  it('keeps what it recorded before the provider refused', async () => {
    const c = course([slide(1, [line('a'), line('b'), line('c')]), slide(2, [line('d')])]);
    c.narrateClip
      .mockImplementationOnce(async () => ({ assetId: 'first', providerId: 'openai-tts' }))
      .mockImplementationOnce(async () => {
        throw Object.assign(new Error('out of credit'), { statusCode: 402 });
      });
    await expect(c.run('audio')).rejects.toThrow('out of credit');
    expect(c.narrateClip).toHaveBeenCalledTimes(2);
    expect(c.lines('s1')[0]!.audioId).toBe('first');
  });

  it('waits as long as a rate-limited provider asks', async () => {
    const c = course([slide(1, [line('a')])]);
    c.narrateClip.mockImplementationOnce(async () => {
      throw Object.assign(new Error('slow down'), { statusCode: 429, retryAfterMs: 20_000 });
    });
    await c.run('audio');
    expect(c.sleep.mock.calls[0]![0]).toBe(20_000);
  });

  it('drops a clip whose line was edited meanwhile', async () => {
    const c = course([slide(1, [line('a')])]);
    c.narrateClip.mockImplementationOnce(async () => {
      c.stored.set('s1', slide(1, [line('a', { text: 'Edited' })]));
      return { assetId: 'stale', providerId: 'openai-tts' };
    });
    await c.run('audio');
    expect(c.lines('s1')[0]!.audioId).toBeUndefined();
    expect(c.releaseAssets).toHaveBeenCalledWith('owner', ['stale'], expect.anything());
  });

  it('re-records only the odd lines with the main voice', async () => {
    const c = course([
      slide(1, [
        line('a', { audioId: '1', audioProvider: 'openai-tts' }),
        line('b', { audioId: '2', audioProvider: 'openai-tts' }),
        line('c', { audioId: '3', audioProvider: 'elevenlabs-tts' }),
      ]),
    ]);
    await c.run('voices');
    expect(c.narrateClip).toHaveBeenCalledOnce();
    expect(c.narrateClip.mock.calls[0]![1].onlyProvider).toBe('openai-tts');
    expect(c.lines('s1')[2]).toMatchObject({ audioId: 'new-1', audioProvider: 'openai-tts' });
  });

  it('writes and voices narration for slides that have none', async () => {
    const c = course([slide(1, [line('a', { audioId: 'ok' })]), slide(2, [])]);
    await c.run('narration-script');
    expect(c.sceneActions).toHaveBeenCalledOnce();
    expect(c.sceneActions.mock.calls[0]![1]).toMatchObject({
      requireNarration: true,
      previousSpeeches: ['Line a'],
      outline: { type: 'slide', title: 'Slide 2' },
    });
    expect(c.lines('s2')[0]).toMatchObject({ text: 'Written narration.', audioId: 'new-1' });
  });

  it('replaces flashcards only with an AI deck, using the chosen model', async () => {
    const c = course([slide(1, [line('a')])]);
    let used: string | undefined;
    c.buildDeck.mockImplementationOnce(async () => {
      used = generationLlmOverride();
      return { cards: [], method: 'slide-text' };
    });
    await expect(c.run('flashcards', 'other:model')).rejects.toThrow(
      'The current flashcards were kept.',
    );
    expect(used).toBe('other:model');
    expect(c.replaceDeck).not.toHaveBeenCalled();

    await c.run('flashcards');
    expect(c.replaceDeck).toHaveBeenCalledWith({ cards: [], method: 'ai' });
  });
});
