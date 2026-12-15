/** Absolute classroom URL when `AUTH_PUBLIC_ORIGIN` is set. */
export function classroomPublicUrl(stageId: string): string | null {
  const origin = process.env.AUTH_PUBLIC_ORIGIN?.trim().replace(/\/+$/, '');
  return origin ? `${origin}/classroom/${encodeURIComponent(stageId)}` : null;
}
