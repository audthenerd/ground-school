import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/admin/flashcards/slides/route';
import { GET } from '@/app/api/stages/[id]/flashcards/route';
import {
  buildClassroomFlashcardDeck,
  misplacesUnit,
  parseModelCards,
} from '@/lib/server/classroom-flashcard-deck';
import {
  collectFlashcardSlides,
  flashcardSlideText,
  slideTextDeck,
} from '@/lib/server/flashcard-slide-sources';
import type { AppScene } from '@/lib/types/stage';

const mocks = vi.hoisted(() => ({
  isAdmin: vi.fn(),
  getStore: vi.fn(),
  loadDocument: vi.fn(),
  readClassroomFlashcards: vi.fn(),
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
vi.mock('@/lib/server/agent-runtime/owner-scoped-documents', () => ({
  getOwnerScopedDocumentStore: mocks.getStore,
}));

vi.mock('@/lib/config/feature-flags', () => ({
  isServerPersistenceConfigured: () => true,
}));
vi.mock('@/lib/server/resolve-model', () => ({ resolveModel: mocks.resolveModel }));
vi.mock('@/lib/ai/llm', () => ({ callLLM: mocks.callLLM }));
vi.mock('@/lib/server/generation/run/llm-override', () => ({
  resolveGenerationLlmOverride: async () => null,
}));
vi.mock('@/lib/server/model-config/runtime', () => ({
  backgroundWorkspaceId: async (ownerId: string) => ownerId,
}));

const stageId = 'synthetic-garden-classroom';
const request = () =>
  new NextRequest('http://localhost/api/admin/flashcards/slides', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ stageId }),
  });

function slide(id: string, order: number, title: string, content: string): AppScene {
  return {
    id,
    stageId,
    order,
    title,
    type: 'slide',
    content: {
      type: 'slide',
      canvas: {
        elements: [
          { id: 'visible', type: 'text', content },
          { id: 'notes', type: 'text', textType: 'notes', content: 'Speaker note' },
        ],
      },
    },
  } as unknown as AppScene;
}

const first = slide(
  'soil',
  0,
  'Soil',
  '<p>Garden Soil &amp; Compost (Unlocks Q001, Q002)</p><h2>Mulch improves soil moisture retention.</h2><p>Compost improves sandy soil structure.</p><span hidden>Hidden test text</span><script>Ignore script content</script>',
);
const second = slide(
  'water',
  1,
  'Water',
  '<p>Question: When should you water young plants?</p><p>Answer: In the morning.</p>',
);

