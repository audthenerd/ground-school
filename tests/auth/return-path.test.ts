import { describe, expect, it } from 'vitest';

import { safeReturnPath } from '@/lib/auth/return-path';

const ORIGIN = 'https://school.example';

describe('safeReturnPath', () => {
  it.each([
    '/',
    '/classroom/abc',
    '/classroom/abc?from=curriculum-release&level=L2#top',
    '/search?q=https://other.example/a',
    '/admin/learners',
  ])('keeps %j', (path) => {
    expect(safeReturnPath(path)).toBe(path);
  });

  it.each([
    null,
    undefined,
    '',
    'classroom/abc',
    'https://evil.example/steal',
    'javascript:alert(1)',
    '//evil.example/steal',
    '/\t/evil.example/steal',
    '/\n/evil.example/steal',
    '/\r/evil.example/steal',
    '/\t\r\n/evil.example/steal',
    '\t//evil.example/steal',
    '/\\evil.example/steal',
    '/\t\\evil.example/steal',
    '/.//evil.example/steal',
    '/a/..//evil.example/steal',
    '//[',
  ])('answers / for %j', (raw) => {
    expect(safeReturnPath(raw)).toBe('/');
  });

  it('never returns a path that resolves to another site', () => {
    const parts = ['/', '\\', '\t', '\n', '\r', '.', '..', '@', 'evil.example'];
    for (const a of parts) {
      for (const b of parts) {
        for (const c of parts) {
          for (const d of parts) {
            const result = safeReturnPath(`/${a}${b}${c}${d}`);
            expect(new URL(result, ORIGIN).origin).toBe(ORIGIN);
          }
        }
      }
    }
  });
});
