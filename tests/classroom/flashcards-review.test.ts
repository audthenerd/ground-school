// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FlashcardsSection } from '@/components/classroom/flashcards-section';

const useAuthSession = vi.hoisted(() => vi.fn());
vi.mock('@/lib/hooks/use-auth-session', () => ({ useAuthSession }));

describe('flashcard review', () => {
  let container: HTMLDivElement;
  let root: Root;

  function button(name: string): HTMLButtonElement {
    const element = [...container.querySelectorAll('button')].find(
      (candidate) => candidate.textContent?.trim() === name,
    );
    if (!element) throw new Error(`Missing button: ${name}`);
    return element;
  }

  function click(name: string) {
    act(() => button(name).click());
  }

  function status() {
    return container.querySelector('[role="status"]')?.textContent;
  }

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    useAuthSession.mockReturnValue({ session: null });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() =>
      root.render(createElement(FlashcardsSection, { open: true, onBackToLesson: vi.fn() })),
    );
    click('Start sample deck');
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  it('allows returning to a revealed card and changing its mark', () => {
    expect(button('Previous').disabled).toBe(true);
    click('Reveal answer');
    click('Incorrect');
    expect(status()).toBe('Card 1 of 5');
    expect(button('Incorrect').getAttribute('aria-pressed')).toBe('true');

    click('Next');
    expect(status()).toBe('Card 2 of 5');
    expect(button('Reveal answer')).toBeTruthy();
    click('Previous');
    expect(button('Incorrect').getAttribute('aria-pressed')).toBe('true');
    click('Correct');
    expect(button('Incorrect').getAttribute('aria-pressed')).toBe('false');
    expect(button('Correct').getAttribute('aria-pressed')).toBe('true');
  });

  it('generates from the current deck and opens the exact source slide', async () => {
    useAuthSession.mockReturnValue({ session: { authenticated: true, isAdmin: true } });
    const openSlide = vi.fn();
    const fetchSlides = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        slideCount: 1,
        cards: [
          {
            id: 'soil',
            sourceId: 'soil',
            question: 'What improves sandy soil structure?',
            answer: 'Compost',
            slideSource: { title: 'Soil', excerpt: 'Compost improves sandy soil structure.' },
          },
        ],
      }),
    });
    vi.stubGlobal('fetch', fetchSlides);
    act(() =>
      root.render(
        createElement(FlashcardsSection, {
          key: 'slide-preview',
          open: true,
          stageId: 'synthetic-garden-classroom',
          onBackToLesson: vi.fn(),
          onOpenSourceSlide: openSlide,
        }),
      ),
    );
    await act(async () => button('Generate from slides').click());
    expect(fetchSlides).toHaveBeenCalledWith(
      '/api/admin/flashcards/slides',
      expect.objectContaining({
        body: JSON.stringify({ stageId: 'synthetic-garden-classroom' }),
      }),
    );
    expect(status()).toBe('Card 1 of 1');
    expect(container.textContent).toContain('What improves sandy soil structure?');
    click('Reveal answer');
    expect(container.textContent).toContain('Compost improves sandy soil structure.');
    click('Open source slide');
    expect(openSlide).toHaveBeenCalledWith('soil');
  });

  it('counts skipped cards separately and retries the cards marked incorrect', () => {
    click('Reveal answer');
    click('Incorrect');
    for (let next = 0; next < 4; next++) click('Next');
    click('Finish review');
    expect(status()).toBe('0 correct · 1 incorrect · 4 unmarked');

    click('Retry missed cards');
    expect(status()).toBe('Card 1 of 1');
    click('Reveal answer');
    click('Correct');
    click('Finish review');
    expect(status()).toBe('1 correct · 0 incorrect · 4 unmarked');
  });
});
