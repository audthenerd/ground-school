'use client';

import Link from 'next/link';

import { AvatarDisplay } from '@/components/ui/avatar-display';
import { useAuthSession } from '@/lib/hooks/use-auth-session';
import { useI18n } from '@/lib/hooks/use-i18n';
import { AVATAR_OPTIONS } from '@/lib/store/user-profile';
import { cn } from '@/lib/utils';

interface ProfileLinkProps {
  readonly testId: string;
  readonly className?: string;
}

/**
 * The signed-in person's picture and name, linking to /profile. Shown at the
 * bottom left of both the home page and the admin console. Renders nothing
 * when nobody is signed in.
 */
export function ProfileLink({ testId, className }: ProfileLinkProps) {
  const { t } = useI18n();
  const { session } = useAuthSession();
  if (!session?.authenticated) return null;

  return (
    <Link
      href="/profile"
      data-testid={testId}
      title={t('profile.open')}
      className={cn(
        'flex items-center gap-2.5 rounded-lg px-2 py-2 transition-colors hover:bg-muted',
        className,
      )}
    >
      <span className="size-8 shrink-0 overflow-hidden rounded-full ring-1 ring-border">
        <AvatarDisplay src={session.picture || AVATAR_OPTIONS[0]} alt="" />
      </span>
      <span className="min-w-0">
        <span className="block truncate text-sm font-medium text-foreground">
          {session.name || session.email}
        </span>
        <span className="block truncate text-xs text-muted-foreground">{t('profile.open')}</span>
      </span>
    </Link>
  );
}
