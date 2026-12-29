/**
 * Every schema store this application provisions, in its bootstrap order: the
 * storage package's PostgreSQL backends and this application's own tables.
 *
 * Several are provisioned lazily, by the feature that uses them (the agent
 * runtime's sessions, session materials and user skills, generation runs), so no single
 * bootstrap call covers them all. This list is what the startup check verifies
 * against the database (./schema-boot-check.ts), and what the upgrade and
 * checksum tests enumerate; a new store belongs here.
 */
import { AGENT_SESSION_PG_MIGRATIONS } from '@openmaic/storage/agent-session/pg';
import { ASSET_PG_MIGRATIONS } from '@openmaic/storage/asset/pg';
import { DOCUMENT_PG_MIGRATIONS } from '@openmaic/storage/document/pg';
import { AGENT_SESSION_MATERIAL_PG_MIGRATIONS } from '@openmaic/storage/material/pg';
import type { SchemaMigrationSet } from '@openmaic/storage/pg-migrations';
import { RUNTIME_PG_MIGRATIONS } from '@openmaic/storage/runtime/pg';
import { USER_SKILL_PG_MIGRATIONS } from '@openmaic/storage/skill/pg';

import { OWNER_AGENT_MIGRATIONS } from '@/lib/server/agents/store';

import { CLASSROOM_EMAIL_NOTIFICATIONS_MIGRATIONS } from './classroom-email-notifications';
import { CLASSROOM_PROMPTS_MIGRATIONS } from './classroom-prompts';
import { CLASSROOM_QUIZ_SCORES_MIGRATIONS } from './classroom-quiz-scores';
import { PROMPT_SETTINGS_MIGRATIONS } from './prompt-settings';
import { QUIZ_PASS_SETTINGS_MIGRATIONS } from './quiz-pass-settings';
import { CLASSROOM_SCENE_VISITS_MIGRATIONS } from './classroom-scene-visits';
import { CURRICULUM_MIGRATIONS } from './curriculum';
import { GENERATION_RUN_MIGRATIONS } from './generation-runs';
import { LEGACY_CLASSROOM_IMPORT_MIGRATIONS } from './legacy-classroom-imports';
import { LEGACY_IMPORT_BINDING_MIGRATIONS } from './legacy-import-bindings';
import { OWNER_MATERIAL_MIGRATIONS } from './owner-materials';
import { OWNER_MERGE_MIGRATIONS } from './owner-merges';
import { SESSION_MATERIAL_LINK_MIGRATIONS } from './session-material-links';
import { STAGE_META_MIGRATIONS } from './stage-meta';
import { WORKSPACE_MODEL_CONFIG_MIGRATIONS } from './workspace-model-config';
import { DEPLOYMENT_MODEL_CONFIG_MIGRATIONS } from './deployment-model-config';

export const APP_SCHEMA_STORES: readonly SchemaMigrationSet[] = [
  RUNTIME_PG_MIGRATIONS,
  DOCUMENT_PG_MIGRATIONS,
  STAGE_META_MIGRATIONS,
  OWNER_MERGE_MIGRATIONS,
  LEGACY_IMPORT_BINDING_MIGRATIONS,
  OWNER_MATERIAL_MIGRATIONS,
  ASSET_PG_MIGRATIONS,
  LEGACY_CLASSROOM_IMPORT_MIGRATIONS,
  WORKSPACE_MODEL_CONFIG_MIGRATIONS,
  OWNER_AGENT_MIGRATIONS,
  AGENT_SESSION_PG_MIGRATIONS,
  AGENT_SESSION_MATERIAL_PG_MIGRATIONS,
  SESSION_MATERIAL_LINK_MIGRATIONS,
  USER_SKILL_PG_MIGRATIONS,
  GENERATION_RUN_MIGRATIONS,
  CURRICULUM_MIGRATIONS,
  CLASSROOM_PROMPTS_MIGRATIONS,
  CLASSROOM_SCENE_VISITS_MIGRATIONS,
  CLASSROOM_QUIZ_SCORES_MIGRATIONS,
  CLASSROOM_EMAIL_NOTIFICATIONS_MIGRATIONS,
  QUIZ_PASS_SETTINGS_MIGRATIONS,
  PROMPT_SETTINGS_MIGRATIONS,
  DEPLOYMENT_MODEL_CONFIG_MIGRATIONS,
];
