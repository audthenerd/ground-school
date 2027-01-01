// @vitest-environment jsdom
import { act, createElement, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';

import { useAuthSession } from '@/lib/hooks/use-auth-session';

afterEach(() => vi.unstubAllGlobals());

it('asks once for components mounting together, and again on refresh', async () => {
  let configured = false;
  const fetchMock = vi.fn(async () => Response.json({ authenticated: false, configured }));
  vi.stubGlobal('fetch', fetchMock);

  const seen: Record<string, ReturnType<typeof useAuthSession>> = {};
  function Reader({ name }: { name: string }) {
    const value = useAuthSession();
    useEffect(() => {
      seen[name] = value;
    });
    return null;
  }
  const root = createRoot(document.createElement('div'));
  await act(async () =>
    root.render([
      createElement(Reader, { key: 'a', name: 'a' }),
      createElement(Reader, { key: 'b', name: 'b' }),
    ]),
  );
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(seen.a.status).toBe('ready');
  expect(seen.b.session).toEqual({ authenticated: false, configured: false });

  configured = true;
  await act(async () => void (await seen.a.refresh()));
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(seen.a.session).toEqual({ authenticated: false, configured: true });

  // A later page asks again rather than reusing the first answer.
  await act(async () => root.render(createElement(Reader, { key: 'c', name: 'c' })));
  expect(fetchMock).toHaveBeenCalledTimes(3);
  await act(async () => root.unmount());
});
