/**
 * Agent Avatar Component
 * Displays agent avatar and name in chat messages
 */

'use client';

import { Avatar, AvatarImage, AvatarFallback } from '@/components/ui/avatar';
import { isDirectImageUrl, resolveAvatarImageSrc } from '@/lib/media/avatar-src';
import { mayNameAPoolAsset } from '@/lib/media/media-placeholder';
import { useAssetUrl } from '@/lib/media/use-asset-url';

interface AgentAvatarProps {
  avatar: string; // Image URL, asset id, or emoji
  color: string; // Theme color (hex)
  name: string; // Agent display name
  size?: 'sm' | 'md' | 'lg';
}

export default function AgentAvatar({ avatar, color, name, size = 'md' }: AgentAvatarProps) {
  const sizeClasses = {
    sm: 'size-6',
    md: 'size-8',
    lg: 'size-10',
  };

  const assetRef = mayNameAPoolAsset(avatar) ? avatar : undefined;
  const assetUrl = useAssetUrl(assetRef);
  const imageSrc = resolveAvatarImageSrc(avatar, assetUrl);
  const emojiFallback = !assetRef && !isDirectImageUrl(avatar) ? avatar : null;

  return (
    <div className="flex items-center gap-2 mb-2">
      <Avatar className={sizeClasses[size]} style={{ borderColor: color, borderWidth: 2 }}>
        {imageSrc ? (
          <>
            <AvatarImage src={imageSrc} alt={name} />
            <AvatarFallback style={{ backgroundColor: `${color}20`, color }}>
              {name.charAt(0)}
            </AvatarFallback>
          </>
        ) : (
          <AvatarFallback style={{ backgroundColor: `${color}20`, color }}>
            {emojiFallback || name.charAt(0)}
          </AvatarFallback>
        )}
      </Avatar>
      <span className="text-sm font-semibold" style={{ color }}>
        {name}
      </span>
    </div>
  );
}
