'use client';

import { resolveAvatarImageSrc } from '@/lib/media/avatar-src';
import { mayNameAPoolAsset } from '@/lib/media/media-placeholder';
import { useAssetUrl } from '@/lib/media/use-asset-url';
import { cn } from '@/lib/utils';

interface AvatarDisplayProps {
  /** Stored characters can lack an avatar; missing shows the empty fallback. */
  readonly src: string | null | undefined;
  readonly alt?: string;
  readonly className?: string;
}

export function AvatarDisplay({ src: rawSrc, alt, className }: AvatarDisplayProps) {
  const src = rawSrc ?? '';
  const assetRef = mayNameAPoolAsset(src) ? src : undefined;
  const assetUrl = useAssetUrl(assetRef);
  const displaySrc = resolveAvatarImageSrc(src, assetUrl);

  if (displaySrc) {
    return (
      <img
        src={displaySrc}
        alt={alt || ''}
        className={cn('w-full h-full object-cover', className)}
      />
    );
  }

  if (assetRef) {
    // Asset lease still pending (or missing) — keep layout, avoid showing the id.
    return <span aria-hidden className={cn('block w-full h-full bg-slate-200/80', className)} />;
  }

  return (
    <span
      role="img"
      aria-label={alt || ''}
      className={cn('flex items-center justify-center w-full h-full select-none', className)}
    >
      {src}
    </span>
  );
}
