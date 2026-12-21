// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FlashcardsSection } from '@/components/classroom/flashcards-section';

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

  it('automatically loads the shared deck and opens the exact source slide', async () => {
    const openSlide = vi.fn();
    const fetchSlides = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        deck: {
          method: 'ai',
          cards: [
            {
              id: 'soil',
              sourceId: 'soil',
              question: 'What improves sandy soil structure?',
              answer: 'Compost',
              slideSource: { title: 'Soil', excerpt: 'Compost improves sandy soil structure.' },
            },
            {
              id: 'soil-2',
              sourceId: 'soil',
              question: 'What protects the soil surface?',
              answer: 'Mulch',
            },
          ],
        },
      }),
    });
    vi.stubGlobal('fetch', fetchSlides);
    await act(async () =>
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
    expect(fetchSlides).toHaveBeenCalledOnce();
    expect(fetchSlides).toHaveBeenCalledWith(
      '/api/stages/synthetic-garden-classroom/flashcards',
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(status()).toBe('Card 1 of 2');
    expect(container.textContent).toContain('What improves sandy soil structure?');
    click('Reveal answer');
    expect(container.textContent).toContain('Compost improves sandy soil structure.');
    click('Open source slide');
    expect(openSlide).toHaveBeenCalledWith('soil');
    click('Next');
    expect(status()).toBe('Card 2 of 2');
    expect(container.textContent).toContain('What protects the soil surface?');
  });

  it('hides the source-slide link when that slide is no longer in the classroom', async () => {
    const openSlide = vi.fn();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          deck: {
            method: 'slide-text',
            cards: [
              {
                id: 'removed',
                sourceId: 'removed-slide',
                question: 'What improves sandy soil structure?',
                answer: 'Compost',
                slideSource: { title: 'Soil', excerpt: 'Compost improves sandy soil structure.' },
              },
            ],
          },
        }),
      }),
    );
    await act(async () =>
      root.render(
        createElement(FlashcardsSection, {
          key: 'removed-slide',
          open: true,
          stageId: 'synthetic-edited-classroom',
          onBackToLesson: vi.fn(),
          onOpenSourceSlide: openSlide,
          hasSourceSlide: (id: string) => id !== 'removed-slide',
        }),
      ),
    );
    click('Reveal answer');
    expect(container.textContent).toContain('Compost improves sandy soil structure.');
    expect(container.textContent).not.toContain('Open source slide');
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
