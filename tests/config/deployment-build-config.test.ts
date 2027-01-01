import { readdirSync, readFileSync, statSync } from 'node:fs';
import { PHASE_PRODUCTION_BUILD } from 'next/constants';
import { describe, expect, it } from 'vitest';

import config from '@/next.config';

const nextConfig = config(PHASE_PRODUCTION_BUILD);
const included = nextConfig.outputFileTracingIncludes!['/*'];

/** Files matching a pattern made of `**`, `*` and literal path segments. */
function matching(pattern: string): string[] {
  const root = pattern.slice(0, pattern.search(/[^/]*(\*|$)/)).replace(/\/$/, '');
  const regex = new RegExp(
    `^${pattern
      .replace(/[.+]/g, '\\$&')
      .replace(/\*\*\/|\*/g, (glob) => (glob === '*' ? '[^/]*' : '(?:.*/)?'))}$`,
  );
  return readdirSync(root, { recursive: true, encoding: 'utf-8' })
    .map((file) => `${root}/${file.replaceAll('\\', '/')}`)
    .filter((file) => regex.test(file) && statSync(file).isFile());
}

const files = new Set(
  included.filter((pattern) => pattern.startsWith('lib/')).flatMap((pattern) => matching(pattern)),
);

describe('files the standalone build ships', () => {
  // Each is read from disk by path at runtime, which the tracer cannot see.
  it.each([
    'lib/prompts/templates/*/*.md',
    'lib/prompts/snippets/*.md',
    'lib/pbl/v2/prompts/*.md',
    'lib/ground-school/generation-system-prompt.md',
    'lib/ground-school/question-bank.json',
    'lib/ground-school/question-bank-drafts.csv',
  ])('includes %s', (pattern) => {
    const expected = matching(pattern);
    expect(expected.length).toBeGreaterThan(0);
    expect(expected.filter((file) => !files.has(file))).toEqual([]);
  });

  it("includes only the libvips the app's sharp loads", () => {
    const { optionalDependencies } = JSON.parse(
      readFileSync('node_modules/sharp/package.json', 'utf-8'),
    );
    const version = optionalDependencies['@img/sharp-libvips-linuxmusl-x64'];
    const patterns = included.filter((pattern) => pattern.includes('sharp-libvips'));
    expect(patterns).toHaveLength(1);
    expect(patterns[0]).toContain(`@img+sharp-libvips-*@${version}/`);
  });

  it('never packages runtime data', () => {
    expect(nextConfig.outputFileTracingExcludes!['/*']).toContain('data/**');
  });
});

describe('static assets', () => {
  it.each(['/avatars/:path*', '/brand/:path*', '/logos/:path*'])(
    'lets the browser cache %s',
    async (source) => {
      const rule = (await nextConfig.headers!()).find((entry) => entry.source === source);
      expect(rule?.headers).toContainEqual({
        key: 'Cache-Control',
        value: 'public, max-age=86400, stale-while-revalidate=604800',
      });
    },
  );

  it('keeps avatars small: the home page draws them', () => {
    const large = matching('public/avatars/*').filter((file) => statSync(file).size > 100_000);
    expect(large).toEqual([]);
  });
});
