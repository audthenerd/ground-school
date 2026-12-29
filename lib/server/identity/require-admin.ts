/**
 * Admin gate for routes and server checks.
 *
 * Admins are env-allowlisted Google sessions that carry `OWNER_ROLES.admin`
 * (see `admin-emails.ts` + Google session auth). Students are ordinary
 * authenticated users without that role.
 */
import { NextResponse } from 'next/server';

import { isGoogleAuthConfigured } from '@/lib/server/identity/host/google-auth-config';
import {
  OWNER_ROLES,
  principalHasRole,
  type OwnerAuthRequest,
  type OwnerPrincipal,
} from '@/lib/server/identity/types';

/** Whether this principal may use administrative surfaces. */
export function isAdminPrincipal(principal: OwnerPrincipal): boolean {
  return principalHasRole(principal, OWNER_ROLES.admin);
}

/** With Google sign-in on, only admins may spend shared credits on generation. */
export function mayGenerate(principal: OwnerPrincipal): boolean {
  return !isGoogleAuthConfigured() || isAdminPrincipal(principal);
}

/** A refusal for a request that may not generate, else undefined. */
export async function generationRefusal(req: OwnerAuthRequest): Promise<Response | undefined> {
  if (!isGoogleAuthConfigured()) return undefined;
  const [{ resolveRequestOwner }, { attachOwnerCookies, invalidOwnerCredentialResponse }] =
    await Promise.all([import('./resolve'), import('./with-owner')]);
  const outcome = await resolveRequestOwner(req);
  if (!outcome.ok) return invalidOwnerCredentialResponse();
  if (isAdminPrincipal(outcome.principal)) return undefined;
  return attachOwnerCookies(adminForbiddenResponse(), outcome.setCookies);
}

/** 403 JSON body used by admin APIs when the caller lacks `admin`. */
export function adminForbiddenResponse(responseHeaders?: Headers): NextResponse {
  return NextResponse.json(
    { error: 'forbidden' },
    { status: 403, ...(responseHeaders ? { headers: responseHeaders } : {}) },
  );
}
