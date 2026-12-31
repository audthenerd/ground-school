// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ useModelSettingsView: vi.fn(() => null), dialogLoads: 0 }));
vi.mock('@/lib/model-settings/use-model-settings', () => ({
  useModelSettingsView: mocks.useModelSettingsView,
}));
vi.mock('@/lib/hooks/use-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }));
vi.mock('@/components/settings/settings-dialog', () => {
  mocks.dialogLoads += 1;
  return { SettingsDialog: ({ open }: { open: boolean }) => (open ? 'the dialog' : null) };
});

import { SettingsDialog } from '@/components/settings';

it('reads the model settings with the page, and the dialog only once opened', async () => {
  const host = document.createElement('div');
  const root = createRoot(host);
  const render = (open: boolean) =>
    act(async () => root.render(createElement(SettingsDialog, { open, onOpenChange: () => {} })));

  await render(false);
  expect(mocks.useModelSettingsView).toHaveBeenCalled();
  expect(mocks.dialogLoads).toBe(0);

  await render(true);
  await vi.waitFor(() => expect(host.textContent).toBe('the dialog'));
  expect(mocks.dialogLoads).toBe(1);
  await render(false);
  expect(host.textContent).toBe('');
  await act(async () => root.unmount());
});
