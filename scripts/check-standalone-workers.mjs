#!/usr/bin/env node
/**
 * Fail unless every worker thread in the Next.js standalone output can do its
 * job without the repository around it.
 *
 *   node scripts/check-standalone-workers.mjs [standaloneDir]
 *
 * Each worker file is copied alone into an empty temporary directory and given
 * a real input there. Run in place, `.next/standalone` sits inside the
 * repository, so Node would find a missing package in the repository's own
 * node_modules and hide the failure.
 */
import assert from 'node:assert/strict';
import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import PptxGenJS from 'pptxgenjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const standaloneDir = path.resolve(process.argv[2] ?? path.join(root, '.next/standalone'));
const TIMEOUT_MS = 30_000;
const PIXEL =
  'image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function runWorker(file, workerData) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(file, { workerData });
    const timer = setTimeout(
      () => finish(reject, new Error(`no result within ${TIMEOUT_MS / 1000}s`)),
      TIMEOUT_MS,
    );
    const finish = (settle, value) => {
      clearTimeout(timer);
      void worker.terminate();
      settle(value);
    };
    worker.once('message', (message) =>
      message.error ? finish(reject, new Error(message.error)) : finish(resolve, message),
    );
    worker.once('error', (error) => finish(reject, error));
    worker.once('exit', (code) => finish(reject, new Error(`exited before its result (${code})`)));
  });
}

async function checkDocumentImages(file) {
  const { result: written } = await runWorker(file, {
    kind: 'rewrite',
    blocks: [
      { type: 'markdown', text: '# Cells\n\n![a](images/fig.png)\n\n<img src="images/fig.png">' },
    ],
    index: {
      exact: new Map([['images/fig.png', 'img-1']]),
      byBasename: new Map([['fig.png', 'img-1']]),
    },
  });
  assert.match(written.text, /!\[a\]\(openmaic-derivative:img-1\)/);
  assert.match(written.text, /<img src="openmaic-derivative:img-1">/);
  assert.equal(written.refs.length, 2);

  const { result: plan } = await runWorker(file, { kind: 'plan', text: written.text });
  assert.equal(plan.markdown.length, 1);
  assert.equal(plan.html.length, 1);
}

async function checkPptxImport(file) {
  const deck = new PptxGenJS();
  const slide = deck.addSlide();
  slide.addText('Cell structure', { x: 0.5, y: 0.5, w: 8, h: 1 });
  slide.addImage({ data: PIXEL, x: 1, y: 2, w: 1, h: 1 });
  const bytes = new Uint8Array(await deck.write({ outputType: 'nodebuffer' }));

  const { slides } = await runWorker(file, { buffer: bytes.buffer });
  assert.equal(slides.length, 1);
  const imported = JSON.stringify(slides);
  assert.match(imported, /Cell structure/);
  assert.match(imported, /data:image\/png;base64,/);
}

const CHECKS = {
  'lib/server/material-extraction/document-image-worker.mjs': checkDocumentImages,
  'lib/server/agent-runtime/import-pptx-worker.mjs': checkPptxImport,
};

const isolated = await mkdtemp(path.join(tmpdir(), 'standalone-workers-'));
try {
  for (const [worker, check] of Object.entries(CHECKS)) {
    try {
      const file = path.join(isolated, path.basename(worker));
      await copyFile(path.join(standaloneDir, worker), file);
      await check(file);
      console.log(`[check-standalone-workers] ok: ${worker}`);
    } catch (error) {
      console.error(`[check-standalone-workers] FAILED: ${worker}\n${error?.stack ?? error}`);
      process.exitCode = 1;
    }
  }
} finally {
  await rm(isolated, { recursive: true, force: true });
}
