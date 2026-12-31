import { verifyAccessToken } from '@/lib/server/access-token';

export const ACCESS_COOKIE = 'openmaic_access';

export interface AccessStatus {
  /** The deployment asks for an ACCESS_CODE. */
  enabled: boolean;
  /** This browser has already given it. */
  authenticated: boolean;
}

export function accessStatus(token: string | undefined): AccessStatus {
  const accessCode = process.env.ACCESS_CODE;
  if (!accessCode) return { enabled: false, authenticated: false };
  return { enabled: true, authenticated: !!token && verifyAccessToken(token, accessCode) };
}
