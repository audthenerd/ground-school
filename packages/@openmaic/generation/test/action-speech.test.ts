import { describe, expect, it, vi } from 'vitest';

import { parseActionsFromStructuredOutput } from '../src/action-parser.js';
import { generateSceneActions } from '../src/scene-generator.js';

const spotlight = '{"type":"action","name":"spotlight","params":{"elementId":"t1"}}';
const speeches = (response: string) =>
  parseActionsFromStructuredOutput(response, 'slide')
    .filter((action) => action.type === 'speech')
    .map((action) => action.text);

describe('speech in a model reply', () => {
  it('keeps every line when the content key is missing', () => {
    // As Nemotron writes it: not JSON, and it used to cut the reply off here.
    expect(
      speeches(`[${spotlight},{"type":"text": "One \\"quoted\\" line."},${spotlight},
        { "type": "text": "Two." }, {"type":"text","content":"Three."}]`),
    ).toEqual(['One "quoted" line.', 'Two.', 'Three.']);
  });

  it('reads speech written as an action or under another key', () => {
    expect(
      speeches(
        '[{"type":"action","name":"text","content":"A"},{"type":"text","text":"B"},{"type":"action","name":"speech","params":{"text":"C"}}]',
      ),
    ).toEqual(['A', 'B', 'C']);
  });
});

describe('agent ids in narration', () => {
  it('are never read out', async () => {
    const lines = [
      "I'm instructor gen-RJc8VDky, and this is gen-w1.",
      'Ask the Instructor (gen-RJc8VDky) about gen-w12.',
    ];
    const actions = await generateSceneActions(
      { id: 'o1', type: 'slide', title: 'T', description: '', order: 1, keyPoints: [] } as never,
      { elements: [{ id: 't1', type: 'text', content: '<p>x</p>' }] } as never,
      async () => JSON.stringify(lines.map((content) => ({ type: 'text', content }))),
      {
        agents: [
          { id: 'gen-RJc8VDky', name: 'Instructor', role: 'teacher' },
          { id: 'gen-w1', name: 'Wingman', role: 'student' },
        ],
      } as never,
    );
    expect(actions.map((action) => (action as { text?: string }).text)).toEqual([
      "I'm instructor, and this is Wingman.",
      'Ask the Instructor about gen-w12.',
    ]);
  });
});

describe('slides without narration', () => {
  const outline = {
    id: 'o1',
    type: 'slide',
    title: 'ADOC',
    description: '',
    order: 1,
    keyPoints: ['Protects the airspace.', 'Runs the AOCG'],
  } as never;
  const content = { elements: [{ id: 't1', type: 'text', content: '<p>x</p>' }] } as never;
  const narrated = async (aiCall: () => Promise<string>) =>
    (await generateSceneActions(outline, content, aiCall)).flatMap((action) =>
      action.type === 'speech' ? [action.text] : [],
    );

  it('asks once more', async () => {
    const aiCall = vi
      .fn<() => Promise<string>>()
      .mockResolvedValueOnce(`[${spotlight}]`)
      .mockResolvedValueOnce('[{"type":"text","content":"Hello."}]');
    expect(await narrated(aiCall)).toEqual(['Hello.']);
    expect(aiCall).toHaveBeenCalledTimes(2);
  });

  it('then narrates the key points', async () => {
    const aiCall = vi.fn(async () => `[${spotlight}]`);
    expect(await narrated(aiCall)).toEqual(['Protects the airspace. Runs the AOCG.']);
    expect(aiCall).toHaveBeenCalledTimes(2);
  });
});
