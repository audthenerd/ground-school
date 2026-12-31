'use client';

import { lazyComponent } from '@/lib/utils/lazy-component';
import type { StageMode } from '@/lib/types/stage';
import { PlaybackScreenCanvas } from './ScreenCanvas';

// The editable canvas brings the rich-text editor, which playback never shows.
const Canvas = lazyComponent(
  () => import('./Canvas').then((module) => module.default),
  () => <div className="h-full w-full" aria-busy="true" />,
);

/**
 * Slide Editor - wraps Canvas with SceneProvider
 */
export function SlideEditor({ mode }: { readonly mode: StageMode }) {
  return (
    <div className="flex flex-col h-full">
      <div className="flex-1 overflow-hidden">
        {mode === 'autonomous' ? <Canvas /> : <PlaybackScreenCanvas />}
      </div>
    </div>
  );
}
