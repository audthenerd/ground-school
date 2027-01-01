/**
 * User Profile Store
 *
 * Persists avatar, nickname & bio through the `@openmaic/storage` KVStore in
 * the `account` scope: this is the learner's own identity, exactly the data a
 * server-backed deployment is expected to carry across their devices.
 *
 * People can share a browser, so each Google account has its own profile. The
 * top-level fields are the active account's; `others` holds the rest.
 */

import { create } from 'zustand';
import { persist } from 'zustand/middleware';

import { createKVPersistStorage, purgeLegacyPersistKey } from '@/lib/store/kv-persist';

/**
 * Bound after the store exists; see `onWriteRefused` for why it is not inlined.
 * The explicit annotation is what breaks the type cycle — inferring this from
 * the store would put the store back in its own definition.
 */
const recovery: { rehydrate?: () => void | Promise<void> } = {};

/** Predefined avatar options */
export const AVATAR_OPTIONS = [
  '/avatars/user.png',
  '/avatars/teacher-2.png',
  '/avatars/assist-2.png',
  '/avatars/clown-2.png',
  '/avatars/curious-2.png',
  '/avatars/note-taker-2.png',
  '/avatars/thinker-2.png',
] as const;

interface ProfileFields {
  /** Local avatar path or data-URL (for custom uploads) */
  avatar: string;
  nickname: string;
  bio: string;
}

/** The parts of a Google account that a class profile starts from. */
export interface ProfileAccount {
  sub: string;
  name: string;
  givenName: string;
  picture: string;
}

/** Owner of a profile made without sign-in, or before profiles were per account. */
const NO_ACCOUNT = '';

export interface UserProfileState extends ProfileFields {
  /** Google `sub` of the account the fields above belong to. */
  accountId: string;
  /** Profiles of the other accounts used in this browser, by `sub`. */
  others: Record<string, ProfileFields>;
  setAvatar: (avatar: string) => void;
  setNickname: (nickname: string) => void;
  setBio: (bio: string) => void;
}

const emptyProfile = (): ProfileFields => ({ avatar: AVATAR_OPTIONS[0], nickname: '', bio: '' });

const googleNickname = (account: ProfileAccount) => account.givenName || account.name;

/** Fill an untouched nickname and avatar from the Google account. */
function seeded(profile: ProfileFields, account: ProfileAccount): ProfileFields {
  return {
    ...profile,
    nickname: profile.nickname.trim() ? profile.nickname : googleNickname(account),
    avatar:
      profile.avatar === AVATAR_OPTIONS[0] && account.picture ? account.picture : profile.avatar,
  };
}

/** Whether an unowned profile was filled from this Google account. */
function cameFrom(profile: ProfileFields, account: ProfileAccount): boolean {
  return (
    (!!account.picture && profile.avatar === account.picture) ||
    (!!googleNickname(account) && profile.nickname === googleNickname(account))
  );
}

/**
 * The state with `account`'s profile active. An unowned profile is handed over
 * only to the account it came from; anyone else starts fresh, because it may be
 * another person's.
 */
function withAccount(state: UserProfileState, account: ProfileAccount): Partial<UserProfileState> {
  const { avatar, nickname, bio, accountId } = state;
  const current = { avatar, nickname, bio };
  if (accountId === account.sub) return seeded(current, account);

  const others = { ...state.others, [accountId]: current };
  const unowned = others[NO_ACCOUNT];
  let profile = others[account.sub];
  if (!profile && unowned && cameFrom(unowned, account)) {
    profile = unowned;
    delete others[NO_ACCOUNT];
  }
  delete others[account.sub];
  return { ...seeded(profile ?? emptyProfile(), account), accountId: account.sub, others };
}

export const useUserProfileStore = create<UserProfileState>()(
  persist(
    (set) => ({
      ...emptyProfile(),
      accountId: NO_ACCOUNT,
      others: {},
      setAvatar: (avatar) => set({ avatar }),
      setNickname: (nickname) => set({ nickname }),
      setBio: (bio) => set({ bio }),
    }),
    {
      name: 'user-profile-storage',
      storage: createKVPersistStorage<UserProfileState>('account', {
        // One recovery attempt when a write is refused because hydration never
        // succeeded — the backend may have come back since. Routed through a
        // variable assigned below rather than naming the store directly: a
        // self-reference here would make the store's own type circular and
        // silently widen every selector to `any`.
        onWriteRefused: () => recovery.rehydrate?.(),
      }),
    },
  ),
);

// Bound after the store exists so the `onWriteRefused` hook above stays free of
// a self-reference (see the comment there).
recovery.rehydrate = () => useUserProfileStore.persist.rehydrate();

let latestAccount: ProfileAccount | null = null;

function applyLatestAccount() {
  if (!latestAccount) return;
  const state = useUserProfileStore.getState();
  const next = withAccount(state, latestAccount);
  const keys = Object.keys(next) as (keyof UserProfileState)[];
  if (keys.some((key) => next[key] !== state[key])) useUserProfileStore.setState(next);
}

// Saved profiles load asynchronously and replace the state, so choose the
// account's profile again each time they arrive.
useUserProfileStore.persist.onFinishHydration(applyLatestAccount);

/** Show the class profile of the signed-in account. Safe to call repeatedly. */
export function activateProfileAccount(account: ProfileAccount): void {
  latestAccount = account;
  if (useUserProfileStore.persist.hasHydrated()) applyLatestAccount();
}

// Best-effort, fire-and-forget: drop the pre-cutover raw `localStorage` blob.
// It is never read (this store does not migrate legacy data), so a leftover is
// only garbage. No correctness depends on it.
purgeLegacyPersistKey('user-profile-storage');
