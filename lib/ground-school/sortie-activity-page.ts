/**
 * The activity page of an RSAF Commands sortie.
 *
 * Pages written by the model from scratch kept shipping broken: rounds that
 * could not be won, answers printed on the cards, a crash on the first click,
 * diagrams with cut-off labels and arrows to nowhere. These pages are fixed
 * code instead, filled from the question bank, so they always run and state
 * only bank facts.
 */
import type { GeneratedInteractiveContent } from '@openmaic/generation';

import {
  DEFAULT_SORTIE_TOPICS,
  filterQuestionBank,
  type QuestionBankItem,
} from '@/lib/ground-school/question-bank';
import { bankItemToQuizQuestion, hashSeed } from '@/lib/ground-school/question-bank-quiz';
import type { DiagramConfig, GameConfig } from '@/lib/types/widgets';
import type { SceneOutline } from '@/lib/types/generation';

const SORT_CARDS = 8;
const DECISION_ROUNDS = 6;
const MIN_ENTRIES = 4;

export interface SortCard {
  text: string;
  /** The command it belongs to. */
  home: string;
  /** Shown once it is placed. */
  fact: string;
}

export interface DecisionRound {
  prompt: string;
  options: string[];
  answer: number;
  why: string;
}

export interface CommandNode {
  id: string;
  name: string;
  role: string;
  /** How it differs from, or serves, another command. */
  beside?: string;
  units: { name: string; role: string }[];
}

/** What each command does, in the words of the bank's answers (Q005, Q041–Q043, Q061–Q132). */
const COMMAND_ROLES: readonly (Omit<CommandNode, 'units'> & { key: string })[] = [
  {
    key: 'ADOC',
    id: 'node-adoc',
    name: 'Air Defence and Operations Command (ADOC)',
    role: "Protects the integrity of Singapore's territorial airspace, and commands all peacetime RSAF operations.",
    beside: 'ADOC focuses on air operations; APGC focuses on generating and sustaining air power.',
  },
  {
    key: 'ACC',
    id: 'node-acc',
    name: 'Air Combat Command (ACC)',
    role: 'Plans, controls and executes air combat operations, to achieve and maintain air superiority.',
  },
  {
    key: 'APGC',
    id: 'node-apgc',
    name: 'Air Power Generation Command (APGC)',
    role: 'Manages airbase operability and aircraft generation, to keep aircraft launching and recovering continuously.',
    beside:
      "APGC supports readiness and generates air power, complementing ADOC's operational role.",
  },
  {
    key: 'PC',
    id: 'node-pc',
    name: 'Participation Command (PC)',
    role: 'Delivers air power to decisively influence ground and maritime battles.',
    beside:
      "DAG covers the Army's area of operations; ADG, under ADOC, safeguards Singapore's territorial airspace.",
  },
  {
    key: 'UAV Command',
    id: 'node-uav',
    name: 'Unmanned Aerial Vehicle Command (UAV Command)',
    role: 'Oversees unmanned aerial vehicle systems, staffed by personnel from all three Services and the Joint Staff.',
  },
  {
    key: 'AFTC',
    id: 'node-aftc',
    name: 'Air Force Training Command (AFTC)',
    role: 'Responsible for training and doctrinal development. Inaugurated in 2010.',
  },
];

const COMMAND_NAMES: Readonly<Record<string, string>> = Object.fromEntries(
  COMMAND_ROLES.map(({ key, name }) => [key, name]),
);

/** Order rows by a hash of the seed and their id: varied per course, stable per outline. */
function pick<T>(rows: readonly T[], id: (row: T) => string, seed: string): T[] {
  return [...rows].sort((a, b) => hashSeed(`${seed}:${id(a)}`) - hashSeed(`${seed}:${id(b)}`));
}

