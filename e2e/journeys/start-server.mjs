/**
 * Boots the app for the journey suite (playwright.journeys.config.ts).
 *
 * The journeys sign in as real users, approve classrooms and record quiz
 * attempts, so they get a database of their own: `<DATABASE_URL's db>_journeys`,
 * dropped and created afresh on every run. A developer's own classrooms and
 * live releases are never touched. Then the built app starts with Google auth
 * configured for tests (see fixtures/session.ts for how sessions are minted).
 *
 * Needs a production build (`pnpm build`); CI builds once for both suites.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';

import pg from 'pg';

if (!process.env.DATABASE_URL && fs.existsSync('.env.local')) process.loadEnvFile('.env.local');
const base = process.env.DATABASE_URL;
if (!base)
  throw new Error('The journey suite needs DATABASE_URL (in the environment or .env.local).');

const url = new URL(base);
const baseDb = url.pathname.replace(/^\//, '') || 'postgres';
const journeysDb = `${baseDb}_journeys`.replace(/[^a-zA-Z0-9_]/g, '_');
const admin = new pg.Client({ connectionString: base });
await admin.connect();
await admin.query(`DROP DATABASE IF EXISTS "${journeysDb}" WITH (FORCE)`);
await admin.query(`CREATE DATABASE "${journeysDb}"`);
await admin.end();
url.pathname = `/${journeysDb}`;

const child = spawn('pnpm', ['start'], {
  stdio: 'inherit',
  env: { ...process.env, DATABASE_URL: url.toString() },
});
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
child.on('exit', (code) => process.exit(code ?? 1));
