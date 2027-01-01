import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { ChatSessionComponent } from '@/components/chat/chat-session';
import type { ChatSession } from '@/lib/types/chat';

vi.mock('@/lib/hooks/use-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));

describe('ChatSessionComponent markup contract', () => {
  it('preserves newlines in the shared message text wrapper', () => {
    const session: ChatSession = {
      id: 'session-1',
      type: 'qa',
      title: 'Q&A',
      status: 'active',
      messages: [
        {
          id: 'message-1',
          role: 'user',
          parts: [{ type: 'text', text: 'first line\nsecond line' }],
          metadata: { originalRole: 'user', senderName: 'You' },
        },
      ],
      config: { agentIds: ['default-1'] },
      toolCalls: [],
      pendingToolCalls: [],
      createdAt: 1,
      updatedAt: 1,
    };

    const html = renderToStaticMarkup(
      createElement(ChatSessionComponent, { session, isActive: false }),
    );

    expect(html).toContain('class="whitespace-pre-wrap break-words"');
    expect(html).toContain('first line\nsecond line');
  });

  it('renders separate stop and continue controls during soft-closing', () => {
    const session: ChatSession = {
      id: 'session-1',
      type: 'qa',
      title: 'Q&A',
      status: 'soft-closing',
      messages: [],
      config: { agentIds: ['default-1'] },
      toolCalls: [],
      pendingToolCalls: [],
      createdAt: 1,
      updatedAt: 1,
      softCloseDeadline: Date.now() + 15_000,
    };

    const html = renderToStaticMarkup(
      createElement(ChatSessionComponent, {
        session,
        isActive: true,
        onEndSession: vi.fn(),
        onContinueSession: vi.fn(),
      }),
    );

    expect(html).toContain('chat.endQA');
    expect(html).toContain('chat.softClosing');
    expect(html).not.toContain('animate-ping');
  });

  it.each([
    ['a sent question waits for an agent', 'user', 'How?', true, true],
    ['an agent has started but said nothing', 'assistant', '', true, true],
    ['the reply has started', 'assistant', 'Like this.', true, false],
    ['nothing is streaming', 'user', 'How?', false, false],
  ] as const)(
    'shows waiting words only while waiting: %s',
    (_name, role, text, streaming, shown) => {
      const session: ChatSession = {
        id: 'session-1',
        type: 'wingman_qa',
        title: 'Wingman',
        status: 'active',
        messages: [
          {
            id: 'message-1',
            role,
            parts: text ? [{ type: 'text', text }] : [],
            metadata: { originalRole: role === 'user' ? 'user' : 'agent', senderName: 'Someone' },
          },
        ],
        config: { agentIds: ['default-1'] },
        toolCalls: [],
        pendingToolCalls: [],
        createdAt: 1,
        updatedAt: 1,
      };

      const html = renderToStaticMarkup(
        createElement(ChatSessionComponent, { session, isActive: true, isStreaming: streaming }),
      );

      expect(html.split('chat.waiting.').length - 1).toBe(shown ? 1 : 0);
    },
  );
});
