// @vitest-environment jsdom
import { act, createElement, useEffect, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const modal = vi.hoisted(() => ({ onSuccess: null as null | (() => void) }));
vi.mock('@/components/access-code-modal', () => ({
  AccessCodeModal: ({ onSuccess }: { onSuccess: () => void }) => {
    modal.onSuccess = onSuccess;
    return null;
  },
}));
vi.mock('@/components/model-settings-init', () => ({ importLegacyModelSettings: vi.fn() }));
vi.mock('@/lib/model-settings/client', () => ({ modelSettingsClient: { load: vi.fn() } }));
vi.mock('@/lib/orchestration/registry/store', () => ({ reloadAgentRegistry: vi.fn() }));
const legacyImport = vi.hoisted(() => ({ resume: vi.fn(async () => ({ status: 'complete' })) }));
vi.mock('@/lib/legacy-browser-import', () => ({
  resumeLegacyBrowserImportAfterAccess: legacyImport.resume,
}));

import { AccessCodeGuard } from '@/components/access-code-guard';
import type { AccessStatus } from '@/lib/server/access-status';

type GuardProps = ComponentProps<typeof AccessCodeGuard>;

let host: HTMLDivElement;
beforeEach(() => {
  modal.onSuccess = null;
  legacyImport.resume.mockClear();
  host = document.createElement('div');
  document.body.appendChild(host);
});
afterEach(() => {
  host.remove();
});

/** Counts mounts: each mount is one round of the page's on-mount requests. */
function renderGuardedPage(initialStatus: AccessStatus) {
  const mounts = { count: 0 };
  function Page() {
    useEffect(() => {
      mounts.count += 1;
    }, []);
    return null;
  }
  const root = createRoot(host);
  return {
    root,
    mounts,
    render: () =>
      root.render(
        createElement(AccessCodeGuard, { initialStatus } as GuardProps, createElement(Page)),
      ),
  };
}

it('holds the page until the access code is accepted, then mounts it once', async () => {
  const { root, mounts, render } = renderGuardedPage({ enabled: true, authenticated: false });
  await act(async () => render());
  expect(mounts.count).toBe(0);
  expect(modal.onSuccess).not.toBeNull();

  await act(async () => modal.onSuccess!());
  expect(mounts.count).toBe(1);
  // The one-time import of this browser's earlier courses is resumed too.
  await vi.waitFor(() => expect(legacyImport.resume).toHaveBeenCalledTimes(1));
  await act(async () => root.unmount());
});

it('mounts the page once when the access cookie is already valid', async () => {
  const { root, mounts, render } = renderGuardedPage({ enabled: true, authenticated: true });
  await act(async () => render());
  expect(mounts.count).toBe(1);
  expect(modal.onSuccess).toBeNull();
  expect(legacyImport.resume).not.toHaveBeenCalled();
  await act(async () => root.unmount());
});

it('mounts the page once when no access code is required', async () => {
  const { root, mounts, render } = renderGuardedPage({ enabled: false, authenticated: false });
  await act(async () => render());
  expect(mounts.count).toBe(1);
  expect(modal.onSuccess).toBeNull();
  expect(legacyImport.resume).not.toHaveBeenCalled();
  await act(async () => root.unmount());
});

it('server-renders the page unless the access code is still needed', () => {
  const html = (initialStatus: AccessStatus) =>
    renderToString(
      createElement(
        AccessCodeGuard,
        { initialStatus } as GuardProps,
        createElement('p', null, 'the page'),
      ),
    );
  expect(html({ enabled: false, authenticated: false })).toContain('the page');
  expect(html({ enabled: true, authenticated: true })).toContain('the page');
  expect(html({ enabled: true, authenticated: false })).not.toContain('the page');
});
