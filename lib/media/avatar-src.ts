import { mayNameAPoolAsset } from '@/lib/media/media-placeholder';

/** Browser-ready image URL shapes (path, remote, or data URL). */
export function isDirectImageUrl(src: string): boolean {
  return src.startsWith('http') || src.startsWith('data:') || src.startsWith('/');
}

/**
 * Pick the `<img src>` for an agent/user avatar.
 * Pool asset ids (`ast_…`) use the resolved lease URL; everything else keeps
 * direct URL/path handling or falls back to null (emoji/letter in the UI).
 */
export function resolveAvatarImageSrc(
  src: string,
  assetUrl: string | null | undefined,
): string | null {
  if (mayNameAPoolAsset(src)) return assetUrl ?? null;
  if (isDirectImageUrl(src)) return src;
  return null;
}