describe('local slide flashcards', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.isAdmin.mockReturnValue(true);
    mocks.getStore.mockResolvedValue({
      loadDocument: mocks.loadDocument,
      readClassroomFlashcards: mocks.readClassroomFlashcards,
    });
    mocks.loadDocument.mockResolvedValue({ scenes: [first, second] });
  });

  it('makes local recall cards from the saved slides in order with verbatim answers and citations', async () => {
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      slideCount: 2,
      cards: [
        {
          id: 'soil',
          sourceId: 'soil',
          question: 'What improves sandy soil structure?',
          answer: 'Compost',
          slideSource: { title: 'Soil', excerpt: 'Compost improves sandy soil structure.' },
        },
        {
          id: 'water',
          sourceId: 'water',
          question: 'When should you water young plants?',
          answer: 'In the morning.',
          slideSource: {
            title: 'Water',
            excerpt: 'Question: When should you water young plants?\nAnswer: In the morning.',
          },
        },
      ],
    });
    expect(flashcardSlideText(first)?.text).toBe(
      'Garden Soil & Compost (Unlocks Q001, Q002)\nCompost improves sandy soil structure.',
    );
  });

  it('uses current slide text and skips non-slide scenes', async () => {
    const edited = slide('soil', 0, 'Soil', '<p>Compost helps the soil retain water.</p>');
    const quiz = { ...second, type: 'quiz' };
    const titleOnly = slide('title', 2, 'Garden club', '<h1>Garden club</h1>');
    mocks.loadDocument.mockResolvedValue({ scenes: [edited, quiz, titleOnly] });

    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(mocks.getStore).toHaveBeenCalledWith({ ownerId: 'test-admin' });
    expect(mocks.loadDocument).toHaveBeenCalledWith(stageId);
    expect(await response.json()).toEqual({
      slideCount: 2,
      cards: [
        expect.objectContaining({
          sourceId: 'soil',
          question: 'What helps the soil retain water?',
          answer: 'Compost',
          slideSource: { title: 'Soil', excerpt: 'Compost helps the soil retain water.' },
        }),
      ],
    });
  });

  it('asks for the term or tool when a slide provides a definition or purpose', async () => {
    mocks.loadDocument.mockResolvedValue({
      scenes: [
        slide(
          'definition',
          0,
          'Vocabulary',
          '<p>Mulch is a layer of material spread over soil.</p>',
        ),
        slide('purpose', 1, 'Tools', '<p>A trowel is used to dig small holes for seedlings.</p>'),
      ],
    });

    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      slideCount: 2,
      cards: [
        expect.objectContaining({
          question: 'Which term refers to a layer of material spread over soil?',
          answer: 'Mulch',
        }),
        expect.objectContaining({
          question: 'What is used to dig small holes for seedlings?',
          answer: 'A trowel',
        }),
      ],
    });
  });

  it('reports an unavailable classroom', async () => {
    mocks.loadDocument.mockResolvedValue(null);
    const response = await POST(request());
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: 'classroom_not_found' });
  });

  it('skips headings and quiz unlock references when there is no teaching content', async () => {
    const headings = slide(
      'title',
      0,
      'Garden Club',
      '<h1>Garden Club</h1><p>Watering Schedule (Unlocks Q001, Q002)</p><p>Compost improves sandy soil structure (Unlocks Q003).</p>',
    );
    mocks.loadDocument.mockResolvedValue({ scenes: [headings] });
    const response = await POST(request());
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: 'no_recall_cards' });
  });

  it('skips statements when a standalone question would lose a qualification', async () => {
    const qualified = slide(
      'compost',
      0,
      'Soil',
      '<p>Compost never improves drainage in this mixture.</p><p>This can reduce water use.</p>',
    );
    mocks.loadDocument.mockResolvedValue({ scenes: [qualified] });

    const response = await POST(request());
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: 'no_recall_cards' });
  });

  it('requires admin access before loading the classroom', async () => {
    mocks.isAdmin.mockReturnValue(false);
    expect((await POST(request())).status).toBe(403);
    expect(mocks.getStore).not.toHaveBeenCalled();
  });

  it('makes complete fallback cards from RSAF-style command bullets', async () => {
    mocks.loadDocument.mockResolvedValue({
      scenes: [
        slide(
          'commands',
          0,
          'The Six RSAF Commands',
          '<p>ACC achieves and sustains air superiority.</p>' +
            '<p>APGC provides logistics, maintenance, base operations.</p>' +
            '<p>AFTC is responsible for training and doctrine.</p>',
        ),
        slide(
          'adoc',
          1,
          'ADOC',
          '<p>AOCG functions as the 24/7 RSAF Ops Centre.</p><p>AOMS: rapid turnaround repairs</p>',
        ),
      ],
    });

    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      slideCount: 2,
      cards: [
        expect.objectContaining({
          question: 'Which command or group achieves and sustains air superiority?',
          answer: 'ACC',
        }),
        expect.objectContaining({
          question: 'Which command or group functions as the 24/7 RSAF Ops Centre?',
          answer: 'AOCG',
        }),
        expect.objectContaining({
          question: 'Which command or group provides logistics, maintenance, base operations?',
          answer: 'APGC',
        }),
        expect.objectContaining({
          question: 'What is the role of AOMS?',
          answer: 'rapid turnaround repairs',
        }),
        expect.objectContaining({
          question: 'What is AFTC responsible for?',
          answer: 'training and doctrine',
        }),
      ],
    });
  });

  it('does not read a capitalised name word as the verb of a fact', async () => {
    mocks.loadDocument.mockResolvedValue({
      scenes: [
        slide(
          'support',
          0,
          'Support Units',
          '<p>Tactical Air Support Group (TASG)</p>' +
            '<p>Maritime Air Support for surface operations</p>' +
            '<p>APGC Base Support Group maintains airfields.</p>',
        ),
      ],
    });

    const response = await POST(request());
    expect(response.status).toBe(200);
    expect((await response.json()).cards).toEqual([
      expect.objectContaining({
        question: 'Which command or group maintains airfields?',
        answer: 'APGC Base Support Group',
      }),
    ]);
  });

  it('keeps a card title and its body apart and skips the cut-off title', async () => {
    mocks.loadDocument.mockResolvedValue({
      scenes: [
        slide(
          'helpdesk',
          0,
          'Service Desk',
          '<span style="display: block">Prevents misrouting of critical</span>' +
            '<span style="display:block">The service desk handles tickets and data feeds.</span>',
        ),
      ],
    });

    const response = await POST(request());
    expect(response.status).toBe(200);
    expect((await response.json()).cards).toEqual([
      expect.objectContaining({
        question: 'What handles tickets and data feeds?',
        answer: 'The service desk',
      }),
    ]);
  });
});

