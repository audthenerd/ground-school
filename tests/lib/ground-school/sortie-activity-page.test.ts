// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';

import { DEFAULT_SORTIE_TOPICS, filterQuestionBank } from '@/lib/ground-school/question-bank';
import {
  buildSortieActivityPage,
  commandsFromBank,
  decisionRoundsFromBank,
  sortCardsFromBank,
  sortieActivityOutline,
} from '@/lib/ground-school/sortie-activity-page';
import type { SceneOutline } from '@/lib/types/generation';

type Format = 'puzzle' | 'strategy' | 'diagram';
const outline = (format: Format) =>
  ({
    id: 'scene_9',
    type: 'interactive',
    title: 'Sort <it>',
    widgetType: format === 'diagram' ? 'diagram' : 'game',
    widgetOutline: format === 'diagram' ? { diagramType: 'system' } : { gameType: format },
  }) as unknown as SceneOutline;

function open(format: Format) {
  const { html } = buildSortieActivityPage(outline(format))!;
  const page = new DOMParser().parseFromString(html, 'text/html');
  document.body.innerHTML = page.body.innerHTML;
  const scripts = [...page.querySelectorAll('script:not([type])')];
  expect(scripts).toHaveLength(1);
  new Function(scripts[0]!.textContent!)();
  const data = JSON.parse(document.getElementById('activity-data')!.textContent!);
  const observed = () =>
    JSON.parse(document.querySelector('script[data-maic-observation]')!.textContent!).state;
  return { data, observed };
}

const click = (selector: string, text?: string) =>
  [...document.querySelectorAll<HTMLElement>(selector)]
    .find((node) => text === undefined || node.textContent === text)!
    .click();

afterEach(() => {
  document.body.innerHTML = '';
});

describe('sortie activity page', () => {
  it.each(['puzzle', 'strategy', 'diagram'] as const)(
    'gives the narrator of a %s what the page shows, not the planned activity',
    (format) => {
      const planned = {
        ...outline(format),
        description: 'Trace an unknown air track.',
        keyPoints: ['ASCG detects the track'],
      };
      const spoken = sortieActivityOutline(planned, buildSortieActivityPage(planned)!);
      expect(spoken.title).toBe(planned.title);
      expect(JSON.stringify(spoken)).not.toContain('track');
      expect(spoken.keyPoints).toHaveLength(2);
    },
  );

  it('can be won by sorting every card, and sends a wrong one back', () => {
    const { data, observed } = open('puzzle');
    expect(data.cards.length).toBeGreaterThanOrEqual(6);
    const homes = [...new Set(data.cards.map((card: { home: string }) => card.home))] as string[];
    expect(homes.length).toBeGreaterThanOrEqual(3);

    const [first] = data.cards;
    click('.card', first.text);
    click(
      '.home > button',
      homes.find((home) => home !== first.home),
    );
    expect(observed().placed).toEqual([]);

    for (const card of data.cards) {
      click('.card', card.text);
      click('.home > button', card.home);
    }
    expect(observed()).toMatchObject({ finished: true, firstTry: data.cards.length - 1 });
    click('#restart');
    expect(observed()).toMatchObject({ finished: false, placed: [], firstTry: 0 });
  });

  it('plays every situation to a result', () => {
    const { data, observed } = open('strategy');
    expect(data.rounds.length).toBeGreaterThanOrEqual(4);
    for (const round of data.rounds) {
      expect(document.getElementById('situation')!.textContent).toBe(round.prompt);
      click('.option', round.options[round.answer]);
      expect(document.getElementById('feedback')!.textContent).toContain(round.why);
      click('#next');
    }
    expect(observed()).toMatchObject({ finished: true, firstTry: data.rounds.length });
  });

  it('shows every command with its groups, then checks them by sorting', () => {
    const { data, observed } = open('diagram');
    expect(data.map).toHaveLength(6);
    for (const command of data.map) {
      click(`#${command.id}`);
      const detail = document.getElementById('detail')!.textContent;
      expect(detail).toContain(command.role);
      for (const unit of command.units) expect(detail).toContain(unit.name);
    }
    expect(observed().explored).toHaveLength(6);

    click('#check');
    expect(document.getElementById('map')!.hidden).toBe(true);
    for (const card of data.cards) {
      click('.card', card.text);
      click('.home > button', card.home);
    }
    expect(observed()).toMatchObject({ finished: true, firstTry: data.cards.length });
    click('#restart');
    expect(observed()).toMatchObject({ view: 'map', explored: [] });
  });

  it('puts each group under its own command', () => {
    const groups = Object.fromEntries(
      commandsFromBank(filterQuestionBank(DEFAULT_SORTIE_TOPICS)).map(({ id, units }) => [
        id,
        units.map(({ name }) => name.match(/\(([^)]+)\)/)?.[1] ?? name),
      ]),
    );
    expect(groups['node-adoc']).toEqual(['AOCG', 'ADG', 'ASCG', '9 AELG']);
    expect(groups['node-pc']).toEqual(['DAG', 'HG', 'TASG']);
    expect(groups['node-acc']).toEqual(['FG', 'TG', 'ISDG', 'ODG']);
    expect(groups['node-uav']).toEqual(['ODG', 'UWTC', 'UG', 'AIG', '1 AELG']);
    expect(groups['node-apgc']).toHaveLength(7);
  });

  it('never shows an answer or an author note before the choice', () => {
    const items = filterQuestionBank(DEFAULT_SORTIE_TOPICS);
    for (const seed of ['a', 'b', 'c']) {
      for (const card of sortCardsFromBank(items, seed)) {
        expect(card.text).not.toMatch(/\((?:ADG|AOCG|ASCG|DAG|HG|TASG|FG|TG|UG|AIG)\)/);
      }
      for (const { why } of decisionRoundsFromBank(items, seed)) {
        expect(why).not.toMatch(/draft|variant|needs review|\([a-e]\)/i);
        expect(why.length).toBeGreaterThan(20);
      }
    }
  });

  it('gives an outline the same page every time', () => {
    expect(buildSortieActivityPage(outline('puzzle'))).toEqual(
      buildSortieActivityPage(outline('puzzle')),
    );
  });
});
