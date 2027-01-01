#!/usr/bin/env node
/**
 * Bundle the server's worker threads into the Next.js standalone output.
 *
 *   node scripts/build-standalone-workers.mjs [standaloneDir]
 *
 * These workers are started from a `process.cwd()` path, so Next's file tracer
 * never follows their imports: the standalone output would hold at most the
 * entry file, which then fails on its first import. Each one is written here as
 * a single file with no imports beyond Node built-ins, at the path its launcher
 * opens. Development and tests keep running the sources directly.
 *
 * Runs after `next build` in `build` and `build:docker`, because the build
 * recreates the standalone directory. scripts/check-standalone-workers.mjs then
 * runs each result in isolation.
 */
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { builtinModules } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { build } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const standaloneDir = path.resolve(process.argv[2] ?? path.join(root, '.next/standalone'));

/** tests/server/standalone-workers.test.ts checks this against the launchers. */
const WORKERS = [
  'lib/server/material-extraction/document-image-worker.mjs',
  'lib/server/agent-runtime/import-pptx-worker.mjs',
];

if (!(await stat(standaloneDir).catch(() => null))?.isDirectory()) {
  console.error(`[standalone-workers] ${standaloneDir} does not exist; run \`next build\` first.`);
  process.exit(1);
}

for (const worker of WORKERS) {
  const result = await build({
    absWorkingDir: root,
    entryPoints: [worker],
    bundle: true,
    write: false,
    metafile: true,
    outfile: path.join(standaloneDir, worker),
    platform: 'node',
    format: 'esm',
    target: 'node22',
    minify: true,
    legalComments: 'eof',
    logLevel: 'error',
  });
  // esbuild leaves some imports it cannot resolve (an optional `require` in a
  // try block) for run time, where the standalone output could not resolve them.
  const unresolved = Object.values(result.metafile.outputs)
    .flatMap((output) => output.imports)
    .map((entry) => entry.path)
    .filter((name) => !name.startsWith('node:') && !builtinModules.includes(name));
  if (unresolved.length) {
    throw new Error(`[standalone-workers] ${worker} still imports ${unresolved.join(', ')}`);
  }

  const target = path.join(standaloneDir, worker);
  // Replace the traced copy rather than write through it, in case it is a link
  // to the source file.
  await rm(target, { force: true });
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, result.outputFiles[0].contents);

  const bytes = await readFile(target);
  const kib = (size) => `${(size / 1024).toFixed(1)} KiB`;
  console.log(
    `[standalone-workers] ${worker}: ${kib(bytes.length)} (gzip ${kib(gzipSync(bytes).length)})`,
  );
}
