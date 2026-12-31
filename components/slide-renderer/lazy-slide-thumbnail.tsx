'use client';

import { ThumbnailSkeleton } from '@/components/discovery/thumbnail-skeleton';
import { lazyComponent } from '@/lib/utils/lazy-component';

const load = () => import('./SlideThumbnail').then((module) => module.SlideThumbnail);

/** `SlideThumbnail` without the slide renderer in the page's own download. */
export const SlideThumbnail = lazyComponent(load, () => (
  <div className="relative aspect-[16/9] w-full">
    <ThumbnailSkeleton />
  </div>
));

/** Start the download early, alongside the course list the thumbnails wait for. */
export function preloadSlideThumbnail(): void {
  void load().catch(() => undefined);
}