/** "Which ADOC group provides X?" → the role X, which belongs to ADOC. */
export function sortCardsFromBank(items: readonly QuestionBankItem[], seed: string): SortCard[] {
  const cards = items.flatMap((item) => {
    const match = item.question.match(
      /^Which (ACC|ADOC|APGC|PC|AFTC|UAV Command) (?:group|squadron|unit) (.+)\?$/,
    );
    if (!match) return [];
    const [, command, role] = match as unknown as [string, string, string];
    return [
      {
        id: item.id,
        text: sentence(role),
        home: COMMAND_NAMES[command]!,
        fact: `${item.correctAnswer.trim()} ${role}. It is part of ${command}.`,
      },
    ];
  });
  // One command after another, so no command takes most of the cards.
  const homes = new Map<string, typeof cards>();
  for (const card of pick(cards, ({ id }) => id, seed)) {
    homes.set(card.home, [...(homes.get(card.home) ?? []), card]);
  }
  const chosen: typeof cards = [];
  const columns = pick([...homes.values()], (group) => group[0]!.home, seed).slice(0, 4);
  for (let round = 0; chosen.length < SORT_CARDS && round < SORT_CARDS; round += 1) {
    for (const group of columns) {
      if (group[round] && chosen.length < SORT_CARDS) chosen.push(group[round]!);
    }
  }
  return pick(chosen, ({ id }) => `order:${id}`, seed).map(({ text, home, fact }) => ({
    text,
    home,
    fact,
  }));
}

const sentence = (text: string) => text[0]!.toUpperCase() + text.slice(1);

