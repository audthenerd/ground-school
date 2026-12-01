/**
 * Whether the app's own cookies (anonymous owner, ACCESS_CODE, Google OAuth
 * state/session) carry `Secure`. Production sets it by default.
 *
 * Plain-HTTP deployments must not use `Secure`: browsers refuse those cookies
 * over `http://` (except Chromium/Firefox localhost; Safari refuses even there).
 * Without an opt-out, OAuth fails with `invalid_state`, every request mints a
 * fresh owner, and the access code is asked for again.
 *
 * Opt-out paths (any one is enough):
 * - Exact env `COOKIE_SECURE=0`
 * - `AUTH_PUBLIC_ORIGIN` starting with `http://` (e.g. EC2 nip.io demos)
 */
export function cookiesAreSecure(): boolean {
  if (process.env.NODE_ENV !== 'production') return false;
  if (process.env.COOKIE_SECURE === '0') return false;
  const publicOrigin = process.env.AUTH_PUBLIC_ORIGIN?.trim().toLowerCase() ?? '';
  if (publicOrigin.startsWith('http://')) return false;
  return true;
}
