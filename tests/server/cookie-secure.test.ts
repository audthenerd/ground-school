import { afterEach, describe, expect, it, vi } from 'vitest';

import { cookiesAreSecure } from '@/lib/server/cookie-secure';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('cookiesAreSecure', () => {
  it('is false outside production', () => {
    vi.stubEnv('NODE_ENV', 'development');
    expect(cookiesAreSecure()).toBe(false);
  });

  it('is true in production by default', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('COOKIE_SECURE', '');
    vi.stubEnv('AUTH_PUBLIC_ORIGIN', '');
    expect(cookiesAreSecure()).toBe(true);
  });

  it('is false when COOKIE_SECURE=0', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('COOKIE_SECURE', '0');
    expect(cookiesAreSecure()).toBe(false);
  });

  it('is false when AUTH_PUBLIC_ORIGIN is plain HTTP', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('COOKIE_SECURE', '');
    vi.stubEnv('AUTH_PUBLIC_ORIGIN', 'http://47.129.13.124.nip.io:3000');
    expect(cookiesAreSecure()).toBe(false);
  });

  it('stays true for HTTPS AUTH_PUBLIC_ORIGIN', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('COOKIE_SECURE', '');
    vi.stubEnv('AUTH_PUBLIC_ORIGIN', 'https://example.com');
    expect(cookiesAreSecure()).toBe(true);
  });
});
