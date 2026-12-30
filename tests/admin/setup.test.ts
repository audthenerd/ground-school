import { describe, expect, it } from 'vitest';

import { setupChecks } from '@/lib/admin/setup';
import type { SharedProviderView, SharedSlotView } from '@/lib/model-settings/managed';

const provider = (id: string, capabilities: SharedProviderView['capabilities']) =>
  ({
    id,
    preset: id,
    presetName: id,
    models: [],
    capabilities,
    key: { set: true },
  }) satisfies SharedProviderView;
const model = (id: string) => ({ id, name: id });

describe('setupChecks', () => {
  it('tests every assigned model and backup once, and one model of an unused provider', () => {
    const slots: SharedSlotView[] = [
      {
        slot: 'llm',
        capability: 'chat',
        parent: null,
        assignment: { model: 'a:m1', fallback: 'b:org/m2:free' },
      },
      { slot: 'classroom', capability: 'chat', parent: 'llm', assignment: 'a:m1' },
      { slot: 'tts', capability: 'tts', parent: null, assignment: 'voice' },
      { slot: 'image', capability: 'image', parent: null, assignment: null },
      { slot: 'video', capability: 'video', parent: null, assignment: 'gone' },
    ];
    const providers = [
      provider('a', { chat: [model('m1'), model('m9')] }),
      provider('b', { chat: [model('org/m2:free')] }),
      provider('voice', { tts: [] }),
      provider('spare', { image: [model('i')], chat: [model('c1'), model('c2')] }),
    ];
    expect(setupChecks({ providers, slots })).toEqual([
      { capability: 'chat', provider: 'a', model: 'm1' },
      { capability: 'chat', provider: 'b', model: 'org/m2:free' },
      { capability: 'tts', provider: 'voice' },
      { capability: 'chat', provider: 'spare', model: 'c1' },
    ]);
  });
});
