// @vitest-environment jsdom

import { act, createElement, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CanvasArea } from '@/components/canvas/canvas-area';
import { useCanvasStore } from '@/lib/store/canvas';
import type { Scene } from '@/lib/types/stage';

vi.mock('@/lib/hooks/use-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
afterEach(() => {
  if (root) act(() => root!.unmount());
  root = undefined;
  document.body.replaceChildren();
  useCanvasStore.getState().resetCanvasState();
});

const briefingScene = {
  id: 'scene-briefing',
  type: 'slide',
  title: 'Why Command Boundaries Matter',
  content: {
    type: 'slide',
    canvas: {
      elements: [
        {
          type: 'text',
          content: '<p>Why Command Boundaries Matter</p>',
          top: 0,
          left: 0,
          width: 800,
          height: 40,
        },
        {
          type: 'text',
          content: '<p>• Boundaries assign each problem to the right command</p>',
          top: 60,
          left: 0,
          width: 800,
          height: 40,
        },
      ],
      background: { type: 'solid', color: '#ffffff' },
    },
  },
} as Scene;

const playback: ComponentProps<typeof CanvasArea> = {
  currentScene: briefingScene,
  currentSceneIndex: 0,
  scenesCount: 1,
  mode: 'playback',
  engineState: 'playing',
  whiteboardOpen: false,
  hideToolbar: true,
  onPrevSlide: () => {},
  onNextSlide: () => {},
  onPlayPause: () => {},
  onWhiteboardClose: () => {},
};

async function render(patch: Partial<ComponentProps<typeof CanvasArea>> = {}) {
  if (!root) {
    const container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  }
  await act(async () => root!.render(createElement(CanvasArea, { ...playback, ...patch })));
}

describe('classroom briefing during narration', () => {
  it('keeps the numbered briefing body while spotlight and laser cues are active', async () => {
    useCanvasStore.getState().setSpotlight('text-title');
    useCanvasStore.getState().setLaser('text-body');
    useCanvasStore.getState().setHighlight(['text-body']);
    useCanvasStore.getState().setZoom('text-title', 1.4);

    await render();

    expect(document.body.textContent).toContain('Ground School');
    expect(document.body.textContent).toContain('Why Command Boundaries Matter');
    expect(document.body.textContent).toContain(
      'Boundaries assign each problem to the right command',
    );
    expect(document.querySelector('[data-cover]')).not.toBeNull();
  });

  it('leaves the briefing body when an element pick is active', async () => {
    await render({ elementPickActive: true });

    expect(document.querySelector('[data-cover]')).toBeNull();
  });
});
