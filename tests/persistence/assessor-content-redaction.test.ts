/**
 * Probe rubrics are assessor-only. Course reads are capability-by-id, so the
 * owner-bound store removes `goodLooksLike` / `notesForAssessor` from every
 * read by someone who neither owns the course nor is an admin -- on every read
 * path (`loadDocument`, `getScene`, `readClassroomFlashcards`).
 */
import { randomUUID } from 'node:crypto';

import { PGlite } from '@electric-sql/pglite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { validateAppScene, validateAppStage } from '@/lib/document-store/validators';
import { createOwnerBoundDocumentStore } from '@/lib/persistence/owner-bound-document-store';
import { getServerPersistenceProvider } from '@/lib/persistence/server-provider';
import { OWNER_ROLES, type OwnerPrincipal } from '@/lib/server/identity/types';
import { redactAssessorScene } from '@/lib/server/redact-assessor-content';

import { ALICE, BOB, courseDocument, type ScenarioPool } from './_stage-meta-tenancy-scenarios';

class PGlitePool implements ScenarioPool {
  constructor(readonly db: PGlite) {}

  async query<TRow>(text: string, params?: unknown[]) {
    return (await this.db.query(text, params)) as { rows: TRow[] };
  }

  async connect() {
    return {
      query: (text: string, params?: unknown[]) => this.db.query(text, params),
      release() {},
    };
  }
}

const RUBRIC = 'RUBRIC-SECRET pinpoints a real flow failure';
const NOTES = 'NOTES-SECRET Operational empathy (E)';

function principal(ownerId: string, roles: string[] = []): OwnerPrincipal {
  return { ownerId, kind: 'user', roles: new Set(roles), assurance: 'verified' };
}

function storeFor(pool: ScenarioPool, owner: string | OwnerPrincipal) {
  const ownerId = typeof owner === 'string' ? owner : owner.ownerId;
  return createOwnerBoundDocumentStore({
    pool,
    ownerId,
    ...(typeof owner === 'string' ? {} : { principal: owner }),
    validateScene: validateAppScene,
    validateStage: validateAppStage,
    createHooks: { name: 'none' },
  });
}

function probeCourse(stageId: string) {
  const doc = courseDocument(stageId);
  return {
    ...doc,
    scenes: [
      ...doc.scenes,
      {
        id: `${stageId}-probes`,
        stageId,
        type: 'probe_pack' as const,
        title: 'Probe pack',
        order: 1,
        content: {
          type: 'probe_pack' as const,
          assessmentLevel: 'L2' as const,
          banner: 'Assessor use only',
          probes: [
            {
              id: 'p1',
              dimension: 'E' as const,
              title: 'Flow failure',
              stem: 'Walk me through a flow failure you fixed.',
              goodLooksLike: RUBRIC,
              notesForAssessor: NOTES,
            },
          ],
        },
      },
    ],
  };
}

describe('assessor content redaction (PGlite)', () => {
  let db: PGlite;
  let pool: PGlitePool;

  beforeEach(async () => {
    vi.resetModules();
    vi.stubEnv('ASSET_S3_BUCKET', '');
    vi.stubEnv('DATABASE_URL', `postgres://redaction-${randomUUID()}`);
    db = new PGlite();
    await db.waitReady;
    pool = new PGlitePool(db);
    await getServerPersistenceProvider(`postgres://redaction-${randomUUID()}`, () => pool as never);
    await storeFor(pool, principal(ALICE)).saveDocument(probeCourse('course-1') as never);
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await db.close();
  });

  it('a non-owner learner reads the probe stems but not the rubric', async () => {
    const learner = storeFor(pool, principal(BOB));
    const doc = await learner.loadDocument('course-1');
    const json = JSON.stringify(doc);
    expect(json).toContain('Walk me through a flow failure you fixed.');
    expect(json).not.toContain('RUBRIC-SECRET');
    expect(json).not.toContain('NOTES-SECRET');

    const scene = await learner.getScene('course-1', 'course-1-probes');
    expect(JSON.stringify(scene)).not.toContain('RUBRIC-SECRET');
    expect(JSON.stringify(scene)).not.toContain('NOTES-SECRET');

    const flashcards = await learner.readClassroomFlashcards('course-1');
    expect(JSON.stringify(flashcards)).not.toContain('RUBRIC-SECRET');
  });

  it('a background read for another owner (an agent run) is redacted too', async () => {
    const doc = await storeFor(pool, BOB).loadDocument('course-1');
    expect(JSON.stringify(doc)).not.toContain('RUBRIC-SECRET');
  });

  it('the owner reads the rubric', async () => {
    for (const owner of [principal(ALICE), ALICE]) {
      const doc = await storeFor(pool, owner).loadDocument('course-1');
      expect(JSON.stringify(doc)).toContain('RUBRIC-SECRET');
      expect(JSON.stringify(doc)).toContain('NOTES-SECRET');
    }
  });

  it('an admin reads another owner’s rubric', async () => {
    const admin = storeFor(pool, principal(BOB, [OWNER_ROLES.admin]));
    expect(JSON.stringify(await admin.loadDocument('course-1'))).toContain('RUBRIC-SECRET');
    expect(JSON.stringify(await admin.getScene('course-1', 'course-1-probes'))).toContain(
      'NOTES-SECRET',
    );
  });

  it('a redacted read does not change what is stored', async () => {
    await storeFor(pool, principal(BOB)).loadDocument('course-1');
    const doc = await storeFor(pool, ALICE).loadDocument('course-1');
    expect(JSON.stringify(doc)).toContain('RUBRIC-SECRET');
  });
});

describe('redactAssessorScene', () => {
  it('removes a quiz’s answer key, explanation and grading guidance', () => {
    const quiz = {
      id: 'q',
      type: 'quiz',
      content: {
        type: 'quiz',
        questions: [
          {
            id: 'q1',
            type: 'single',
            question: 'Which command handles air defence?',
            options: [{ value: 'A', label: 'ADOC' }],
            answer: ['A'],
            analysis: 'ADOC runs the picture.',
            points: 1,
          },
          { id: 'q2', type: 'short_answer', question: 'Why?', commentPrompt: 'Look for X.' },
        ],
      },
    };
    const redacted = redactAssessorScene(quiz);
    expect(redacted.content.questions).toEqual([
      {
        id: 'q1',
        type: 'single',
        question: 'Which command handles air defence?',
        options: [{ value: 'A', label: 'ADOC' }],
        points: 1,
      },
      { id: 'q2', type: 'short_answer', question: 'Why?' },
    ]);
    expect(quiz.content.questions[0].answer).toEqual(['A']);
  });

  it('leaves non-probe scenes untouched', () => {
    const slide = courseDocument('s').scenes[0];
    expect(redactAssessorScene(slide)).toBe(slide);
  });

  it('keeps the probe stems and blanks the rubric', () => {
    type ProbeScene = { content: { probes: Array<Record<string, unknown>> } };
    const probes = probeCourse('s').scenes[1] as unknown as ProbeScene;
    const redacted = redactAssessorScene(probes);
    expect(redacted.content.probes[0]).toEqual({
      id: 'p1',
      dimension: 'E',
      title: 'Flow failure',
      stem: 'Walk me through a flow failure you fixed.',
      goodLooksLike: '',
    });
    expect(probes.content.probes[0].goodLooksLike).toBe(RUBRIC);
  });
});
