'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Layers3, Loader2, LogOut } from 'lucide-react';
import { toast } from 'sonner';

import { AvatarDisplay } from '@/components/ui/avatar-display';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { UserProfileCard } from '@/components/user-profile';
import { useAuthSession } from '@/lib/hooks/use-auth-session';
import { useI18n } from '@/lib/hooks/use-i18n';
import { useSeedGoogleProfile } from '@/lib/hooks/use-seed-google-profile';
import { AVATAR_OPTIONS } from '@/lib/store/user-profile';

/**
 * The signed-in person's account (from Google, read-only) with sign-out, and
 * how they appear in class (editable). Admins and students share it. Without
 * Google sign-in there is no account, so only the second part shows.
 */
export default function ProfilePage() {
  const { t } = useI18n();
  const router = useRouter();
  const { status, session, refresh, signOut } = useAuthSession();
  const [signingOut, setSigningOut] = useState(false);
  useSeedGoogleProfile(session);

  const handleSignOut = async () => {
    setSigningOut(true);
    const signedOut = await signOut().catch(() => false);
    if (signedOut) {
      router.replace('/login');
      return;
    }
    setSigningOut(false);
    toast.error(t('profile.signOutFailed'));
  };

  const account = session?.authenticated ? session : null;

  return (
    <main
      data-testid="profile-page"
      className="min-h-[100dvh] bg-gray-50 px-4 py-8 text-foreground md:py-12 dark:bg-gray-900"
    >
      <div className="mx-auto w-full max-w-xl">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-2">
          <Button asChild variant="ghost">
            <Link href="/">
              <ArrowLeft className="rtl:rotate-180" />
              {t('profile.backHome')}
            </Link>
          </Button>
          {account?.isAdmin ? (
            <Button asChild variant="outline">
              <Link href="/admin/curriculum" data-testid="profile-open-admin">
                <Layers3 />
                {t('admin.openCurriculum')}
              </Link>
            </Button>
          ) : null}
        </div>

        <h1 className="mb-6 text-3xl font-semibold tracking-tight">{t('profile.title')}</h1>

        {status === 'loading' ? (
          <Card className="mb-8 h-40 animate-pulse" aria-hidden="true" />
        ) : status === 'error' ? (
          <Card className="mb-8 items-start gap-3 p-5" role="alert">
            <p className="text-sm">{t('profile.loadFailed')}</p>
            <Button variant="outline" onClick={() => void refresh()}>
              {t('profile.retry')}
            </Button>
          </Card>
        ) : account ? (
          <section aria-labelledby="profile-account-title" className="mb-8">
            <h2 id="profile-account-title" className="mb-2 text-sm font-medium">
              {t('profile.accountTitle')}
            </h2>
            <Card className="gap-5 p-5" data-testid="profile-account">
              <div className="flex items-center gap-4">
                <div className="size-14 shrink-0 overflow-hidden rounded-full ring-1 ring-border">
                  <AvatarDisplay src={account.picture || AVATAR_OPTIONS[0]} alt="" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-lg font-semibold break-words">
                      {account.name || account.email}
                    </p>
                    <Badge variant="secondary" data-testid="profile-role">
                      {account.isAdmin ? t('profile.roleAdmin') : t('profile.roleStudent')}
                    </Badge>
                  </div>
                  <p className="text-sm break-all text-muted-foreground">{account.email}</p>
                </div>
              </div>
              <Button
                variant="outline"
                size="lg"
                className="w-full"
                disabled={signingOut}
                aria-busy={signingOut}
                onClick={() => void handleSignOut()}
                data-testid="profile-sign-out"
              >
                {signingOut ? <Loader2 className="animate-spin" /> : <LogOut />}
                {t('auth.signOut')}
              </Button>
            </Card>
          </section>
        ) : null}

        <section aria-labelledby="profile-personal-title">
          <h2 id="profile-personal-title" className="mb-2 text-sm font-medium">
            {t('profile.personalTitle')}
          </h2>
          <UserProfileCard />
        </section>
      </div>
    </main>
  );
}
