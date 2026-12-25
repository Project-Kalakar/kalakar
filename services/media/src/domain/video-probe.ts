import { brands, boxes, children, only } from './isobmff.js';

// Disposable worker limits. These are independent of the founders’ permanent rules.
export const maxTestVideo = 64 * 1024 * 1024;
export const videoDetector = 'video.measurements.v1';
export type RefusalCode =
  | 'MEDIA.UNSUPPORTED_FORMAT'
  | 'MEDIA.CONTENT_TYPE_MISMATCH'
  | 'MEDIA.CORRUPT_FILE'
  | 'MEDIA.SIZE_EXCEEDED'
  | 'MEDIA.METADATA_NOT_REMOVABLE';
export class VideoRefusal extends Error {
  constructor(readonly reason: RefusalCode) {
    super(reason);
  }
}

export const cleanVideo = {
  container_metadata: false,
  stream_metadata: false,
  location: false,
  chapters: false,
  attachments: false,
  timed_metadata: false,
  extra_tracks: false,
  rotation: 0,
} as const;
export interface Playback {
  video_codec: 'h264';
  audio_codec: 'aac' | 'none';
  duration_ms: number;
  clean: typeof cleanVideo;
}
export interface Facts {
  width_px: number;
  height_px: number;
  duration_ms: number;
  audio: boolean;
  stream_had_location: boolean;
  container_had_location: boolean;
}

export function checkContainer(data: Buffer, type: string) {
  // Reject oversized brand tables before allocating their compatible names.
  if (data.length >= 4 && data.readUInt32BE() > 4096)
    throw new VideoRefusal('MEDIA.UNSUPPORTED_FORMAT');
  const brand = brands(data);
  if (
    !brand ||
    !['isom', 'iso2', 'mp41', 'mp42', 'avc1', 'M4V ', 'qt  ', 'iso5', 'iso6'].includes(brand.major)
  )
    throw new VideoRefusal('MEDIA.UNSUPPORTED_FORMAT');
  if (type !== (brand.major === 'qt  ' ? 'video/quicktime' : 'video/mp4'))
    throw new VideoRefusal('MEDIA.CONTENT_TYPE_MISMATCH');
}

type Tags = Record<string, unknown>;
interface Track {
  codec_name?: string;
  codec_type?: string;
  width?: number;
  height?: number;
  disposition?: { attached_pic?: number };
  tags?: Tags;
  side_data_list?: unknown[];
  duration?: string;
  sample_aspect_ratio?: string;
}
interface Report {
  format?: { duration?: string; tags?: Tags };
  streams?: Track[];
  chapters?: unknown[];
}
const locationTag = (tags: Tags = {}) =>
  Object.keys(tags).some((k) => /location|gps|iso6709|latitude|longitude/i.test(k));
function invalid(output: boolean): never {
  throw new VideoRefusal(output ? 'MEDIA.METADATA_NOT_REMOVABLE' : 'MEDIA.CORRUPT_FILE');
}

// Tool output is sensitive. Keep only measurements and booleans, never raw tags or stderr.
export function measurements(json: string, output: boolean): Facts {
  let report: Report | null;
  try {
    report = JSON.parse(json) as Report | null;
  } catch {
    return invalid(output);
  }
  if (!report) return invalid(output);
  const streams = report.streams;
  if (!Array.isArray(streams) || !report.format || !Array.isArray(report.chapters))
    return invalid(output);
  const videos = streams.filter(
    (s) => s.codec_type === 'video' && s.disposition?.attached_pic !== 1,
  );
  const audio = streams.filter((s) => s.codec_type === 'audio');
  const main = videos[0];
  if (!main || videos.length !== 1 || audio.length > 1)
    throw new VideoRefusal(output ? 'MEDIA.METADATA_NOT_REMOVABLE' : 'MEDIA.UNSUPPORTED_FORMAT');
  const w = main.width,
    h = main.height;
  const seconds = Number(main.duration ?? report.format.duration);
  const ms = Math.round(seconds * 1000);
  const audioSeconds = Number(audio[0]?.duration ?? seconds);
  // A voice track must not outlast the picture or bypass its duration gate.
  if (!Number.isFinite(audioSeconds) || audioSeconds <= 0 || Math.round(audioSeconds * 1000) > ms)
    return invalid(output);
  if (
    !w ||
    !h ||
    !Number.isSafeInteger(w) ||
    !Number.isSafeInteger(h) ||
    w < 1 ||
    h < 1 ||
    !Number.isSafeInteger(ms) ||
    ms <= 0
  )
    return invalid(output);
  // Bounds for the isolated worker, independent of the (potentially lower) policy gates.
  if (
    seconds > 120 ||
    w > 4096 ||
    h > 4096 ||
    w * h > 4096 * 2160 ||
    ms > 120000 ||
    Number(report.format.duration) > 120
  )
    throw new VideoRefusal('MEDIA.SIZE_EXCEEDED');
  if (output) {
    const structural = new Set(['major_brand', 'minor_version', 'compatible_brands']);
    if (
      main.codec_name !== 'h264' ||
      (audio.length && audio[0]?.codec_name !== 'aac') ||
      streams.length !== 1 + audio.length ||
      report.chapters.length ||
      Object.keys(report.format.tags ?? {}).some((k) => !structural.has(k)) ||
      streams.some(
        (s) =>
          (s.side_data_list?.length ?? 0) > 0 ||
          Object.entries(s.tags ?? {}).some(
            ([k, v]) =>
              !(
                (k === 'language' && v === 'und') ||
                (k === 'handler_name' &&
                  v === (s.codec_type === 'video' ? 'VideoHandler' : 'SoundHandler')) ||
                (k === 'vendor_id' && v === '[0][0][0][0]')
              ),
          ),
      )
    )
      return invalid(true);
  }
  return {
    width_px: w,
    height_px: h,
    duration_ms: ms,
    audio: audio.length === 1,
    stream_had_location: streams.some((s) => locationTag(s.tags)),
    container_had_location: locationTag(report.format.tags),
  };
}

// The MP4 muxer can emit an empty metadata dictionary. Refuse populated user
// data, extra identifiers and trailing boxes even when the probe ignores them.
export function inspectMovie(bytes: Buffer) {
  try {
    const top = boxes(bytes);
    const movie = only(top, 'moov');
    if (
      !movie ||
      !only(top, 'ftyp') ||
      !only(top, 'mdat') ||
      top.some(
        (b) =>
          !['ftyp', 'free', 'moov', 'mdat'].includes(b.type) ||
          (b.type === 'free' && b.body !== b.end),
      )
    )
      return invalid(true);
    const items = children(bytes, movie);
    for (const item of items) {
      if (item.type === 'udta') {
        const nested = children(bytes, item);
        if (nested.some((b) => b.type !== 'meta')) return invalid(true);
        for (const meta of nested) {
          if (
            children(bytes, meta, true).some(
              (b) => b.type !== 'hdlr' && !(b.type === 'ilst' && b.end === b.body),
            )
          )
            return invalid(true);
        }
      } else if (item.type === 'trak') {
        if (children(bytes, item).some((b) => !['tkhd', 'edts', 'mdia'].includes(b.type)))
          return invalid(true);
      } else if (item.type !== 'mvhd') return invalid(true);
    }
  } catch {
    return invalid(true);
  }
}
