import { expect, it } from '@jest/globals';
import { videoTestMode } from '../../src/application/video-uploads.js';
import { partRange } from '../../src/infrastructure/multipart.js';

it('only enables disposable test storage, never development, production or default AWS', () => {
  const local = { MEDIA_S3_ENDPOINT: 'http://127.0.0.1:9000' };
  expect(videoTestMode({ ...local, KALAKAR_ENV: 'test' })).toBe(true);
  for (const KALAKAR_ENV of ['development', 'production', '', 'TEST'])
    expect(videoTestMode({ ...local, KALAKAR_ENV })).toBe(false);
  expect(videoTestMode({ KALAKAR_ENV: 'test' })).toBe(false);
  expect(videoTestMode({ KALAKAR_ENV: 'test', MEDIA_S3_ENDPOINT: ' ' })).toBe(false);
});

it('covers the exact bytes once up to the DM-15 maximum and refuses a nonexistent part', () => {
  const chunk = 8388608;
  for (const total of [1, chunk - 1, chunk, chunk + 1, 2 * chunk, 2147483647]) {
    let offset = 0;
    let n = 1;
    while (offset < total) {
      const part = partRange(total, n);
      expect(part).toEqual({ offset, partNumber: n, bytes: Math.min(chunk, total - offset) });
      offset += part.bytes;
      n++;
    }
    expect(offset).toBe(total);
    for (const outside of [n, 0, -1, Number.NaN])
      expect(() => partRange(total, outside)).toThrow('MEDIA.VIDEO_PART');
  }
});
