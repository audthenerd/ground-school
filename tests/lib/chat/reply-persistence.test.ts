import { describe, expect, it } from 'vitest';

import { withFinishedReplies, withoutEmptyReplies } from '@/lib/chat/reply-persistence';
import type { ChatSession } from '@/lib/types/chat';

const session = (...messages: unknown[]) => ({ id: 's', messages }) as unknown as ChatSession;
const text = (value: string, partId?: string) => ({
  type: 'text',
  text: value,
  ...(partId ? { _partId: partId } : {}),
});

describe('saved replies', () => {
  it('saves a reply in full while it is still being revealed', () => {
    const live = [
      session(
        { id: 'u', role: 'user', parts: [text('Hi')] },
        { id: 'a', role: 'assistant', parts: [text('The AO', 'p0')] },
        { id: 'b', role: 'assistant', parts: [] },
      ),
    ];
    const saved = withFinishedReplies(
      live,
      new Map([
        ['a', new Map([['p0', 'The AOCG.']])],
        ['b', new Map([['p1', 'Yes.']])],
      ]),
    );
    expect(saved[0]!.messages.map(({ parts }) => parts)).toEqual([
      [text('Hi')],
      [text('The AOCG.', 'p0')],
      [text('Yes.', 'p1')],
    ]);
    expect(live[0]!.messages[2]!.parts).toEqual([]);
  });

  it('drops agent messages without a word, and nothing else', () => {
    const [restored] = withoutEmptyReplies([
      session(
        { id: 'u', role: 'user', parts: [] },
        { id: 'a', role: 'assistant', parts: [] },
        { id: 'b', role: 'assistant', parts: [text(' ')] },
        { id: 'c', role: 'assistant', parts: [{ type: 'action-spotlight' }] },
      ),
    ]);
    expect(restored!.messages.map(({ id }) => id)).toEqual(['u', 'c']);
  });
});
