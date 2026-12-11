/**
 * Record the signed-in learner's display name/email from the Google session
 * cookie so the admin learners view can show who a learner is.
 * Best-effort: never throws and never blocks the request.
 */
import { upsertClassroomLearnerProfileSafe } from '@/lib/persistence/classroom-learner-profiles';
import { readGoogleSession } from '@/lib/server/identity/host/google-session';

export function recordLearnerProfileFromRequest(headers: Headers, ownerId: string): void {
  try {
    const session = readGoogleSession(headers);
    if (!session) return;
    upsertClassroomLearnerProfileSafe({
      ownerId,
      email: session.email,
      name: session.name || session.givenName,
    });
  } catch (error) {
    console.warn('[classroom-learner-profile] failed to read session', error);
  }
}
