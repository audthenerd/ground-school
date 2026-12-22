/**
 * Narration audit from the terminal: for each classroom, every slide's
 * narration lines and how many have stored audio that still exists. A line
 * without audio is read in the browser's own voice, without telling anyone.
 *
 * Usage (reads DATABASE_URL from .env.local, or the environment):
 *   pnpm audit:narration                   # every live classroom release
 *   pnpm audit:narration <id> [<id> ...]   # classroom (stage) ids or curriculum candidate ids
 *
 * The voicedBy column names the provider of each slide's clips where generation
 * recorded it (blank for clips voiced before it did).
 *
 * Exits 1 when any narration line has no audio, so a script or CI step can
 * gate on it. Read-only.
 *
 * The app's server modules are CommonJS-compiled TypeScript that a standalone
 * script cannot load with the storage package's ESM-only exports, so this
 * reads PostgreSQL directly and shares only the audit itself
 * (`lib/ground-school/narration-audit.ts`) with the admin page.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import pg from 'pg';

type AuditModule = typeof import('../lib/ground-school/narration-audit');
type ClipModule = typeof import('../lib/ground-school/classroom-media-clip');

const here = path.dirname(fileURLToPath(import.meta.url));
const { auditNarration, describeNarrationGaps, describeNarrationVoices, providerName } =
  (await import(path.join(here, '../lib/ground-school/narration-audit.ts'))) as AuditModule;
const { checkClassroomMediaClip } = (await import(
  path.join(here, '../lib/ground-school/classroom-media-clip.ts')
)) as ClipModule;

const classroomsDir = process.env.OPENMAIC_CLASSROOMS_DIR
  ? path.resolve(process.env.OPENMAIC_CLASSROOMS_DIR)
  : path.join(process.cwd(), 'data', 'classrooms');

/** The asset partitions a course's clips live in (`assetReferencePrincipalsForOwner`). */
function clipPrincipals(ownerId: string): string[] {
  return [`owner:${ownerId}`, 'shared'];
}

interface Target {
  stageId: string;
  label: string;
}

async function targets(db: pg.Client, args: string[]): Promise<Target[]> {
  if (args.length === 0) {
    const { rows } = await db.query<{ stage_id: string; assessment_level: string | null }>(
      `SELECT stage_id, assessment_level FROM curriculum_releases ORDER BY assessment_level`,
    );
    return rows.map((row) => ({
      stageId: row.stage_id,
      label: `live ${row.assessment_level ?? 'L1'} release`,
    }));
  }
  const found: Target[] = [];
  for (const id of args) {
    const { rows } = await db.query<{ stage_id: string | null }>(
      `SELECT stage_id FROM curriculum_candidates WHERE id = $1`,
      [id],
    );
    const stageId = rows[0]?.stage_id;
    found.push(
      stageId ? { stageId, label: `candidate ${id}` } : { stageId: id, label: 'classroom' },
    );
  }
  return found;
}

async function main(): Promise<number> {
  if (!process.env.DATABASE_URL && fs.existsSync('.env.local')) process.loadEnvFile('.env.local');
  const url = process.env.DATABASE_URL?.trim();
  if (!url) {
    console.error('DATABASE_URL is not set (in .env.local or the environment).');
    return 2;
  }
  const db = new pg.Client({ connectionString: url });
  await db.connect();
  try {
    const list = await targets(db, process.argv.slice(2));
    if (list.length === 0) {
      console.log('No live classroom releases found. Pass classroom or candidate ids to audit.');
      return 0;
    }
    let silent = 0;
    for (const target of list) {
      const meta = await db.query<{ owner_id: string; name: string | null }>(
        `SELECT m.owner_id, s.data->>'name' AS name
           FROM stage_meta m JOIN document_stages s ON s.id = m.stage_id
          WHERE m.stage_id = $1 AND m.deleted_at IS NULL`,
        [target.stageId],
      );
      const owner = meta.rows[0];
      if (!owner) {
        console.log(`\n${target.stageId}: no such classroom.`);
        silent += 1;
        continue;
      }
      const scenes = await db.query<{ data: Record<string, unknown> }>(
        `SELECT data FROM document_scenes WHERE stage_id = $1 ORDER BY scene_order, id`,
        [target.stageId],
      );
      const principals = clipPrincipals(owner.owner_id);
      const audit = await auditNarration(
        target.stageId,
        scenes.rows.map((row) => row.data),
        async (audioId) => {
          const { rows } = await db.query<{ byte_size: string }>(
            `SELECT b.byte_size
               FROM asset_entries e JOIN asset_blobs b ON b.content_hash = e.content_hash
              WHERE e.id = $1 AND e.principal = ANY($2)
                AND (e.expires_at IS NULL OR e.expires_at > now())
              LIMIT 1`,
            [audioId, principals],
          );
          if (rows[0]) return Number(rows[0].byte_size) > 0 ? 'present' : 'empty';
          return (
            (await checkClassroomMediaClip(target.stageId, audioId, classroomsDir)) ?? 'missing'
          );
        },
      );
      console.log(`\n${owner.name ?? target.stageId} (${target.stageId}, ${target.label})`);
      console.table(
        audit.slides.map((slide) => ({
          slide: slide.slide,
          title: slide.title,
          narrationLines: slide.narrationLines,
          withAudio: slide.withAudio,
          missingClips: slide.missingClips,
          silentLines: slide.silentLines,
          voicedBy:
            Object.entries(slide.providers)
              .map(([id, count]) => `${count} ${providerName(id)}`)
              .join(', ') || '',
        })),
      );
      const warning = describeNarrationGaps(audit);
      console.log(
        warning ? `⚠ ${warning}` : `✓ All ${audit.narrationLines} narration lines have audio.`,
      );
      const voices = describeNarrationVoices(audit);
      if (voices) console.log(`⚠ ${voices}`);
      silent += audit.silentLines;
    }
    return silent > 0 ? 1 : 0;
  } finally {
    await db.end();
  }
}

process.exit(await main().catch((error) => (console.error(error), 2)));
