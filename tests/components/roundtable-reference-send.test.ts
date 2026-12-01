// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const audio = vi.hoisted(() => ({
  onTranscription: undefined as ((text: string) => void) | undefined,
}));
vi.mock('@/lib/hooks/use-audio-recorder', () => ({
  useAudioRecorder: (options: { onTranscription: (text: string) => void }) => {
    audio.onTranscription = options.onTranscription;
    return {
      isRecording: false,
      isProcessing: false,
      startRecording: vi.fn(),
      stopRecording: vi.fn(),
      cancelRecording: vi.fn(),
    };
  },
}));
vi.mock('@/lib/hooks/use-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }));
vi.mock('@/components/canvas/canvas-toolbar', () => ({ CanvasToolbar: () => null }));
vi.mock('@/components/ui/avatar-display', () => ({
  AvatarDisplay: ({ src }: { src: string }) => createElement('img', { src }),
}));
vi.mock('@/components/chat/proactive-card', () => ({ ProactiveCard: () => null }));
vi.mock('@/components/roundtable/presentation-speech-overlay', () => ({
  PresentationSpeechOverlay: () => null,
}));
import { Roundtable } from '@/components/roundtable';
import { useAgentRegistry } from '@/lib/orchestration/registry/store';

describe('reference rejection preserves the question composer', () => {
  let container: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  it('keeps typed text and allows sending it after the reference is fixed', async () => {
    const canSendMessage = vi.fn(() => false);
    const onMessageSend = vi.fn();
    await act(async () =>
      root.render(createElement(Roundtable, { canSendMessage, onMessageSend })),
    );
    const chat = container.querySelector('form[aria-label="roundtable.wingmanChat"]')!;
    const input = chat.querySelector('textarea')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
        input,
        'Why this formula?',
      );
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    expect(onMessageSend).not.toHaveBeenCalled();
    expect(chat.querySelector('textarea')?.value).toBe('Why this formula?');
    canSendMessage.mockReturnValue(true);
    act(() => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    expect(onMessageSend).toHaveBeenCalledExactlyOnceWith('Why this formula?', {
      sessionType: 'wingman_qa',
      wingmanAgentId: 'default-2',
    });
  });

  it('sends to the selected Wingman and displays its reply outside the instructor transcript', async () => {
    const onMessageSend = vi.fn();
    const lectureSpeech = 'Instructor narration';
    await act(async () => root.render(createElement(Roundtable, { onMessageSend, lectureSpeech })));
    const chat = container.querySelector('form[aria-label="roundtable.wingmanChat"]')!;
    const picker = chat.querySelector('[aria-label="roundtable.wingmanCharacter"]')!;
    const next = picker.querySelector<HTMLButtonElement>('[aria-label="roundtable.nextWingman"]')!;
    const previous = picker.querySelector<HTMLButtonElement>(
      '[aria-label="roundtable.previousWingman"]',
    )!;
    const expectCharacter = (id: string) => {
      const character = useAgentRegistry.getState().getAgent(id)!;
      expect(picker.textContent).toBe(character.name);
      expect(picker.querySelector('img')?.getAttribute('src')).toBe(character.avatar);
    };
    expectCharacter('default-2');
    act(() => previous.click());
    expectCharacter('default-6');
    act(() => next.click());
    expectCharacter('default-2');
    act(() => next.click());
    expectCharacter('default-3');
    const input = chat.querySelector('textarea')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
        input,
        'Could you recap this slide?',
      );
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => chat.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    expect(onMessageSend).toHaveBeenCalledExactlyOnceWith('Could you recap this slide?', {
      sessionType: 'wingman_qa',
      wingmanAgentId: 'default-3',
    });

    await act(async () =>
      root.render(
        createElement(Roundtable, {
          onMessageSend,
          lectureSpeech,
          sessionType: 'wingman_qa',
          currentSpeech: 'Here is the recap.',
        }),
      ),
    );
    const transcript = container.querySelector('[aria-label="roundtable.instructorTranscript"]')!;
    expect(transcript.textContent).toContain(lectureSpeech);
    expect(chat.textContent).toContain('Here is the recap.');
    expect(chat.textContent).not.toContain(lectureSpeech);
    expect(transcript.textContent).not.toContain('Here is the recap.');
  });

  it('moves a rejected voice question into the editable composer without sending', async () => {
    const onMessageSend = vi.fn();
    await act(async () =>
      root.render(createElement(Roundtable, { canSendMessage: () => false, onMessageSend })),
    );
    act(() => audio.onTranscription?.('Explain the selected equation.'));
    expect(onMessageSend).not.toHaveBeenCalled();
    expect(
      container.querySelector<HTMLTextAreaElement>(
        'form[aria-label="roundtable.wingmanChat"] textarea',
      )?.value,
    ).toBe('Explain the selected equation.');
  });
});
