import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BrowserKVStore } from '@openmaic/storage';

const backing = new Map<string, string>();
const storage: Storage = {
  get length() {
    return backing.size;
  },
  clear: () => backing.clear(),
  getItem: (k) => backing.get(k) ?? null,
  key: (i) => [...backing.keys()][i] ?? null,
  removeItem: (k) => void backing.delete(k),
  setItem: (k, v) => void backing.set(k, v),
};
vi.stubGlobal('localStorage', storage);
vi.stubGlobal('window', { localStorage: storage });
const kv = new BrowserKVStore({ storage });

const ada = {
  sub: 'ada',
  name: 'Ada Lovelace',
  givenName: 'Ada',
  picture: 'https://pictures.test/ada.png',
};
const team = {
  sub: 'team',
  name: 'The Team',
  givenName: 'Team',
  picture: 'https://pictures.test/team.png',
};
const DEFAULT_AVATAR = '/avatars/user.png';

/** A page load: fresh module state over whatever the browser has saved. */
async function load() {
  vi.resetModules();
  const mod = await import('@/lib/store/user-profile');
  return { ...mod, now: () => mod.useUserProfileStore.getState() };
}
async function loaded() {
  const page = await load();
  await page.useUserProfileStore.persist.rehydrate();
  return page;
}
const saved = () => kv.get<{ state: { accountId: string } }>('user-profile-storage', 'account');
const saveOld = (state: object) => kv.set('user-profile-storage', { state, version: 0 }, 'account');

beforeEach(() => backing.clear());

describe('class profile per account', () => {
  it('starts each account from its own Google details and keeps them apart', async () => {
    const page = await loaded();
    page.activateProfileAccount(ada);
    page.now().setAvatar('data:image/jpeg;base64,ada');
    page.now().setBio('I build radar tools');

    page.activateProfileAccount(team);
    expect(page.now()).toMatchObject({ nickname: 'Team', avatar: team.picture, bio: '' });

    page.activateProfileAccount(ada);
    expect(page.now()).toMatchObject({
      nickname: 'Ada',
      avatar: 'data:image/jpeg;base64,ada',
      bio: 'I build radar tools',
    });
  });

  it('remembers every account across page loads, whichever loads first', async () => {
    const first = await loaded();
    first.activateProfileAccount(ada);
    first.now().setBio('from Ada');
    first.activateProfileAccount(team);
    await vi.waitFor(async () => expect((await saved())?.state.accountId).toBe('team'));

    // The session answers before the saved profiles have been read.
    const second = await load();
    second.activateProfileAccount(ada);
    await vi.waitFor(() => expect(second.now().bio).toBe('from Ada'));
    expect(second.now().others.team).toMatchObject({ nickname: 'Team' });
  });

  it('does not show an older shared profile to a different account', async () => {
    await saveOld({ nickname: 'Ada', avatar: 'data:image/jpeg;base64,ada', bio: 'mine' });
    const page = await loaded();

    page.activateProfileAccount(team);
    expect(page.now()).toMatchObject({ nickname: 'Team', avatar: team.picture, bio: '' });

    // Its owner still gets it back.
    page.activateProfileAccount(ada);
    expect(page.now()).toMatchObject({ nickname: 'Ada', bio: 'mine' });
    expect(Object.keys(page.now().others)).toEqual(['team']);
  });

  it('leaves the profile alone without an account', async () => {
    await saveOld({ nickname: 'Guest', avatar: DEFAULT_AVATAR, bio: 'hi' });
    const page = await loaded();
    expect(page.now()).toMatchObject({ nickname: 'Guest', bio: 'hi', accountId: '' });
  });
});
