import { describe, expect, it, vi } from 'vitest';
import {
  classroomEntryHref,
  classroomExitLabelKey,
  curriculumPreviewHref,
  curriculumReleaseHref,
  exitClassroom,
  resolveClassroomExit,
} from '@/lib/workbench/classroom-exit';

const params = (query = '') => new URLSearchParams(query);

describe('resolveClassroomExit', () => {
  it('returns to the workspace for an explicit workspace source', () => {
    expect(resolveClassroomExit({ searchParams: params('from=workspace') })).toEqual({
      kind: 'push',
      href: '/workspace',
    });
  });

  it('goes home for a classic classroom even when browser history exists', () => {
    // The previous history entry is often an entry-time flow (generation-preview)
    // that must never be a return target, so the classic arrow always pushes home.
    expect(resolveClassroomExit({ searchParams: params() })).toEqual({ kind: 'push', href: '/' });
  });

  it('falls back to home for a direct link such as /shared/<token>', () => {
    expect(resolveClassroomExit({ searchParams: params() })).toEqual({ kind: 'push', href: '/' });
  });

  it('prioritizes an explicit workspace source over everything else', () => {
    expect(resolveClassroomExit({ searchParams: params('from=workspace') })).toEqual({
      kind: 'push',
      href: '/workspace',
    });
  });

  it('returns to home explicitly instead of reopening Pro through browser history', () => {
    expect(resolveClassroomExit({ searchParams: params('returnTo=home') })).toEqual({
      kind: 'push',
      href: '/',
    });
  });
});

describe('exitClassroom', () => {
  it('pushes the resolved destination and never uses browser history', () => {
    const router = { push: vi.fn() };

    exitClassroom(router, params());

    expect(router.push).toHaveBeenCalledWith('/');
  });

  it('returns to the workspace for a workspace-attached classroom', () => {
    const router = { push: vi.fn() };

    exitClassroom(router, params('from=workspace'));

    expect(router.push).toHaveBeenCalledWith('/workspace');
  });
});

describe('classroom navigation metadata', () => {
  it('marks workspace entries and leaves classic entries unchanged', () => {
    expect(classroomEntryHref('course-1', true)).toBe('/classroom/course-1?from=workspace');
    expect(classroomEntryHref('course-1', false)).toBe('/classroom/course-1');
  });

  it('carries the learner curriculum level and exits back to courses', () => {
    const classroom = new URL(curriculumReleaseHref('course-1', 'L1'), 'http://localhost');
    expect(classroom.pathname).toBe('/classroom/course-1');
    expect(classroom.searchParams.get('from')).toBe('curriculum-release');
    expect(classroom.searchParams.get('level')).toBe('L1');
    expect(resolveClassroomExit({ searchParams: classroom.searchParams }).href).toBe('/');
    expect(classroomExitLabelKey(classroom.searchParams)).toBe('stage.backToCourses');
  });

  it('uses workspace copy instead of home copy for workspace exits', () => {
    expect(classroomExitLabelKey(params('from=workspace'))).toBe(
      'workbench.common.backToWorkspace',
    );
    expect(classroomExitLabelKey(params())).toBe('stage.backToCourses');
  });
});

describe('candidate preview return', () => {
  it('carries the assessment level and returns to candidate review', () => {
    const preview = new URL(curriculumPreviewHref('stage l3', 'L3'), 'http://localhost');
    expect(preview.pathname).toBe('/classroom/stage%20l3');
    expect(preview.searchParams.get('fresh')).toBe('1');
    expect(classroomExitLabelKey(preview.searchParams)).toBe('stage.backToCandidateReview');
    expect(resolveClassroomExit({ searchParams: preview.searchParams }).href).toBe(
      '/admin/curriculum?level=L3#candidate-review',
    );
  });

  it('uses an allowed level when preview parameters are invalid', () => {
    expect(
      resolveClassroomExit({ searchParams: params('from=curriculum&level=unknown') }).href,
    ).toBe('/admin/curriculum?level=L1#candidate-review');
  });
});
