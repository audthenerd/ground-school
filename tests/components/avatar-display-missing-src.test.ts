// @vitest-environment jsdom

import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';

import { AvatarDisplay } from '@/components/ui/avatar-display';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
afterEach(() => {
  if (root) act(() => root!.unmount());
  root = undefined;
  document.body.replaceChildren();
});

async function render(src: string | null | undefined) {
  const container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root!.render(createElement(AvatarDisplay, { src, alt: 'Wingman' })));
  return container;
}

describe('AvatarDisplay', () => {
  it.each([undefined, null, ''])(
    'shows the empty fallback for a missing avatar (%s)',
    async (src) => {
      const container = await render(src);
      expect(container.querySelector('img')).toBeNull();
      expect(container.querySelector('[role="img"]')?.getAttribute('aria-label')).toBe('Wingman');
    },
  );

  it('still shows an image avatar', async () => {
    const container = await render('/avatars/wingman.png');
    expect(container.querySelector('img')?.getAttribute('src')).toBe('/avatars/wingman.png');
  });
});
