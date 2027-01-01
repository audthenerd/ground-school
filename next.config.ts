import { readFileSync } from 'node:fs';

import type { NextConfig } from 'next';
import { PHASE_PRODUCTION_BUILD } from 'next/constants';

/**
 * The libvips build the app's own sharp loads. sharp pins it exactly, so read it
 * from there: a second sharp in the tree (hyperframes, a dev tool) brings another
 * libvips that must not be shipped.
 */
function libvipsVersion(): string {
  const sharp = JSON.parse(readFileSync('node_modules/sharp/package.json', 'utf-8')) as {
    optionalDependencies: Record<string, string>;
  };
  return sharp.optionalDependencies['@img/sharp-libvips-linuxmusl-x64'];
}

const DAY_CACHE = {
  key: 'Cache-Control',
  value: 'public, max-age=86400, stale-while-revalidate=604800',
};

const nextConfig: NextConfig = {
  // Keep Next dev from creating or rewriting repository agent instructions.
  agentRules: false,
  output: 'standalone',
  env: {
    INTERACTIVE_ASSET_BASE_URL:
      process.env.INTERACTIVE_ASSET_BASE_URL?.trim() || '/vendor/interactive',
  },
  outputFileTracingIncludes: {
    '/*': [
      'lib/server/agent-runtime/import-pptx-worker.mjs',
      'skills/openmaic/**',
      'skills/agent-runtime/**',
      // Read from disk at runtime by path, which the webpack build (Docker)
      // does not trace: without these, prompt loading fails in the image.
      'lib/prompts/**/*.md',
      'lib/pbl/v2/prompts/*.md',
      'lib/ground-school/generation-system-prompt.md',
      'lib/ground-school/question-bank.json',
      'lib/ground-school/question-bank-drafts.csv',
      // Loaded through a runtime-only `import('undici')` (see the LLM
      // dispatcher in lib/ai/providers.ts and the Google proxy transport), so
      // the output tracer never sees it and standalone builds ship without it.
      'node_modules/undici/**',
      // sharp's native libvips libraries are loaded via dlopen and are not
      // statically analyzable, so Next.js standalone tracing omits them. Left
      // to itself it picked the libvips of another sharp in the tree and the
      // runtime dlopen failed with "libvips-cpp.so.8.18.6: No such file or
      // directory" on self-hosted Docker (Alpine/musl) deployments.
      // Force-include the matching version, for every installed platform.
      `node_modules/.pnpm/@img+sharp-libvips-*@${libvipsVersion()}/node_modules/@img/sharp-libvips-*/lib/**`,
    ],
  },
  // Runtime data (the instance secret, stored uploads) must never be packaged.
  // The rest is source the tracer picks up by directory and nothing reads.
  outputFileTracingExcludes: {
    '/*': ['data/**', 'tests/**', 'eval/**', 'render-service/**'],
  },
  typescript: {
    tsconfigPath: process.env.NODE_ENV === 'production' ? 'tsconfig.build.json' : 'tsconfig.json',
  },
  transpilePackages: ['mathml2omml', 'pptxgenjs', '@openmaic/importer'],
  // These agent packages do a runtime `import(specifier)` with a computed
  // specifier (to lazily load node:fs/os/path without breaking browser/Vite
  // builds). webpack can't statically analyze that and bundling it throws
  // "Cannot find module as expression is too dynamic" at runtime on the server
  // (the "Edit with AI" Pro-mode path), which broke the #619 keep-alive e2e.
  // Mark them server-external so Next loads them natively and the dynamic
  // import resolves as a real Node call.
  serverExternalPackages: [
    '@earendil-works/pi-ai',
    '@earendil-works/pi-agent-core',
    '@openmaic/generation',
    // Optional peers of @openmaic/storage, reached through deliberately
    // untraced dynamic imports. Externalizing keeps them out of the bundle,
    // and the static anchor in lib/persistence/asset-byte-store.ts gets them
    // traced into the standalone image -- without it, S3 mode and redirect
    // egress cannot resolve their SDK in the shipped deployment.
    '@aws-sdk/client-s3',
    '@aws-sdk/s3-request-presigner',
  ],
  experimental: {
    proxyClientMaxBodySize: '200mb',
    // Lowers peak RSS for `next build --webpack` (Docker / small builders).
    webpackMemoryOptimizations: true,
    // Optional: set OPENMAIC_BUILD_CPUS=1 in Docker to serialize compile workers.
    ...(process.env.OPENMAIC_BUILD_CPUS ? { cpus: Number(process.env.OPENMAIC_BUILD_CPUS) } : {}),
  },
  async headers() {
    const extraAncestors = process.env.ALLOWED_FRAME_ANCESTORS?.trim();
    const frameAncestors = extraAncestors ? `'self' ${extraAncestors}` : "'self'";

    return [
      {
        source: '/vendor/interactive/:path*',
        headers: [
          { key: 'Access-Control-Allow-Origin', value: '*' },
          { key: 'Cache-Control', value: 'public, max-age=31536000, immutable' },
        ],
      },
      {
        source: '/(.*)',
        headers: [
          // X-Frame-Options only supports SAMEORIGIN (no allow-list),
          // so we omit it when custom ancestors are configured.
          ...(!extraAncestors ? [{ key: 'X-Frame-Options', value: 'SAMEORIGIN' }] : []),
          {
            key: 'Content-Security-Policy',
            value: `frame-ancestors ${frameAncestors}`,
          },
        ],
      },
      {
        // Provider logos are drawn wherever services are listed, and each tab
        // switch mounts a fresh set of them. With Next's default `max-age=0`
        // every one is revalidated first and stays blank until the server
        // answers. They are not content-hashed, so cache for a day, not forever.
        source: '/logos/:path*',
        headers: [DAY_CACHE],
      },
      // Same for the other images drawn on every page, and the export fonts.
      // The rest of /vendor (importer, standalone player) must match the
      // running app, so it keeps revalidating.
      { source: '/avatars/:path*', headers: [DAY_CACHE] },
      { source: '/brand/:path*', headers: [DAY_CACHE] },
      { source: '/vendor/video-export/fonts/:path*', headers: [DAY_CACHE] },
    ];
  },
};

// NEXT_PUBLIC_PI_CHAT_ENABLED used to opt out of Pi into the legacy
// director-graph classroom chat. That runtime is gone, so a production build
// that still carries any value which once selected it fails instead of
// silently switching the deployment to Pi. These values never did.
const PI_CHAT_FLAG_VALUES_STILL_ACCEPTED = new Set(['', 'true', '1']);

export default function config(phase: string): NextConfig {
  const piChatFlag = process.env.NEXT_PUBLIC_PI_CHAT_ENABLED;
  if (
    phase === PHASE_PRODUCTION_BUILD &&
    piChatFlag !== undefined &&
    !PI_CHAT_FLAG_VALUES_STILL_ACCEPTED.has(piChatFlag)
  ) {
    throw new Error(
      `NEXT_PUBLIC_PI_CHAT_ENABLED is set to ${JSON.stringify(piChatFlag)}, but the legacy ` +
        'director-graph classroom chat has been removed and this variable can no longer ' +
        'select it. Remove NEXT_PUBLIC_PI_CHAT_ENABLED, then select a model that supports ' +
        'tool calling for Classroom (Settings → Course Model Config, or the `classroom` ' +
        'slot in openmaic.yml and the `llm` slot it inherits from). For Gemini, use the ' +
        'native `google` preset. If the model configuration is managed by an administrator, ' +
        'ask them to make this change.',
    );
  }
  return nextConfig;
}
