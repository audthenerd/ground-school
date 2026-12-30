'use client';

import { useEffect, useRef } from 'react';

import type { AuthSession } from '@/lib/hooks/use-auth-session';
import { AVATAR_OPTIONS, useUserProfileStore } from '@/lib/store/user-profile';

/** Fill an untouched nickname and avatar from the Google account, once per page. */
export function useSeedGoogleProfile(session: AuthSession | null) {
  const avatar = useUserProfileStore((s) => s.avatar);
  const nickname = useUserProfileStore((s) => s.nickname);
  const setAvatar = useUserProfileStore((s) => s.setAvatar);
  const setNickname = useUserProfileStore((s) => s.setNickname);
  const seededRef = useRef(false);

  useEffect(() => {
    if (!session?.authenticated || seededRef.current) return;
    seededRef.current = true;
    if (!nickname.trim() && (session.givenName || session.name)) {
      setNickname(session.givenName || session.name);
    }
    if (avatar === AVATAR_OPTIONS[0] && session.picture) {
      setAvatar(session.picture);
    }
  }, [session, nickname, avatar, setNickname, setAvatar]);
}
