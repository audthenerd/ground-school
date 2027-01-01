'use client';

import { ClassroomSurface } from '@/components/classroom/ClassroomSurface';
import { useAuthSession } from '@/lib/hooks/use-auth-session';
import { useParams } from 'next/navigation';

/** Reads who is signed in, so a classroom opened by link uses their class profile. */
function ActivateClassProfile() {
  useAuthSession();
  return null;
}

export default function ClassroomDetailPage() {
  const params = useParams<{ id: string }>();

  return (
    <>
      <ActivateClassProfile />
      <ClassroomSurface classroomId={params.id} variant="page" />
    </>
  );
}
