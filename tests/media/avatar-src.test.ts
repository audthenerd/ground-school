import { describe, expect, it } from 'vitest';

import { isDirectImageUrl, resolveAvatarImageSrc } from '@/lib/media/avatar-src';

describe('avatar-src', () => {
  it('treats http, data, and absolute paths as direct image urls', () => {
    expect(isDirectImageUrl('https://cdn.example/a.png')).toBe(true);
    expect(isDirectImageUrl('data:image/png;base64,abc')).toBe(true);
    expect(isDirectImageUrl('/avatars/teacher.png')).toBe(true);
    expect(isDirectImageUrl('ast_teacher')).toBe(false);
    expect(isDirectImageUrl('🧑‍🏫')).toBe(false);
  });

  it('resolves pool asset ids through the leased url', () => {
    expect(resolveAvatarImageSrc('ast_teacher', 'blob:teacher')).toBe('blob:teacher');
    expect(resolveAvatarImageSrc('ast_teacher', null)).toBeNull();
  });

  it('passes through static avatar paths', () => {
    expect(resolveAvatarImageSrc('/avatars/teacher.png', null)).toBe('/avatars/teacher.png');
  });
});
