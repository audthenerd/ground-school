import type { UIMessage } from 'ai';

import type { ChatMessageMetadata, ChatSession } from '@/lib/types/chat';

type Message = UIMessage<ChatMessageMetadata>;
type Part = Message['parts'][number];

/** The finished text of streamed segments: message id, then part id. */
export type FinishedReplies = ReadonlyMap<string, ReadonlyMap<string, string>>;

const partIdOf = (part: Part) => (part as { _partId?: string })._partId;

/**
 * Sessions as they are saved: a reply that has arrived but is still being
 * revealed is written out in full, so a reload never cuts it short.
 */
export function withFinishedReplies(
  sessions: ChatSession[],
  finished: FinishedReplies,
): ChatSession[] {
  if (finished.size === 0) return sessions;
  return sessions.map((session) => {
    if (!session.messages.some(({ id }) => finished.has(id))) return session;
    return {
      ...session,
      messages: session.messages.map((message) => {
        const segments = finished.get(message.id);
        if (!segments) return message;
        const parts = message.parts.map((part) => {
          const text = segments.get(partIdOf(part) ?? '');
          return text === undefined ? part : ({ ...part, text } as Part);
        });
        const shown = new Set(message.parts.map(partIdOf));
        for (const [partId, text] of segments) {
          if (!shown.has(partId)) parts.push({ type: 'text', text, _partId: partId } as Part);
        }
        return { ...message, parts };
      }),
    };
  });
}

/** Drop the agent messages a reload caught before their first word. */
export function withoutEmptyReplies(sessions: ChatSession[]): ChatSession[] {
  return sessions.map((session) => {
    const messages = session.messages.filter(
      (message) =>
        message.role !== 'assistant' ||
        message.parts.some((part) => part.type !== 'text' || part.text.trim() !== ''),
    );
    return messages.length === session.messages.length ? session : { ...session, messages };
  });
}
