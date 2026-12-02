import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FLASHCARD_NOTES } from '@/lib/classroom/flashcards';
import { POST } from '@/app/api/admin/flashcards/sample/route';

const mocks = vi.hoisted(() => ({
  isAdmin: vi.fn(),
  resolveModel: vi.fn(),
  callLLM: vi.fn(),
}));

vi.mock('@/lib/server/identity/with-owner', () => ({
  withRequestOwner: (
    _request: unknown,
    handler: (owner: { ownerId: string }, headers: Headers) => unknown,
  ) => handler({ ownerId: 'test-admin' }, new Headers()),
}));

vi.mock('@/lib/server/identity/require-admin', () => ({
  isAdminPrincipal: mocks.isAdmin,
  adminForbiddenResponse: (headers: Headers) => new Response(null, { status: 403, headers }),
}));
vi.mock('@/lib/server/resolve-model', () => ({ resolveModel: mocks.resolveModel }));
vi.mock('@/lib/ai/llm', () => ({ callLLM: mocks.callLLM }));

function request(contentType = 'application/json') {
  return new NextRequest('http://localhost/api/admin/flashcards/sample', {
    method: 'POST',
    headers: { 'Content-Type': contentType },
    body: JSON.stringify({ notes: 'Caller-provided input cannot become a sample source' }),
  });
}

function draft() {
  return FLASHCARD_NOTES.map(({ id, question, answer }) => ({ sourceId: id, question, answer }));
}

describe('sample flashcard generation', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.isAdmin.mockReturnValue(true);
    mocks.resolveModel.mockResolvedValue({ model: 'test-model', serverManaged: true });
  });

  it('generates a card for each built-in note and ignores caller-provided content', async () => {
    mocks.callLLM.mockResolvedValue({ text: JSON.stringify({ cards: draft() }) });
    const response = await POST(request());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      cards: draft().map((card) => ({ ...card, id: card.sourceId })),
    });
    const { prompt } = mocks.callLLM.mock.calls[0][0];
    expect(JSON.parse(prompt)).toEqual(
      FLASHCARD_NOTES.map(({ id, title, answer }) => ({ sourceId: id, title, text: answer })),
    );
  });

  it('rejects non-admin and non-JSON requests before calling the model', async () => {
    mocks.isAdmin.mockReturnValueOnce(false);
    expect((await POST(request())).status).toBe(403);
    expect((await POST(request('text/plain'))).status).toBe(415);
    expect(mocks.resolveModel).not.toHaveBeenCalled();
  });

  it('rejects a draft with a source outside the sample notes', async () => {
    const invalidCards = draft();
    mocks.callLLM.mockResolvedValue({
      text: JSON.stringify({
        cards: [{ ...invalidCards[0], sourceId: 'incorrect' }, ...invalidCards.slice(1)],
      }),
    });
    expect((await POST(request())).status).toBe(502);
  });

  it('rejects duplicate source references', async () => {
    const cards = draft().map((card) => ({
      ...card,
      sourceId: FLASHCARD_NOTES[0].id,
    }));
    mocks.callLLM.mockResolvedValue({ text: JSON.stringify({ cards }) });
    expect((await POST(request())).status).toBe(502);
  });
});
