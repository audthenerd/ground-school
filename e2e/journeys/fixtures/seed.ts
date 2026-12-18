/**
 * Classrooms and curriculum candidates for the journeys.
 *
 * A classroom is written the way the app stores one (`PUT
 * /api/persistence/documents/:id`, as the admin who owns it). A candidate,
 * which the app only creates by running AI generation, is inserted straight
 * into the journey database, as `ready`; approving it then goes through the
 * real admin API or page.
 */
import fs from 'node:fs';

import type { APIRequestContext } from '@playwright/test';
import pg from 'pg';

import { JOURNEYS_ORIGIN } from '../env';
import { cookieHeader, ownerIdOf } from './session';

export type Level = 'L1' | 'L2' | 'L3';

/** The journey server's database (see ../start-server.mjs). */
export function journeysDatabaseUrl(): string {
  if (!process.env.DATABASE_URL && fs.existsSync('.env.local')) process.loadEnvFile('.env.local');
  const url = new URL(process.env.DATABASE_URL!);
  const db = url.pathname.replace(/^\//, '') || 'postgres';
  url.pathname = `/${`${db}_journeys`.replace(/[^a-zA-Z0-9_]/g, '_')}`;
  return url.toString();
}

export async function sql<T extends pg.QueryResultRow = pg.QueryResultRow>(
  text: string,
  values: unknown[] = [],
): Promise<T[]> {
  const client = new pg.Client({ connectionString: journeysDatabaseUrl() });
  await client.connect();
  try {
    return (await client.query<T>(text, values)).rows;
  } finally {
    await client.end();
  }
}

let curriculumSchemaReady: Promise<void> | undefined;
function ensureCurriculumSchema(): Promise<void> {
  curriculumSchemaReady ??= fetch(`${JOURNEYS_ORIGIN}/api/admin/curriculum/rsaf-commands`, {
    headers: { cookie: cookieHeader('admin') },
  }).then((response) => {
    if (!response.ok) throw new Error(`Reading the curriculum failed: HTTP ${response.status}`);
  });
  return curriculumSchemaReady;
}

const unique = (prefix: string) => `${prefix}-${crypto.randomUUID().slice(0, 8)}`;

const THEME = {
  backgroundColor: '#ffffff',
  themeColors: ['#5b9bd5'],
  fontColor: '#333333',
  fontName: 'Arial',
  outline: { color: '#d14424', width: 2, style: 'dashed' },
  shadow: { h: 0, v: 0, blur: 10, color: '#000000' },
};

export const QUIZ = {
  title: 'RSAF Commands check',
  single: {
    question: 'Which command is responsible for air defence operations?',
    right: 'Air Defence and Operations Command (ADOC)',
    wrong: 'Air Force Training Command',
  },
  multiple: {
    question: 'Select ALL of these that are RSAF commands.',
    right: ['Air Combat Command', 'Participation Command'],
    wrong: 'Navy Fleet Command',
  },
  /** Text only the answer key and its explanations hold. */
  analysisMarker: 'ANSWER-KEY-EXPLANATION',
};

export const PROBE = {
  title: 'Capable probe pack',
  stem: 'A radar track appears over the Straits. Which command acts first and why?',
  /** Text only the assessor rubric holds. */
  rubricMarker: 'RUBRIC-FOR-ASSESSORS-ONLY',
};

function slide(stageId: string, order: number, title: string, body: string) {
  return {
    id: `${stageId}-s${order}`,
    stageId,
    type: 'slide',
    title,
    order,
    content: {
      type: 'slide',
      canvas: {
        id: `${stageId}-c${order}`,
        viewportSize: 1000,
        viewportRatio: 0.5625,
        theme: THEME,
        elements: [
          {
            type: 'text',
            id: `${stageId}-t${order}`,
            content: `<p><strong>${title}</strong></p><p>${body}</p>`,
            left: 50,
            top: 40,
            width: 900,
            height: 300,
            defaultFontName: 'Arial',
            defaultColor: '#111111',
            rotate: 0,
          },
        ],
      },
    },
    actions: [{ id: `${stageId}-a${order}`, type: 'speech', text: body }],
  };
}

function quiz(stageId: string, order: number) {
  return {
    id: `${stageId}-quiz`,
    stageId,
    type: 'quiz',
    title: QUIZ.title,
    order,
    content: {
      type: 'quiz',
      questions: [
        {
          id: 'q-single',
          type: 'single',
          question: QUIZ.single.question,
          options: [
            { value: 'A', label: QUIZ.single.right },
            { value: 'B', label: QUIZ.single.wrong },
            { value: 'C', label: 'Air Power Generation Command' },
          ],
          answer: ['A'],
          analysis: `${QUIZ.analysisMarker}: ADOC runs air defence.`,
          hasAnswer: true,
          points: 1,
        },
        {
          id: 'q-multiple',
          type: 'multiple',
          question: QUIZ.multiple.question,
          options: [
            { value: 'A', label: QUIZ.multiple.right[0] },
            { value: 'B', label: QUIZ.multiple.right[1] },
            { value: 'C', label: QUIZ.multiple.wrong },
          ],
          answer: ['A', 'B'],
          analysis: `${QUIZ.analysisMarker}: ACC and PC are commands.`,
          hasAnswer: true,
          points: 2,
        },
      ],
    },
    actions: [],
  };
}

function probePack(stageId: string, order: number) {
  return {
    id: `${stageId}-probe`,
    stageId,
    type: 'probe_pack',
    title: PROBE.title,
    order,
    content: {
      type: 'probe_pack',
      assessmentLevel: 'L2',
      banner: 'Assessor instrument for F2F.',
      probes: [
        {
          id: 'p1',
          dimension: 'E',
          bloomsLevel: 'apply',
          title: 'Match the command',
          stem: PROBE.stem,
          goodLooksLike: `${PROBE.rubricMarker}: names ADOC and the surveillance chain.`,
          notesForAssessor: `${PROBE.rubricMarker}: probe for the handover.`,
        },
      ],
    },
    actions: [],
  };
}

export interface SeededClassroom {
  stageId: string;
  name: string;
  /** Slide titles in order (the quiz or probe pack last). */
  titles: string[];
}

/** Write a classroom owned by the admin: two slides, then a quiz (L1) or a probe pack (L2/L3). */
export async function seedClassroom(
  request: APIRequestContext,
  { level = 'L1', name }: { level?: Level; name?: string } = {},
): Promise<SeededClassroom> {
  const { DSL_VERSION } = await import('@openmaic/dsl');
  const stageId = unique(`journey-${level.toLowerCase()}`);
  const classroomName = name ?? `Journey ${level} ${stageId.slice(-8)}`;
  const scenes = [
    slide(stageId, 0, 'The RSAF commands', 'The RSAF is organised into commands.'),
    slide(stageId, 1, 'ADOC and APGC', 'ADOC handles air defence; APGC generates air power.'),
    level === 'L1' ? quiz(stageId, 2) : probePack(stageId, 2),
  ];
  const now = Date.now();
  const response = await request.put(
    `${JOURNEYS_ORIGIN}/api/persistence/documents/${encodeURIComponent(stageId)}`,
    {
      headers: { cookie: cookieHeader('admin') },
      data: {
        dslVersion: DSL_VERSION,
        stage: {
          id: stageId,
          name: classroomName,
          description: '',
          createdAt: now,
          updatedAt: now,
        },
        scenes,
        outline: { outlines: [], createdAt: now, updatedAt: now },
      },
    },
  );
  if (response.status() !== 204) {
    throw new Error(
      `Seeding ${stageId} failed: HTTP ${response.status()} ${await response.text()}`,
    );
  }
  return { stageId, name: classroomName, titles: scenes.map((scene) => scene.title) };
}

/** A ready curriculum candidate for a seeded classroom; its id. */
export async function addCandidate(
  stageId: string,
  {
    level = 'L1',
    label = `Candidate ${stageId.slice(-8)}`,
  }: { level?: Level; label?: string } = {},
): Promise<string> {
  const id = unique('journey-cand');
  // The server creates the curriculum tables on first use.
  await ensureCurriculumSchema();
  await sql(
    `INSERT INTO curriculum_candidates
       (id, slot, stage_id, run_id, created_by, label, status, assessment_level)
     VALUES ($1, 'rsaf-commands', $2, $3, $4, $5, 'ready', $6)`,
    [id, stageId, `journey-run-${id}`, ownerIdOf('admin'), label, level],
  );
  return id;
}

/** Approve a candidate through the admin API (the page's Approve button calls the same). */
export async function approveCandidate(request: APIRequestContext, candidateId: string) {
  const response = await request.post(
    `${JOURNEYS_ORIGIN}/api/admin/curriculum/rsaf-commands/approve`,
    { headers: { cookie: cookieHeader('admin') }, data: { candidateId } },
  );
  if (!response.ok()) {
    throw new Error(
      `Approving ${candidateId} failed: HTTP ${response.status()} ${await response.text()}`,
    );
  }
}

/** A seeded, approved classroom: live for its level. */
export async function seedLiveClassroom(request: APIRequestContext, level: Level = 'L1') {
  const classroom = await seedClassroom(request, { level });
  const candidateId = await addCandidate(classroom.stageId, { level });
  await approveCandidate(request, candidateId);
  return { ...classroom, candidateId };
}
