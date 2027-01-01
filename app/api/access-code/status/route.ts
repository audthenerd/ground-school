import { cookies } from 'next/headers';
import { ACCESS_COOKIE, accessStatus } from '@/lib/server/access-status';
import { apiSuccess } from '@/lib/server/api-response';

export async function GET() {
  return apiSuccess({ ...accessStatus((await cookies()).get(ACCESS_COOKIE)?.value) });
}
