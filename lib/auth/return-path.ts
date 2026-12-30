/** Placeholder origin: only used to see whether a value stays on its own site. */
const BASE_ORIGIN = 'http://return-path.invalid';

/**
 * Turn an untrusted `?next=` value into a path on this site, or `/`.
 *
 * The value is resolved with the URL parser the redirect itself uses, because a
 * text check misses what the parser rewrites: it drops tabs and newlines and
 * reads `\` as `/`, so `/<tab>/evil.example` means `//evil.example`.
 */
export function safeReturnPath(raw: string | null | undefined): string {
  if (!raw || !raw.startsWith('/')) return '/';
  let url: URL;
  try {
    url = new URL(raw, BASE_ORIGIN);
  } catch {
    return '/';
  }
  if (url.origin !== BASE_ORIGIN) return '/';
  // `/.//evil.example` normalizes to `//evil.example`, which leaves the site
  // when it is resolved again.
  if (url.pathname.startsWith('//')) return '/';
  return `${url.pathname}${url.search}${url.hash}`;
}
