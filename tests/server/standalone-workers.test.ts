import { execFile } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { cp, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const WORKERS = [
  'lib/server/agent-runtime/import-pptx-worker.mjs',
  'lib/server/material-extraction/document-image-worker.mjs',
];

function runScript(name: string, standaloneDir: string) {
  return promisify(execFile)(process.execPath, [resolve('scripts', name), standaloneDir]);
}

describe('standalone worker bundles', () => {
  let directory: string;
  let built: string;

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'standalone-workers-test-'));
    built = join(directory, 'built');
    await cp('lib/server/agent-runtime/import-pptx-worker.mjs', join(built, WORKERS[0]));
    await runScript('build-standalone-workers.mjs', built);
  }, 30_000);
  afterAll(() => rm(directory, { recursive: true, force: true }));

  it('covers every worker the server starts from a process.cwd() path', () => {
    const sources = ['app', 'lib'].flatMap((directory) =>
      (readdirSync(directory, { recursive: true }) as string[])
        .filter((file) => /\.tsx?$/.test(file))
        .map((file) => join(directory, file)),
    );
    const launched = sources.flatMap((file) =>
      [
        ...readFileSync(file, 'utf8').matchAll(/process\.cwd\(\),\s*['"]([^'"]*worker\.mjs)['"]/g),
      ].map((match) => match[1]),
    );
    expect([...new Set(launched)].sort()).toEqual(WORKERS);
  });

  it('runs both bundles outside the repository', async () => {
    const { stdout } = await runScript('check-standalone-workers.mjs', built);
    for (const worker of WORKERS) expect(stdout).toContain(`ok: ${worker}`);
  }, 60_000);

  it.each(WORKERS)(
    'fails the check when %s is missing or is the unbundled source',
    async (worker) => {
      const broken = join(directory, 'broken');
      await cp(built, broken, { recursive: true });
      try {
        await rm(join(broken, worker));
        await expect(runScript('check-standalone-workers.mjs', broken)).rejects.toMatchObject({
          code: 1,
          stderr: expect.stringContaining(`FAILED: ${worker}`),
        });
        await writeFile(join(broken, worker), readFileSync(worker));
        await expect(runScript('check-standalone-workers.mjs', broken)).rejects.toMatchObject({
          code: 1,
          stderr: expect.stringMatching(/Cannot find (module|package)/),
        });
      } finally {
        await rm(broken, { recursive: true, force: true });
      }
    },
    60_000,
  );

  it.each(['build', 'build:docker'])('bundles and checks the workers in `%s`', (script) => {
    const { scripts } = JSON.parse(readFileSync('package.json', 'utf8'));
    expect(scripts[script]).toMatch(
      /next build( --webpack)? && node scripts\/build-standalone-workers\.mjs && node scripts\/check-standalone-workers\.mjs$/,
    );
  });
});
