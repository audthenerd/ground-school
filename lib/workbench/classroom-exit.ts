import { isAssessmentLevel, type AssessmentLevel } from '@/lib/ground-school/assessment-level';

const CURRICULUM_ROUTE = '/admin/curriculum';
type ClassroomExitHref =
  | '/workspace'
  | '/'
  | `${typeof CURRICULUM_ROUTE}?level=${AssessmentLevel}#candidate-review`;
export type ClassroomExitDecision = { readonly kind: 'push'; readonly href: ClassroomExitHref };

export function curriculumPreviewHref(stageId: string, level: AssessmentLevel): string {
  const params = new URLSearchParams({ fresh: '1', from: 'curriculum', level });
  return `/classroom/${encodeURIComponent(stageId)}?${params}`;
}

export function curriculumReleaseHref(stageId: string, level: AssessmentLevel): string {
  const params = new URLSearchParams({ from: 'curriculum-release', level });
  return '/classroom/' + encodeURIComponent(stageId) + '?' + params;
}

interface ClassroomExitContext {
  readonly searchParams: Pick<URLSearchParams, 'get'>;
}

interface ClassroomExitRouter {
  readonly push: (href: string) => void;
}

/**
 * Resolve where a standalone classroom should exit without depending on
 * browser globals, so direct links and SSR callers get the same safe default.
 *
 * A classic classroom always exits to home. The previous history entry is
 * often an entry-time flow (generation-preview) that is not a return target —
 * backing into it shows a dead "no generation in progress" page — so browser
 * history is never used for the classic arrow, which is labeled "back to
 * home" anyway. Workspace and curriculum previews carry explicit return destinations.
 */
export function resolveClassroomExit({
  searchParams,
}: ClassroomExitContext): ClassroomExitDecision {
  // An explicit source wins over history: classroom state changes may push
  // intermediate entries onto the stack, while `from` survives refreshes and
  // does not depend on browser-specific history behaviour.
  if (searchParams.get('from') === 'workspace') {
    return { kind: 'push', href: '/workspace' };
  }
  if (searchParams.get('from') === 'curriculum') {
    const level = searchParams.get('level');
    return {
      kind: 'push',
      href: `${CURRICULUM_ROUTE}?level=${isAssessmentLevel(level) ? level : 'L1'}#candidate-review`,
    };
  }
  // Leaving Pro playback opens the ordinary classroom with an explicit home
  // return contract. Browser history still contains the Pro workspace, so
  // without this rule the home arrow would contradict the workspace link.
  if (searchParams.get('returnTo') === 'home') {
    return { kind: 'push', href: '/' };
  }
  return { kind: 'push', href: '/' };
}

/** Resolve against the current browser, then perform the selected exit. */
export function exitClassroom(
  router: ClassroomExitRouter,
  searchParams: Pick<URLSearchParams, 'get'>,
): void {
  router.push(resolveClassroomExit({ searchParams }).href);
}

export function classroomExitLabelKey(
  searchParams: Pick<URLSearchParams, 'get'>,
):
  | 'workbench.common.backToWorkspace'
  | 'stage.backToCandidateReview'
  | 'generation.backToHome'
  | 'stage.backToCourses' {
  switch (searchParams.get('from')) {
    case 'workspace':
      return 'workbench.common.backToWorkspace';
    case 'curriculum':
      return 'stage.backToCandidateReview';
    default:
      return searchParams.get('returnTo') === 'home'
        ? 'generation.backToHome'
        : 'stage.backToCourses';
  }
}

export function classroomEntryHref(stageId: string, discoverOnly: boolean): string {
  const href = `/classroom/${stageId}`;
  return discoverOnly ? `${href}?from=workspace` : href;
}
