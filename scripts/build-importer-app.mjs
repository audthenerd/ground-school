#!/usr/bin/env node
/**
 * Build @openmaic/importer for the app: the ES module and the types.
 *
 * The package's own `build` also emits UMD and CommonJS for npm consumers. The
 * app never loads those, and each is another full rollup + terser pass over
 * pdfjs, the slowest step of an install. Publishing still runs the full build.
 */
import { execFileSync } from 'node:child_process';
import { rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const packageDir = path.join(root, 'packages/@openmaic/importer');
const require = createRequire(path.join(packageDir, 'package.json'));

// The rollup config resolves its input, output and tsconfig from here.
process.chdir(packageDir);
const { rollup } = require('rollup');
const { default: configs } = await import(
  pathToFileURL(path.join(packageDir, 'rollup.config.js')).href
);
const config = configs.find(({ output }) => output.format === 'es');
if (!config) throw new Error('[importer] rollup.config.js has no ES module output');

await rm('dist', { recursive: true, force: true });
const bundle = await rollup(config);
await bundle.write(config.output);
await bundle.close();
execFileSync(process.execPath, [require.resolve('typescript/bin/tsc'), '--emitDeclarationOnly'], {
  stdio: 'inherit',
});
console.log('[importer] built the ES module and types for the app');
