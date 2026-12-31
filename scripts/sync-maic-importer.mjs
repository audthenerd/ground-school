#!/usr/bin/env node
/**
 * Copy maic-importer's built bundle to public/vendor/ so the app can
 * load it at runtime via a URL-based dynamic import.
 *
 * Why: the bundle contains dynamic `require()` patterns (from pdfjs-dist)
 * that Turbopack rejects as a hard "Module not found: Can't resolve <dynamic>"
 * error. By serving it as a static asset and importing it via a runtime URL,
 * we bypass the bundler entirely while keeping types via the workspace package.
 */
import { copyFile, mkdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
// Only the ES module is loaded by URL; types and other formats stay in the package.
const source = path.join(root, 'packages/@openmaic/importer/dist/index.js');
const destDir = path.join(root, 'public/vendor/maic-importer');

try {
  await stat(source);
} catch {
  console.error(`[sync-maic-importer] missing build: ${source}`);
  console.error('Run `node scripts/build-importer-app.mjs` first.');
  process.exit(1);
}

await rm(destDir, { recursive: true, force: true });
await mkdir(destDir, { recursive: true });
await copyFile(source, path.join(destDir, 'index.js'));

console.log(
  `[sync-maic-importer] copied ${path.relative(root, source)} → ${path.relative(root, destDir)}`,
);