/** The commands with the groups and squadrons the bank asks about, each with its role. */
export function commandsFromBank(items: readonly QuestionBankItem[]): CommandNode[] {
  return COMMAND_ROLES.map(({ key, ...command }) => ({
    ...command,
    units: items.flatMap(({ question, correctAnswer, subtopic }) => {
      if (!subtopic || !command.name.startsWith(subtopic)) return [];
      const which = question.match(/^Which .+? (?:group|squadron|unit) (.+)\?$/);
      if (which && question.startsWith(`Which ${key} `)) {
        return [{ name: correctAnswer.trim(), role: sentence(which[1]!) }];
      }
      const role = question.match(/^What is the role of (?:the |\w+'s )?(.+)\?$/);
      if (role)
        return [{ name: role[1]!, role: sentence(correctAnswer.trim().replace(/^It is /, '')) }];
      const develops = question.match(/^What does \w+'s (.+) develop\?$/);
      const work = correctAnswer.trim();
      return develops
        ? [{ name: develops[1]!, role: `Develops ${work[0]!.toLowerCase()}${work.slice(1)}` }]
        : [];
    }),
  }));
}

/** The reasoning in a bank explanation, without the notes to its author. */
function reasoning(explanation: string): string {
  return explanation
    .replace(/^Draft \w+\.\s*/, '')
    .replace(/\s*\((?:variant|distractor)\b[^)]*\)/gi, '')
    .replace(/\s*(?:Why the others are wrong|Variant|Expect many|Some argue|Assumes)\b[\s\S]*$/, '')
    .trim();
}

/** The bank's workplace scenarios with one right command or unit. */
export function decisionRoundsFromBank(
  items: readonly QuestionBankItem[],
  seed: string,
): DecisionRound[] {
  const scenarios = items.filter(
    (item) =>
      item.bloomsLevel === 'apply' &&
      item.fieldType.trim().toLowerCase() === 'radio' &&
      item.question.length > 120 &&
      // The author has not settled these yet.
      !/needs review/i.test(item.explanation),
  );
  return pick(scenarios, ({ id }) => id, seed)
    .slice(0, DECISION_ROUNDS)
    .flatMap((item) => {
      const question = bankItemToQuizQuestion(item);
      const options = question.options?.map(({ label }) => label) ?? [];
      const answer = question.options?.findIndex(({ value }) => value === question.answer?.[0]);
      if (answer === undefined || answer < 0) return [];
      return [{ prompt: item.question, options, answer, why: reasoning(item.explanation) }];
    });
}

/** The fixed page for a sortie's activity, or null when the model should write the scene. */
export function buildSortieActivityPage(outline: SceneOutline): GeneratedInteractiveContent | null {
  const { widgetType, widgetOutline } = outline;
  if (outline.type !== 'interactive' || (widgetType !== 'game' && widgetType !== 'diagram')) {
    return null;
  }
  const items = filterQuestionBank(DEFAULT_SORTIE_TOPICS);
  const seed = `${outline.id}:${outline.title}`;
  const strategy = widgetType === 'game' && widgetOutline?.gameType === 'strategy';
  const cards = strategy ? [] : sortCardsFromBank(items, seed);
  const rounds = strategy ? decisionRoundsFromBank(items, seed) : [];
  if (cards.length + rounds.length < MIN_ENTRIES) return null;

  if (widgetType === 'diagram') {
    const map = commandsFromBank(items);
    const intro = 'Select a command to see its role and groups, then check yourself.';
    const widgetConfig: DiagramConfig = {
      type: 'diagram',
      diagramType: widgetOutline?.diagramType ?? 'hierarchy',
      description: intro,
      nodes: map.map(({ id, name, role }) => ({ id, label: name, details: role })),
      edges: map.map(({ id }) => ({ id: `edge-${id}`, from: 'node-rsaf', to: id })),
    };
    return {
      html: page(outline.title, intro, { map, cards, rounds }, widgetConfig),
      widgetType,
      widgetConfig,
    };
  }

  const intro = strategy
    ? 'Read each situation and pick who should handle it. You see the reasoning after every choice.'
    : 'Select a card, then the command it belongs to. A wrong command sends the card back.';
  const widgetConfig = {
    type: 'game',
    gameType: strategy ? 'strategy' : 'puzzle',
    description: intro,
    scoring: { correctPoints: 1 },
  } satisfies GameConfig;
  return {
    html: page(outline.title, intro, { map: [], cards, rounds }, widgetConfig),
    widgetType,
    widgetConfig,
  };
}

/**
 * The outline the narrator of a built page gets: what the page shows. The
 * planned one describes the activity the model had in mind.
 */
export function sortieActivityOutline(
  outline: SceneOutline,
  activity: GeneratedInteractiveContent,
): SceneOutline {
  const config = activity.widgetConfig as DiagramConfig | GameConfig;
  const keyPoints =
    config.type === 'diagram'
      ? [
          'The page is a map of the RSAF and its six commands. Selecting a command shows its role and groups.',
          '"Check yourself" then asks the learner to sort roles into the right command.',
        ]
      : config.gameType === 'strategy'
        ? [
            'Each round describes a situation. The learner picks who should handle it.',
            'The page shows the right answer and the reasoning after every choice.',
          ]
        : [
            'Each card states a role. The learner selects a card, then the command it belongs to.',
            'A card on the wrong command comes back, so the learner can try again.',
          ];
  return { ...outline, description: config.description ?? outline.title, keyPoints };
}

const escapeHtml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** JSON that cannot close the script element it sits in. */
const scriptJson = (value: unknown) => JSON.stringify(value).replace(/</g, '\\u003c');

function page(
  title: string,
  intro: string,
  data: { map: CommandNode[]; cards: SortCard[]; rounds: DecisionRound[] },
  widgetConfig: GameConfig | DiagramConfig,
): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<script type="application/json" id="widget-config">${scriptJson(widgetConfig)}</script>
<style>${STYLE}</style>
</head>
<body>
<main id="experiment">
  <header>
    <div>
      <h1 id="activity-title">${escapeHtml(title)}</h1>
      <p id="instructions">${escapeHtml(intro)}</p>
    </div>
    <div class="tools">
      <span id="progress" role="status"></span>
      ${data.map.length ? '<button id="check" type="button">Check yourself</button>' : ''}
      <button id="restart" type="button">Start again</button>
    </div>
  </header>
  <p id="feedback" role="status" aria-live="polite"></p>
  ${data.map.length ? commandMap(data.map) : ''}
  <section id="board"></section>
</main>
<script type="application/json" id="activity-data">${scriptJson(data)}</script>
<script>${SCRIPT}</script>
</body>
</html>`;
}

/** Written into the page, not drawn by its script, so the narration can point at each command. */
function commandMap(map: readonly CommandNode[]): string {
  const nodes = map.map(
    ({ id, name }) =>
      `<li><button id="${id}" type="button" class="node" aria-pressed="false">${escapeHtml(name)}</button></li>`,
  );
  return `<section id="map">
    <p id="node-rsaf">Republic of Singapore Air Force (RSAF)</p>
    <ul id="commands">${nodes.join('')}</ul>
    <div id="detail" aria-live="polite"></div>
  </section>`;
}

const STYLE = `
* { box-sizing: border-box; }
body { margin: 0; background: #f5f8fc; color: #142c46; font: 16px/1.4 Inter, system-ui, sans-serif; }
main { max-width: 1120px; margin: 0 auto; padding: 18px 22px 24px; }
header { display: flex; flex-wrap: wrap; gap: 8px 24px; justify-content: space-between; align-items: center; }
header > div:first-child { flex: 1 1 420px; }
h1 { font-size: 22px; line-height: 1.2; margin: 0 0 4px; }
header p { margin: 0; color: #41597a; }
.tools { display: flex; gap: 14px; align-items: center; }
#map { margin-top: 14px; }
#progress { font-weight: 700; white-space: nowrap; }
button { font: inherit; color: inherit; cursor: pointer; }
button:focus-visible { outline: 3px solid #0096bd; outline-offset: 2px; }
#restart, #next, #check { padding: 8px 16px; border: 0; border-radius: 8px; background: #11456d; color: white; font-weight: 700; }
#feedback { min-height: 46px; margin: 12px 0; padding: 11px 14px; border-radius: 8px; background: #e3edf7; }
#feedback[data-tone="good"] { background: #dcf3e4; color: #14532d; }
#feedback[data-tone="bad"] { background: #fde7e3; color: #7c2417; }
#cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 8px; margin-bottom: 14px; }
.card { min-height: 56px; padding: 9px 12px; text-align: left; border: 2px solid #b9cde0; border-radius: 9px; background: white; }
.card:hover { border-color: #40a8ce; }
.card[aria-pressed="true"] { border-color: #0b7fa6; background: #dcf3fb; }
#homes { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 10px; }
.home { border: 2px dashed #9db6cd; border-radius: 10px; background: white; overflow: hidden; }
.home > button { width: 100%; padding: 10px 12px; border: 0; background: #113961; color: white; font-weight: 700; text-align: left; }
.home > button:hover { background: #10527a; }
.home ul { margin: 0; padding: 8px 12px 10px 28px; min-height: 58px; font-size: 14px; }
.home li + li { margin-top: 5px; }
#situation { margin: 0 0 14px; font-size: 18px; font-weight: 600; }
#options { display: grid; gap: 9px; }
.option { padding: 11px 14px; text-align: left; border: 2px solid #b9cde0; border-radius: 9px; background: white; }
.option:not(:disabled):hover { border-color: #40a8ce; }
.option:disabled { cursor: default; opacity: .72; }
.option[data-result="right"] { border-color: #1f8a4c; background: #dcf3e4; opacity: 1; }
.option[data-result="wrong"] { border-color: #c2412d; background: #fde7e3; opacity: 1; }
#next { margin-top: 14px; }
[hidden] { display: none !important; }
#node-rsaf { width: fit-content; margin: 0 auto; padding: 9px 20px; border-radius: 9px; background: #0b2744; color: white; font-weight: 700; }
#commands { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); margin: 18px 0 0; padding: 0; list-style: none; }
#commands li { position: relative; padding: 18px 5px 0; }
#commands li::before { content: ''; position: absolute; top: 0; left: 0; right: 0; border-top: 2px solid #9db6cd; }
#commands li:first-child::before { left: 50%; }
#commands li:last-child::before { right: 50%; }
#commands li::after { content: ''; position: absolute; top: 0; left: 50%; height: 18px; border-left: 2px solid #9db6cd; }
#map { position: relative; }
#map::before { content: ''; position: absolute; top: 41px; left: 50%; height: 18px; border-left: 2px solid #9db6cd; }
.node { width: 100%; height: 100%; min-height: 84px; padding: 8px; border: 2px solid #b9cde0; border-radius: 9px; background: white; font-size: 14px; font-weight: 600; line-height: 1.3; }
.node:hover { border-color: #40a8ce; }
.node[data-seen] { background: #edf6fb; }
.node[aria-pressed="true"] { border-color: #0b7fa6; background: #113961; color: white; }
#detail { min-height: 150px; margin: 14px 0; padding: 12px 16px; border-radius: 9px; background: white; border: 1px solid #cbdbe9; }
#detail h2 { margin: 0 0 4px; font-size: 17px; }
#detail p { margin: 0 0 8px; }
#detail dl { display: grid; grid-template-columns: repeat(auto-fit, minmax(270px, 1fr)); gap: 5px 20px; margin: 0; font-size: 13.5px; }
#detail dt { font-weight: 700; }
#detail dd { margin: 0; color: #41597a; }
#detail .beside { color: #0b5f7f; font-weight: 600; }
@media (max-width: 760px) {
  #commands { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
  #commands li { padding: 0; }
  #commands li::before, #commands li::after, #map::before { display: none; }
}
.annotation { position: fixed; z-index: 10; max-width: 320px; padding: 8px 12px; border-radius: 8px; background: #113961; color: white; font-size: 14px; }
`;

/** Runs inside the sandboxed page: no imports, no outside state. */
const SCRIPT = `
(function () {
  var data = JSON.parse(document.getElementById('activity-data').textContent);
  var root = document.getElementById('experiment');
  var board = document.getElementById('board');
  var feedback = document.getElementById('feedback');
  var progress = document.getElementById('progress');
  var sorting = data.cards.length > 0;
  var map = document.getElementById('map');
  var total = sorting ? data.cards.length : data.rounds.length;
  var state;

  function el(tag, attributes, text) {
    var node = document.createElement(tag);
    Object.keys(attributes || {}).forEach(function (name) { node.setAttribute(name, attributes[name]); });
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function publishState(observation) {
    var node = root.querySelector('script[data-maic-observation]');
    if (!node) {
      node = el('script', { type: 'application/json', 'data-maic-observation': '' });
      root.appendChild(node);
    }
    node.textContent = JSON.stringify(observation);
  }

  function publishCurrentState() {
    if (state.exploring) {
      var seen = data.map.filter(function (command) { return state.seen[command.id]; });
      publishState({
        summary: seen.length + ' of ' + data.map.length + ' commands explored.',
        state: {
          view: 'map', selected: state.command ? state.command.name : null,
          explored: seen.map(function (command) { return command.name; })
        }
      });
      return;
    }
    var summary = state.done + ' of ' + total + (sorting ? ' cards placed, ' : ' situations answered, ') +
      state.firstTry + ' right at the first try.';
    publishState({
      summary: summary,
      state: sorting
        ? {
            selectedCard: state.selected === null ? null : data.cards[state.selected].text,
            placed: data.cards.filter(function (_, i) { return state.placed[i]; })
              .map(function (card) { return { card: card.text, command: card.home }; }),
            firstTry: state.firstTry, total: total, finished: state.done === total
          }
        : {
            situation: state.finished ? null : data.rounds[state.round].prompt,
            choice: state.choice === null ? null : data.rounds[state.round].options[state.choice],
            answered: state.done, firstTry: state.firstTry, total: total, finished: state.finished
          }
    });
  }

  function say(text, tone) {
    feedback.textContent = text;
    if (tone) feedback.setAttribute('data-tone', tone); else feedback.removeAttribute('data-tone');
  }

  function renderMap() {
    var seen = Object.keys(state.seen).length;
    progress.textContent = seen + ' / ' + data.map.length + ' explored';
    data.map.forEach(function (command) {
      var node = document.getElementById(command.id);
      node.setAttribute('aria-pressed', String(state.command === command));
      if (state.seen[command.id]) node.setAttribute('data-seen', ''); else node.removeAttribute('data-seen');
    });
    var detail = document.getElementById('detail');
    detail.textContent = '';
    if (!state.command) {
      detail.appendChild(el('p', {}, 'Select a command above. Its role and groups appear here.'));
      return;
    }
    detail.appendChild(el('h2', {}, state.command.name));
    detail.appendChild(el('p', {}, state.command.role));
    if (state.command.beside) detail.appendChild(el('p', { 'class': 'beside' }, state.command.beside));
    var units = el('dl');
    state.command.units.forEach(function (unit) {
      var entry = el('div');
      entry.appendChild(el('dt', {}, unit.name));
      entry.appendChild(el('dd', {}, unit.role));
      units.appendChild(entry);
    });
    detail.appendChild(units);
  }

  function render() {
    if (map) {
      map.hidden = !state.exploring;
      document.getElementById('check').hidden = !state.exploring;
    }
    feedback.hidden = state.exploring;
    if (state.exploring) {
      board.textContent = '';
      renderMap();
      publishCurrentState();
      return;
    }
    progress.textContent = state.done + ' / ' + total + ' done · ' + state.firstTry + ' first try';
    board.textContent = '';
    if (sorting) renderSorting(); else renderRound();
    publishCurrentState();
  }

  function renderSorting() {
    var cards = el('div', { id: 'cards', role: 'group', 'aria-label': 'Cards to place' });
    data.cards.forEach(function (card, index) {
      if (state.placed[index]) return;
      var button = el('button', {
        id: 'card-' + (index + 1), type: 'button', 'class': 'card', draggable: 'true',
        'aria-pressed': String(state.selected === index)
      }, card.text);
      button.addEventListener('click', function () { selectCard(state.selected === index ? null : index); });
      button.addEventListener('dragstart', function (event) {
        event.dataTransfer.setData('text/plain', String(index));
        state.selected = index;
      });
      cards.appendChild(button);
    });
    board.appendChild(cards);

    var homes = el('div', { id: 'homes' });
    state.homes.forEach(function (home, position) {
      var column = el('div', { id: 'command-' + (position + 1), 'class': 'home' });
      var button = el('button', { type: 'button' }, home);
      button.addEventListener('click', function () { place(home); });
      column.addEventListener('dragover', function (event) { event.preventDefault(); });
      column.addEventListener('drop', function (event) { event.preventDefault(); place(home); });
      column.appendChild(button);
      var list = el('ul');
      data.cards.forEach(function (card, index) {
        if (state.placed[index] && card.home === home) list.appendChild(el('li', {}, card.text));
      });
      column.appendChild(list);
      homes.appendChild(column);
    });
    board.appendChild(homes);
  }

  function selectCard(index) {
    state.selected = index;
    say(index === null ? 'Select a card to place.' : 'Now select the command it belongs to.');
    render();
    if (index !== null) document.getElementById('card-' + (index + 1)).focus();
  }

  function place(home) {
    if (state.done === total) return;
    if (state.selected === null) { say('Select a card first, then its command.'); return; }
    var index = state.selected;
    var card = data.cards[index];
    state.selected = null;
    if (card.home === home) {
      state.placed[index] = true;
      state.done += 1;
      if (!state.missed[index]) state.firstTry += 1;
      say('Right. ' + card.fact + (state.done === total ? ' ' + closing() : ''), 'good');
    } else {
      state.missed[index] = true;
      say('Not ' + home + '. Try another command for “' + card.text + '”.', 'bad');
    }
    render();
  }

  function renderRound() {
    if (state.finished) {
      board.appendChild(el('p', { id: 'situation' }, closing()));
      return;
    }
    var round = data.rounds[state.round];
    board.appendChild(el('p', { id: 'situation' }, round.prompt));
    var options = el('div', { id: 'options', role: 'group', 'aria-label': 'Choices' });
    round.options.forEach(function (option, index) {
      var button = el('button', { id: 'option-' + (index + 1), type: 'button', 'class': 'option' }, option);
      if (state.choice !== null) {
        button.disabled = true;
        if (index === round.answer) button.setAttribute('data-result', 'right');
        else if (index === state.choice) button.setAttribute('data-result', 'wrong');
      }
      button.addEventListener('click', function () { choose(index); });
      options.appendChild(button);
    });
    board.appendChild(options);
    if (state.choice !== null) {
      var last = state.round === total - 1;
      var next = el('button', { id: 'next', type: 'button' }, last ? 'See result' : 'Next situation');
      next.addEventListener('click', function () {
        state.choice = null;
        if (last) { state.finished = true; say('Finished.'); }
        else { state.round += 1; say('Pick who should handle it.'); }
        render();
      });
      board.appendChild(next);
      next.focus();
    }
  }

  function choose(index) {
    if (state.choice !== null) return;
    var round = data.rounds[state.round];
    var right = index === round.answer;
    state.choice = index;
    state.done += 1;
    if (right) state.firstTry += 1;
    say((right ? 'Right. ' : 'Not quite. The answer is ' + round.options[round.answer] + '. ') + round.why,
      right ? 'good' : 'bad');
    render();
  }

  function closing() {
    return 'You got ' + state.firstTry + ' of ' + total + ' right at the first try.';
  }

  function restart() {
    var homes = [];
    data.cards.forEach(function (card) { if (homes.indexOf(card.home) < 0) homes.push(card.home); });
    state = {
      selected: null, placed: {}, missed: {}, homes: homes.sort(),
      round: 0, choice: null, finished: false, done: 0, firstTry: 0,
      exploring: !!map, command: null, seen: {}
    };
    say(sorting ? 'Select a card to place.' : 'Pick who should handle it.');
    render();
  }

  document.getElementById('restart').addEventListener('click', restart);
  data.map.forEach(function (command) {
    document.getElementById(command.id).addEventListener('click', function () {
      state.command = command;
      state.seen[command.id] = true;
      render();
    });
  });
  if (map) document.getElementById('check').addEventListener('click', function () {
    state.exploring = false;
    render();
  });

  // The lesson points at parts of this page while the Instructor talks.
  window.addEventListener('message', function (event) {
    var message = event.data;
    if (event.source !== window.parent || !message || typeof message.target !== 'string') return;
    var target = null;
    try { target = document.querySelector(message.target); } catch (error) { return; }
    if (!target) return;
    if (message.type === 'HIGHLIGHT_ELEMENT' || message.type === 'REVEAL_ELEMENT') {
      target.style.outline = '4px solid #40c9ea';
      target.style.outlineOffset = '3px';
      setTimeout(function () { target.style.outline = ''; target.style.outlineOffset = ''; }, 3000);
    } else if (message.type === 'ANNOTATE_ELEMENT' && message.content) {
      var box = target.getBoundingClientRect();
      var note = el('div', { 'class': 'annotation' }, message.content);
      note.style.left = Math.max(8, Math.min(box.left, window.innerWidth - 330)) + 'px';
      note.style.top = Math.max(8, box.top - 44) + 'px';
      document.body.appendChild(note);
      setTimeout(function () { note.remove(); }, 4000);
    }
  });

  restart();
})();
`;
