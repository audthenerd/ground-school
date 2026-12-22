import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  checkClassroomMediaClip,
  parseClassroomMediaClip,
} from '@/lib/ground-school/classroom-media-clip';

describe('parseClassroomMediaClip', () => {
  it('reads a relative classroom-media path for this stage', () => {
    expect(
      parseClassroomMediaClip('/api/classroom-media/stage-a/media/tts-speech-a.wav', 'stage-a'),
    ).toEqual({ folder: 'media', fileName: 'tts-speech-a.wav' });
  });

  it('rejects another classroom, traversal, and allocated ids', () => {
    expect(
      parseClassroomMediaClip('/api/classroom-media/stage-b/media/tts.wav', 'stage-a'),
    ).toBeNull();
    expect(
      parseClassroomMediaClip('/api/classroom-media/stage-a/media/../secret.wav', 'stage-a'),
    ).toBeNull();
    expect(parseClassroomMediaClip('ast_clip', 'stage-a')).toBeNull();
  });
});

describe('checkClassroomMediaClip', () => {
  it('reports a present, empty, or missing classroom-media file', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'classroom-media-clip-'));
    const media = path.join(root, 'stage-a', 'media');
    await mkdir(media, { recursive: true });
    await writeFile(path.join(media, 'present.wav'), Buffer.from([1, 2, 3]));
    await writeFile(path.join(media, 'empty.wav'), Buffer.alloc(0));

    await expect(
      checkClassroomMediaClip('stage-a', '/api/classroom-media/stage-a/media/present.wav', root),
    ).resolves.toBe('present');
    await expect(
      checkClassroomMediaClip('stage-a', '/api/classroom-media/stage-a/media/empty.wav', root),
    ).resolves.toBe('empty');
    await expect(
      checkClassroomMediaClip('stage-a', '/api/classroom-media/stage-a/media/gone.wav', root),
    ).resolves.toBe('missing');
    await expect(checkClassroomMediaClip('stage-a', 'ast_clip', root)).resolves.toBeNull();
  });
});