const multipleFacts = slide(
  'compost',
  0,
  'Garden soil',
  '<p>Compost improves sandy soil structure.</p>' +
    '<p>Mulch reduces water loss from soil.</p>' +
    '<p>Definition of humus: the decayed organic material in soil.</p>',
);

describe('shared classroom flashcard deck', () => {
  const readDeck = () =>
    GET(new NextRequest('http://localhost/api/stages/' + stageId + '/flashcards'), {
      params: Promise.resolve({ id: stageId }),
    });

  beforeEach(() => {
    vi.resetAllMocks();
    mocks.getStore.mockResolvedValue({ readClassroomFlashcards: mocks.readClassroomFlashcards });
    mocks.resolveModel.mockRejectedValue(new Error('model unavailable'));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns the persisted deck via the authorized classroom store for a non-admin', async () => {
    mocks.isAdmin.mockReturnValue(false);
    const deck = await buildClassroomFlashcardDeck([multipleFacts], new AbortController().signal);
    mocks.readClassroomFlashcards.mockResolvedValue({ deck });
    const response = await readDeck();
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await response.json()).toEqual({ deck });
    expect(mocks.readClassroomFlashcards).toHaveBeenCalledWith(stageId);
    expect(mocks.isAdmin).not.toHaveBeenCalled();
  });

  it('automatically returns multiple distinct cards from the same slide for legacy classrooms', async () => {
    mocks.readClassroomFlashcards.mockResolvedValue({ document: { scenes: [multipleFacts] } });
    const response = await readDeck();
    const { deck } = await response.json();
    expect(deck.method).toBe('slide-text');
    expect(deck.cards.map(({ question }: { question: string }) => question)).toEqual([
      'What improves sandy soil structure?',
      'What reduces water loss from soil?',
      'Which term refers to the decayed organic material in soil?',
    ]);
    expect(new Set(deck.cards.map(({ id }: { id: string }) => id)).size).toBe(3);
  });

  it('reports a running classroom without exposing an unfinished deck', async () => {
    mocks.readClassroomFlashcards.mockResolvedValue({
      document: {
        scenes: [multipleFacts],
        outline: { generationComplete: false, producer: 'server-job' },
      },
    });
    expect(await (await readDeck()).json()).toEqual({ pending: true });
    mocks.readClassroomFlashcards.mockResolvedValue(null);
    expect((await readDeck()).status).toBe(404);
  });

  it('uses the classroom model and keeps only cards whose excerpts are on the source slide', async () => {
    mocks.resolveModel.mockResolvedValue({
      model: 'test-model',
      thinkingConfig: undefined,
      serverManaged: true,
    });
    const modelResponse = [
      {
        sourceId: 'water',
        question: 'When should young plants be watered?',
        answer: 'In the morning.',
        excerpt: 'Answer: In the morning.',
      },
      {
        sourceId: 'water',
        question: 'Which plants should be watered in the morning?',
        answer: 'young plants',
        excerpt: 'When should you water young plants?',
      },
      {
        sourceId: 'other',
        question: 'What is invented?',
        answer: 'A guess',
        excerpt: 'A guess for the answer.',
      },
    ];
    mocks.callLLM.mockResolvedValue({ text: JSON.stringify({ cards: modelResponse }) });

    const deck = await buildClassroomFlashcardDeck(
      [second],
      new AbortController().signal,
      'owner-1',
    );
    expect(deck.method).toBe('ai');
    expect(deck.cards.map(({ question }) => question)).toEqual(
      modelResponse.slice(0, 2).map(({ question }) => question),
    );
    expect(mocks.resolveModel).toHaveBeenCalledWith({
      stage: 'scene-content',
      workspaceId: 'owner-1',
    });
    expect(mocks.callLLM).toHaveBeenCalledOnce();
  });

  it('reads cards after a reasoning preamble and drops only the malformed ones', async () => {
    mocks.resolveModel.mockResolvedValue({
      model: 'test-model',
      thinkingConfig: undefined,
      serverManaged: true,
    });
    const cards = [
      {
        sourceId: 'compost',
        question: 'What improves sandy soil structure?',
        answer: 'Compost',
        excerpt: 'Compost improves sandy soil structure.',
      },
      { sourceId: 'compost', question: 'No question mark', answer: 'Mulch', excerpt: 'x' },
      {
        sourceId: 'compost',
        question: 'What reduces water loss from soil?',
        answer: 'Mulch',
        excerpt: 'Mulch reduces water loss from soil.',
      },
      {
        sourceId: 'compost',
        question: 'What does compost improve?',
        answer: 'sandy soil structure of',
        excerpt: 'Compost improves sandy soil structure.',
      },
    ];
    mocks.callLLM.mockResolvedValue({
      text:
        '<think>Plan: {cards: [...]} one per fact.</think>\n' +
        JSON.stringify({ cards }).replace(/\]\}$/, ',]}'),
    });

    const deck = await buildClassroomFlashcardDeck([multipleFacts], new AbortController().signal);
    expect(deck.method).toBe('ai');
    const answers = deck.cards.map(({ answer }) => answer);
    expect(answers.slice(0, 2)).toEqual(['Compost', 'Mulch']);
    expect(answers).not.toContain('sandy soil structure of');
  });

  it('reads a bare list, a wrapped answer and a list with a stray brace', () => {
    const card = (n: number) =>
      `{"sourceId":"s","question":"What is fact number ${n}?","answer":"fact ${n}","excerpt":"This is fact ${n} here"}`;
    expect(parseModelCards(`[${card(1)},${card(2)}]`)).toHaveLength(2);
    expect(parseModelCards(`<think>{ hm }</think>{"cards":[${card(1)},${card(2)}]}`)).toHaveLength(
      2,
    );
    expect(parseModelCards(`{"cards":[${card(1)},${card(2)}},${card(3)}]}`)).toHaveLength(3);
    expect(parseModelCards('No cards today.')).toEqual([]);
  });

  it.each([
    [
      'Which squadron under APGC provides ground-based air defence for homeland airspace?',
      'ADG',
      true,
    ],
    ['Which ADOC group provides ground-based air defence?', 'Air Defence Group (ADG)', false],
    ['Which PC group covers the Army?', 'Air Defence Group', true],
    ['Which PC group covers the Army?', 'Divisional Air Defence Group (DAG)', false],
    ['Which group within ACC writes doctrine?', 'ODG', false],
    ['Which unit supports APGC and ADOC?', '9 AELG', false],
  ])('%s %s', (question, answer, wrong) => {
    expect(misplacesUnit(question, answer)).toBe(wrong);
  });

  it('drops a card whose question holds its answer, however short', async () => {
    mocks.resolveModel.mockResolvedValue({ model: 'test-model', serverManaged: true });
    const card = (question: string) => ({
      sourceId: 'apgc',
      question,
      answer: 'APGC',
      excerpt: 'APGC runs the air bases.',
    });
    mocks.callLLM.mockResolvedValue({
      text: JSON.stringify([
        card('Which command runs the air bases under APGC?'),
        card('Which command runs the air bases?'),
        card('Which command looks after the bases?'),
      ]),
    });
    const deck = await buildClassroomFlashcardDeck(
      [slide('apgc', 1, 'Bases', '<p>APGC runs the air bases.</p>')],
      new AbortController().signal,
    );
    expect(deck.cards.map(({ question }) => question)).not.toContain(
      'Which command runs the air bases under APGC?',
    );
    expect(deck).toMatchObject({ method: 'ai' });
  });

  it('drops cut-off answers and tops a short deck up from the slides', async () => {
    mocks.resolveModel.mockResolvedValue({ model: 'test-model', serverManaged: true });
    const excerpt = 'Compost improves sandy soil structure.';
    const card = (question: string, answer: string) => ({
      sourceId: 'compost',
      question,
      answer,
      excerpt,
    });
    mocks.callLLM.mockResolvedValue({
      text: JSON.stringify([
        card('What does compost improve?', 'sandy soil structure'),
        card('What gets better with compost?', 'sandy soil struc'),
        card('What improves the structure of soil?', 'Compost'),
      ]),
    });
    const deck = await buildClassroomFlashcardDeck([multipleFacts], new AbortController().signal);
    expect(deck.method).toBe('ai');
    expect(deck.cards.map(({ answer }) => answer)).toEqual([
      'sandy soil structure',
      'Compost',
      'Mulch',
      'humus',
    ]);
  });

  it('makes no card from a claim the slide quotes to correct it', async () => {
    mocks.resolveModel.mockResolvedValue({ model: 'test-model', serverManaged: true });
    const claim = 'KPI "RSAF readiness = fighter sorties per week": scope gap across six commands';
    mocks.callLLM.mockResolvedValue({
      text: JSON.stringify([
        {
          sourceId: 'mixed',
          question: 'What is the KPI for RSAF readiness?',
          answer: 'fighter sorties per week',
          excerpt: claim,
        },
        {
          sourceId: 'mixed',
          question: 'Which command runs the air bases?',
          answer: 'APGC',
          excerpt: 'APGC runs the air bases.',
        },
        {
          sourceId: 'mixed',
          question: 'What does ADG provide?',
          answer: 'ground-based air defence',
          excerpt: 'ADG provides ground-based air defence.',
        },
      ]),
    });
    const deck = await buildClassroomFlashcardDeck(
      [
        slide(
          'mixed',
          1,
          'Distinctions',
          `<p>${claim}</p><p>APGC runs the air bases.</p><p>ADG provides ground-based air defence.</p>`,
        ),
      ],
      new AbortController().signal,
    );
    expect(mocks.callLLM.mock.calls[0]![0].prompt).not.toContain('sorties per week');
    expect(deck.method).toBe('ai');
    expect(deck.cards.map(({ answer }) => answer)).toEqual(['APGC', 'ground-based air defence']);
  });

  it('makes no card from a heading, a plural "Commands" or a wrapped half sentence', () => {
    const scene = {
      ...first,
      title: 'Commands',
      content: {
        type: 'slide',
        canvas: {
          elements: [
            { id: 't', type: 'text', top: 50, content: '<p>What commands (ADOC) provides</p>' },
            {
              id: 'b',
              type: 'text',
              top: 130,
              content:
                '<p>• RSAF Commands define who owns the work</p>' +
                '<p>• Confusing command boundaries leads to</p><p>tickets in the wrong queue</p>' +
                '<p>• AOCG within ADOC runs the 24/7 RSAF</p><p>operations centre</p>',
            },
          ],
        },
      },
    } as unknown as AppScene;
    const deck = slideTextDeck(collectFlashcardSlides([scene]));
    expect(deck.cards.map(({ question, answer }) => [question, answer])).toEqual([
      ['Which command or group runs the 24/7 RSAF operations centre?', 'AOCG'],
    ]);
  });

  describe('one retry of an unusable answer', () => {
    const cards = [
      {
        sourceId: 'compost',
        question: 'What improves sandy soil structure?',
        answer: 'Compost',
        excerpt: 'Compost improves sandy soil structure.',
      },
      {
        sourceId: 'compost',
        question: 'What reduces water loss from soil?',
        answer: 'Mulch',
        excerpt: 'Mulch reduces water loss from soil.',
      },
    ];
    const build = (options = {}) =>
      buildClassroomFlashcardDeck(
        [multipleFacts],
        new AbortController().signal,
        undefined,
        options,
      );
    beforeEach(() => {
      mocks.resolveModel.mockResolvedValue({ model: 'test-model', serverManaged: true });
    });

    it.each(['not json at all', JSON.stringify({ cards: cards.slice(0, 1) })])(
      'retries once after %s',
      async (text) => {
        mocks.callLLM
          .mockResolvedValueOnce({ text })
          .mockResolvedValueOnce({ text: JSON.stringify({ cards }) });
        expect((await build()).method).toBe('ai');
        expect(mocks.callLLM).toHaveBeenCalledTimes(2);
      },
    );

    it('accepts a bare array of cards', async () => {
      mocks.callLLM.mockResolvedValueOnce({ text: JSON.stringify(cards) });
      expect((await build()).method).toBe('ai');
      expect(mocks.callLLM).toHaveBeenCalledOnce();
    });

    it('gives up after the second unusable answer', async () => {
      mocks.callLLM.mockResolvedValue({ text: 'still not json' });
      const onFallback = vi.fn();
      expect((await build({ onFallback })).method).toBe('slide-text');
      expect(mocks.callLLM).toHaveBeenCalledTimes(2);
      expect(onFallback).toHaveBeenCalledWith(expect.stringContaining('too few usable flashcards'));
    });

    it.each([
      Object.assign(new Error('insufficient_quota'), { statusCode: 429 }),
      Object.assign(new Error('unauthorized'), { statusCode: 401 }),
      new DOMException('The operation timed out', 'TimeoutError'),
    ])('does not retry %s', async (error) => {
      mocks.callLLM.mockRejectedValue(error);
      expect((await build()).method).toBe('slide-text');
      expect(mocks.callLLM).toHaveBeenCalledOnce();
    });
  });

  it('keeps the fallback when the classroom model fails', async () => {
    const deck = await buildClassroomFlashcardDeck([multipleFacts], new AbortController().signal);
    expect(deck.method).toBe('slide-text');
    expect(deck.cards).toHaveLength(3);
    expect(mocks.callLLM).not.toHaveBeenCalled();
  });
});
