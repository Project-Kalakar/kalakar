import { expect, it } from '@jest/globals';
import {
  checkContainer,
  measurements,
  VideoRefusal,
  inspectMovie,
  cleanVideo,
} from '../../src/domain/video-probe.js';
import { videoGates } from '../../src/domain/video.js';

const main = {
  codec_type: 'video',
  codec_name: 'h264',
  width: 1280,
  height: 720,
  duration: '1.00',
  tags: { handler_name: 'VideoHandler' },
};
const sound = { codec_type: 'audio', codec_name: 'aac', tags: { handler_name: 'SoundHandler' } };
const report = {
  streams: [main, sound],
  format: { duration: '1.00', tags: { major_brand: 'isom' } },
  chapters: [],
};
const read = (value: unknown, output = true) => measurements(JSON.stringify(value), output);
it('never keeps tags, audio names, coordinates or stream metadata from probe reports', () => {
  const privateValue = 'synthetic-private';
  const input = {
    streams: [main, { ...sound, tags: { 'com.apple.quicktime.location.ISO6709': privateValue } }],
    format: { ...report.format, tags: { location: privateValue } },
    chapters: [],
  };
  const facts = read(input, false);
  expect(facts).toEqual({
    width_px: 1280,
    height_px: 720,
    duration_ms: 1000,
    audio: true,
    stream_had_location: true,
    container_had_location: true,
  });
  expect(JSON.stringify(facts)).not.toContain(privateValue);
  expect(read(report)).toMatchObject({
    audio: true,
    container_had_location: false,
    stream_had_location: false,
  });
  expect(read({ ...report, streams: [main] }).audio).toBe(false);
  for (const changed of [
    input,
    { ...report, format: input.format },
    { ...report, streams: input.streams },
    { ...report, chapters: [{}] },
    { ...report, streams: [main, sound, sound] },
    { ...report, streams: [main, { ...main, disposition: { attached_pic: 1 } }] },
    { ...report, streams: [main, { codec_type: 'data' }] },
    { ...report, streams: [main, { codec_type: 'subtitle' }] },
    { ...report, streams: [{ ...main, side_data_list: [{ rotation: 90 }] }] },
    { ...report, streams: [{ ...main, codec_name: 'hevc' }] },
    { ...report, streams: [main, { ...sound, codec_name: 'opus' }] },
    { ...report, streams: [{ ...main, tags: { handler_name: 'private' } }] },
    { ...report, streams: [{ ...main, tags: { encoder: 'Lavc libx264' } }] },
  ]) {
    expect(() => read(changed)).toThrow('MEDIA.METADATA_NOT_REMOVABLE');
  }
  for (const invalid of [
    null,
    {},
    { ...report, streams: [main, main] },
    { ...report, streams: [{ ...main, width: 0 }] },
    { ...report, streams: [{ ...main, duration: 'NaN' }] },
    { ...report, streams: [{ ...main, height: 65535 }] },
    { ...report, streams: [{ ...main, width: 4096, height: 2161 }] },
    { ...report, streams: [{ ...main, duration: '120.0001' }] },
    { ...report, streams: [main, { ...sound, duration: '1.10' }] },
    { ...report, format: { duration: '121' } },
    { ...report, streams: [sound] },
  ]) {
    expect(() => read(invalid, false)).toThrow(VideoRefusal);
  }
});
it('detects mismatched declarations and unreported MP4 boxes', () => {
  function box(name: string, body = Buffer.alloc(0)) {
    const header = Buffer.alloc(8);
    header.writeUInt32BE(8 + body.length);
    header.write(name, 4);
    return Buffer.concat([header, body]);
  }
  const mp4 = box('ftyp', Buffer.from('isom0000'));
  const mov = box('ftyp', Buffer.from('qt  0000'));
  checkContainer(mov, 'video/quicktime');
  checkContainer(mp4, 'video/mp4');
  expect(() => {
    checkContainer(mov, 'video/mp4');
  }).toThrow('MEDIA.CONTENT_TYPE_MISMATCH');
  expect(() => {
    checkContainer(mp4, 'video/quicktime');
  }).toThrow('MEDIA.CONTENT_TYPE_MISMATCH');
  expect(() => {
    checkContainer(box('ftyp', Buffer.from('avif0000')), 'video/mp4');
  }).toThrow('MEDIA.UNSUPPORTED_FORMAT');
  expect(() => {
    checkContainer(
      box('ftyp', Buffer.concat([Buffer.from('isom'), Buffer.alloc(4096)])),
      'video/mp4',
    );
  }).toThrow('MEDIA.UNSUPPORTED_FORMAT');
  const minimal = Buffer.concat([mp4, box('moov', box('mvhd')), box('mdat')]);
  inspectMovie(minimal);
  for (const changed of [
    Buffer.concat([minimal, box('uuid')]),
    Buffer.concat([minimal, box('free', Buffer.from('private'))]),
    Buffer.concat([mp4, box('moov', box('udta', box('name'))), box('mdat')]),
    Buffer.concat([mp4, box('moov', box('trak', box('uuid'))), box('mdat')]),
    Buffer.concat([
      mp4,
      box(
        'moov',
        box(
          'udta',
          box('meta', Buffer.concat([Buffer.alloc(4), box('ilst', Buffer.from('private'))])),
        ),
      ),
      box('mdat'),
    ]),
    minimal.subarray(0, -1),
  ])
    expect(() => {
      inspectMovie(changed);
    }).toThrow('MEDIA.METADATA_NOT_REMOVABLE');
});
it('measures both orientations and rejects each failure relative to the pinned rule', () => {
  const master = {
    width_px: 720,
    height_px: 1280,
    key: 'test',
    bytes: 50,
    sha256: 'test',
    content_type: 'video/mp4',
  };
  const video = {
    limits: {
      min_short_edge_px: 720,
      max_duration_ms: 1000,
      max_bytes: 60,
      detector_version: 'video.measurements.v1',
    },
    source_bytes: 60,
    container_had_location: false,
    stream_had_location: false,
    master: { clean: cleanVideo, duration_ms: 1000, video_codec: 'h264', audio_codec: 'none' },
  } as const;
  const pass = videoGates(master, video);
  expect(pass.map((x) => x.outcome)).toEqual(['passed', 'passed', 'passed']);
  expect(pass.map((x) => x.measured)).toEqual([720, 1000, 60]);
  expect(videoGates({ ...master, width_px: 1280, height_px: 720 }, video)).toEqual(pass);
  expect(
    videoGates(
      { ...master, width_px: 719 },
      { ...video, source_bytes: 61, master: { ...video.master, duration_ms: 1001 } },
    ).map((x) => x.reason_code),
  ).toEqual(['MEDIA.RESOLUTION_BELOW_FLOOR', 'MEDIA.DURATION_EXCEEDED', 'MEDIA.SIZE_EXCEEDED']);
});
